import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import app
import preferences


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
