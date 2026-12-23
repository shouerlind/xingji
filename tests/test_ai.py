import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import advisor
import app
import preferences


class GuideContextTest(unittest.TestCase):
    def setUp(self):
        self.scene = '湖中岛'
        chests = [
            {'id': 9, 'area': '山谷', 'title': '兵器架', 'route': '石塔旁。'},
            {'id': 8, 'area': '山谷', 'title': '东塔旁', 'route': '山谷外的石塔。'},
            {'id': 1, 'area': self.scene, 'title': '码头', 'done': True},
            {'id': 2, 'area': self.scene, 'title': '擂台左侧', 'route': '找红毯和大鼓。',
             'done': False, 'alternate': '从木阶下方看左侧围栏。'},
            {'id': 3, 'area': self.scene, 'title': '擂台右侧', 'done': False},
        ]
        self.progress = {'location': self.scene, 'journal': {'chests': chests}}
        self.plan = {'actions': [{'key': 'chests/2', 'area': self.scene, 'title': '取菜谱'}]}

    def test_landmark_follow_up_keeps_the_active_chest_and_previous_reference(self):
        history = [{'question': '我找不到两座塔', 'answer': '塔中间有兵器架。'}]
        for question in ('我找不到两座塔', '你说的塔是什么样子的'):
            info = advisor.context(self.progress, 'collect', self.plan, question, history)['关联资料']
            self.assertEqual(info[0]['title'], '擂台左侧')
            self.assertIn('木阶', info[0]['alternate'])
            self.assertTrue(any(row.get('done') is True for row in info))
            self.assertEqual({row['area'] for row in info}, {self.scene})

    def test_explicit_change_of_area_overrides_route(self):
        info = advisor.context(self.progress, 'collect', self.plan, '山谷的兵器架在哪里？')['关联资料']
        self.assertEqual(info[0]['area'], '山谷')
        self.assertEqual(info[0]['title'], '兵器架')
        turns = [{'question': '山谷的兵器架在哪里？', 'answer': '在石塔旁。'}]
        follow_up = advisor.context(self.progress, 'collect', self.plan, '石塔什么样？', turns)
        self.assertEqual(follow_up['关联资料'][0]['title'], '兵器架')


