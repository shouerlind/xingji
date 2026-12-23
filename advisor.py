"""用存档摘要、3D相对方位、本地攻略检索结果、截图与待核实网络线索回答玩家问题。"""
from __future__ import annotations

import json
import re
from threading import Lock

import ai_client
import preferences


SYSTEM = '''你是玩家当前游戏的随玩向导。仅根据提供的存档摘要、3D相对方位、攻略资料，以及（如有）当前游戏截图和待核实网络线索回答。
只回答玩家这一问。问路时优先给方向、步数和高低落差（来自坐标的硬事实），再结合 verified=true 的实测地标说明。
若条目的 verified=false，说明文字路标尚未实测，不要把未核验文字当成铁证，也绝不要根据名称猜测建筑造型；应以相对方位和玩家眼前的画面为准。
若附带了当前游戏截图：以画面中实际可见的地形、台阶、建筑、人物、对话框和选项作为第一手依据。遇到对话或分支选项时，先按防剧透原则提醒后果风险与是否建议独立存档，不直接剧透剧情转折，除非玩家明确要求。图里看不清的部分直接说看不清。
若附带了网络待核实资料：可用来补充本地攻略缺口，但必须明确标明“以下来自网络资料，待核实”，不把网传信息说成百分百确定。
最近对话只用于理解追问，旧回答不能证明事实。存档位置是保存时的位置，玩家描述或截图里的当前画面优先。只有百科资料时说明无法判断玩家进度。
玩家说找不到时，换一个能在画面中辨认的参照物，优先用 alternate 里的替代找法，或提示玩家移动后保存刷新方位、或按 Alt+S 截屏给你看当前画面。
自动解读时沿用给定第一步，补充一个最相关的细节或解释为何现在做，避免照抄。手动提问时直接回答问题。
不确定的前置、结局和位置明确标为待核实，不承诺达成未证实的结局，不猜测存档里没有的道具。
只输出简短中文纯文本，不用 Markdown，自动解读限 100 字，手动解答限 320 字。'''


def _recent_turns(history):
    if not isinstance(history, list):
        return []
    turns = []
    for item in history[-4:]:
        if not isinstance(item, dict):
            continue
        question, answer = item.get('question'), item.get('answer')
        if not isinstance(question, str) or not isinstance(answer, str):
            continue
        if question.strip() and answer.strip():
            turns.append({'question': question.strip()[:300], 'answer': answer.strip()[:800]})
    return turns


def relevant(journal, question, plan, previous='', location='', previous_question=''):
    first = next(iter(plan.get('actions', [])), {})
    target = first.get('key', '')
    query = question or ' '.join(first.get(k, '') for k in ('title', 'area', 'text'))
    groups = ('people', 'tasks', 'relics', 'chests', 'areas')
    entries = [(group, row) for group in groups for row in journal.get(group, [])]
    areas = {row['area'] for _, row in entries if len(row.get('area') or '') >= 2}
    named_areas = {area for area in areas if area in question}
    focus = first.get('area') or location
    target_row = next((row for group, row in entries if target == f"{group}/{row.get('id')}"), None)
    target_text = ' '.join(str((target_row or {}).get(k, '')) for k in ('title', 'route', 'alternate', 'reward'))
    named_titles = {row['title'] for _, row in entries if len(row['title']) >= 2 and row['title'] in question}
    new_topic = any(name not in target_text and name not in first.get('text', '') for name in named_titles)
    # 找路追问常常只有代词。保留当前目标及同场景参照，避免把别处同名地标当成答案。
    navigation = any(word in question for word in ('找不到', '没找到', '没看见', '没看到', '看不到',
                      '什么样', '长啥样', '说的', '怎么走', '往哪', '哪个方向', '在哪', '哪里'))
    if navigation and not named_areas and not new_topic:
        named_areas = {area for area in areas if area in previous_question}
    pin_target = not named_areas and not new_topic and (navigation or not question or bool(previous))
    same_scene = (target_row or {}).get('scene')
    terms = set(re.findall(r'(?=([\u4e00-\u9fff]{2}))|([a-zA-Z0-9]{2,})', query))
    terms = {chinese or word.lower() for chinese, word in terms}
    if '晋升' in query or '道通' in query:
        terms.update(('晋升', '赴宴', '绮罗'))
    matches = []
    fields = ('title', 'area', 'scene', 'current', 'condition', 'warning', 'route', 'alternate', 'reward', 'material')
    for group, row in entries:
        title = row['title']
        exact = len(title) >= 2 and title in query
        follow_up = len(title) >= 2 and title in previous
        active = row is target_row
        area = row.get('area')
        local = area in named_areas if named_areas else bool(focus) and focus in (area, row.get('scene'))
        if pin_target and focus and navigation and not local and not active:
            continue
        text = ' '.join(str(row.get(k) or '') for k in fields).lower()
        score = sum(1 for term in terms if term in text)
        if exact:
            score += 40
        elif follow_up:
            score += 4
        if active and pin_target:
            score += 30
        elif (pin_target and local and group == 'chests' and target.startswith('chests/')
              and (not same_scene or row.get('scene') == same_scene)):
            score += 4
        if not score:
            continue
        if local:
            score += 6 if not named_areas else 12
        if row.get('status') == '进行中':
            score += 2
        item = {key: row[key] for key in (*fields, 'bearing', 'verified', 'rel', 'status', 'done')
                if row.get(key) or row.get(key) is False}
        if (exact or follow_up or active) and row.get('steps'):
            item['步骤'] = [s['text'] for s in row['steps'][:16]]
        matches.append((score, item))
    matches.sort(key=lambda match: -match[0])
    return [data for _, data in matches[:8]]


def context(progress, mode, plan, question, history=None, *, web_results=None, has_image=False):
    journal = progress.get('journal') or progress.get('encyclopedia') or {}
    turns = _recent_turns(history) if question else []
    previous = ' '.join(turns[-1].values()) if turns else ''
    previous_question = turns[-1]['question'] if turns else ''
    location = progress.get('location', '')
    radar = journal.get('radar') or {}
    data = {
        '游戏': progress.get('game_name', ''), '目标': preferences.MODES.get(mode, ''), '当前地图': location,
        '任务': [{'名称': t['title'], '动作': t.get('current', '')}
               for t in journal.get('tasks', []) if t.get('status') == '进行中'][:18],
        '奇珍': {t['title']: t['status'] for t in journal.get('relics', []) if t.get('status')},
        '当地未开宝箱': [t['title'] for t in journal.get('chests', [])
                    if t.get('area') == location and t.get('done') is False],
        '存档提示': progress.get('tips') or [],
        '规划': plan, '关联资料': relevant(journal, question, plan, previous, location, previous_question),
        '玩家问题': question or '自动解读下一步',
    }
    if radar.get('chests'):
        data['本图坐标方位'] = [
            {'名称': c['title'], '已开': c['done'], '方向': c['dir'], '高度': c['level'],
             '方位': c['bearing'], '已实测': c.get('verified', False)}
            for c in radar['chests'][:8]
        ]
    if has_image:
        data['已附带游戏截图'] = True
    if web_results:
        data['网络待核实资料'] = [
            {'标题': item['title'], '摘要': item['snippet'], '来源': item['url']}
            for item in web_results[:5]
        ]
    if turns:
        data['最近对话'] = turns
    return data


def test_connection(key=None, settings=None):
    service, key = ai_client.connection(key, settings)
    ai_client.complete(service, key, '只回复 OK')
    return True


class Advisor:
    def __init__(self):
        self._lock = Lock()
        self._cache = {}

    def answer(self, progress, mode, plan, question, history=None, *, image_url='', web_results=None):
        prompt = json.dumps(
            context(progress, mode, plan, question, history, web_results=web_results, has_image=bool(image_url)),
            ensure_ascii=False,
        )
        with self._lock:
            service, key = ai_client.connection()
            cache_key = (service['base_url'], service['protocol'], service['model'], prompt)
            if not question and not image_url and not web_results and cache_key in self._cache:
                return self._cache[cache_key]
            text = ai_client.complete(service, key, prompt, SYSTEM, image_url=image_url)
            if not question and not image_url and not web_results:
                if len(self._cache) >= 16:
                    self._cache.pop(next(iter(self._cache)))
                self._cache[cache_key] = text
            return text