class AiSettingsTest(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.enterContext(patch.object(preferences, 'ROOT', Path(folder.name)))
        self.guide = app.Guide()
        self.local = self.enterContext(patch('http.client.HTTPConnection')).return_value
        self.remote = self.enterContext(patch('http.client.HTTPSConnection')).return_value
        self.settings = {'base_url': 'http://127.0.0.1:8080/v1', 'protocol': 'responses',
                         'model': 'test/example'}

    def reply(self, client, data):
        response = client.getresponse.return_value
        response.status = 200
        response.read.return_value = json.dumps(data).encode()

    def test_local_responses_from_model_list_to_chat_after_restart(self):
        self.reply(self.local, {'data': [{'id': 'test/example'}]})
        models = self.guide.ai_models('', dict(self.settings, base_url='127.0.0.1:8080', model=''))
        self.assertEqual(models, ['test/example'])
        self.assertEqual(self.local.request.call_args.args[:2], ('GET', '/v1/models'))
        self.reply(self.local, {'output': [{'type': 'reasoning'}, {'type': 'message', 'content': [
            {'type': 'output_text', 'text': 'OK'}]}]})
        for suffix in ('', '/', '/responses', '/responses/'):
            settings = dict(self.settings, base_url=self.settings['base_url'] + suffix)
            self.assertTrue(self.guide.test_ai('', settings))
            method, path, data, headers = self.local.request.call_args.args
            self.assertEqual((method, path), ('POST', '/v1/responses'))
            self.assertNotIn('Authorization', headers)
            body = json.loads(data)
            self.assertIn('input', body)
            self.assertNotIn('thinking', body)
            self.assertEqual(body['model'], 'test/example')
        self.guide.configure_ai('', False, settings)
        guide = app.Guide()
        self.assertTrue(guide.startup()['ai'])
        guide._plugins.active = guide._book_key = 'sample'
        guide._plugins.installed['sample'] = {'name': 'Sample'}
        guide._book = {'tasks': []}
        self.assertEqual(guide.ask('hello', '', 'balanced'), 'OK')
        self.assertEqual(self.local.request.call_args.args[1], '/v1/responses')
        self.remote.request.assert_not_called()

    def test_old_key_stays_at_deepseek_when_trying_another_service(self):
        key = 'sample-private-key'
        preferences.save('deepseek.json', preferences._protect(key.encode()).hex())
        preferences.save('auto.json', True)
        self.assertTrue(self.guide.startup()['auto'])
        self.assertNotIn(key, json.dumps(self.guide.startup()))
        self.reply(self.remote, {'choices': [{'message': {'content': 'OK'}}]})
        self.guide.test_ai()
        _, path, data, headers = self.remote.request.call_args.args
        self.assertEqual(path, '/chat/completions')
        self.assertEqual(json.loads(data)['model'], 'deepseek-flash')
        self.assertEqual(headers['Authorization'], 'Bearer ' + key)
        self.remote.request.reset_mock()
        other = dict(self.settings, base_url='https://example.org/custom/v1/chat/completions')
        with self.assertRaises(ValueError):
            self.guide.test_ai(None, other)
        with self.assertRaises(ValueError):
            self.guide.test_ai(self.settings['base_url'])
        self.remote.request.assert_not_called()
        self.guide.test_ai('another-key', other)
        self.assertEqual(self.remote.request.call_args.args[1], '/custom/v1/chat/completions')
        self.guide.configure_ai('another-key', False, other)
        self.assertNotIn('another-key', json.dumps(self.guide.startup()))
        self.guide.configure_ai('', False)
        self.assertFalse(app.Guide().startup()['ai'])

    def test_vision_and_web_ask_plus_logs_gap_cleanly(self):
        self.reply(self.local, {'output': [{'type': 'message', 'content': [
            {'type': 'output_text', 'text': '看画面你在红毯木阶下，往左侧围栏走。'}]}]})
        self.guide.configure_ai('', False, self.settings)
        self.guide._plugins.active = self.guide._book_key = 'sample'
        self.guide._plugins.installed['sample'] = {'name': '逸剑风云决'}
        self.guide._book = {'tasks': []}
        self.guide._shots['shot1'] = {
            'id': 'shot1', 'dataUrl': 'data:image/jpeg;base64,AAAA', 'source': '测试画面',
        }
        fake_hits = [{'title': '逸剑无名岛攻略', 'snippet': '擂台左后侧箱子在低处', 'url': 'https://example.org/g1'}]
        with patch('web_search.search', return_value=fake_hits):
            res = self.guide.ask_plus('找不到箱子', '', 'collect', [], 'sample', 'shot1', True)
        self.assertTrue(res['usedImage'])
        self.assertTrue(res['usedWeb'])
        self.assertEqual(res['webCount'], 1)
        self.assertTrue(res['loggedGap'])
        self.assertEqual(res['gapCount'], 1)
        body = json.loads(self.local.request.call_args.args[2])
        self.assertEqual(body['input'][0]['content'][1]['type'], 'input_image')
        self.assertEqual(body['input'][0]['content'][1]['image_url'], 'data:image/jpeg;base64,AAAA')
        gaps_path = preferences.ROOT / 'gaps.jsonl'
        self.assertTrue(gaps_path.is_file())
        logged = json.loads(gaps_path.read_text(encoding='utf-8').splitlines()[0])
        self.assertEqual(logged['question'], '找不到箱子')
        self.assertNotIn('AAAA', gaps_path.read_text(encoding='utf-8'))

    def test_chat_protocol_vision_payload(self):
        chat_cfg = {'base_url': 'http://127.0.0.1:8080/v1', 'protocol': 'chat', 'model': 'vision/test'}
        self.reply(self.local, {'choices': [{'message': {'content': '往右走'}}]})
        self.guide.configure_ai('', False, chat_cfg)
        self.guide._plugins.active = self.guide._book_key = 'sample'
        self.guide._plugins.installed['sample'] = {'name': 'Sample'}
        self.guide._book = {'tasks': []}
        self.guide._shots['s2'] = {'id': 's2', 'dataUrl': 'data:image/jpeg;base64,BBBB'}
        res = self.guide.ask_plus('', '', 'balanced', [], 'sample', 's2', False)
        self.assertEqual(res['answer'], '往右走')
        body = json.loads(self.local.request.call_args.args[2])
        user_msg = [m for m in body['messages'] if m['role'] == 'user'][0]
        self.assertEqual(user_msg['content'][1]['type'], 'image_url')
        self.assertEqual(user_msg['content'][1]['image_url']['url'], 'data:image/jpeg;base64,BBBB')

    def test_pin_uses_async_win32_topmost_and_logs_redacted(self):
        self.guide._main_hwnd = 12345
        with patch.object(app, '_set_window_topmost', return_value=True) as mock_top:
            self.assertTrue(self.guide.pin(True))
            self.assertFalse(self.guide.pin(False))
        self.assertEqual(mock_top.call_args_list[0].args, (12345, True))
        self.assertEqual(mock_top.call_args_list[1].args, (12345, False))
        self.guide.report_js_error('guide', 'Bearer secret_token_123 failed')
        log_text = (preferences.ROOT / 'app.log').read_text(encoding='utf-8')
        self.assertIn('pin=True', log_text)
        self.assertNotIn('secret_token_123', log_text)
        self.assertIn('<REDACTED>', log_text)
