"""用存档摘要和本地攻略检索结果回答玩家问题。"""
from __future__ import annotations

import json
import re
from threading import Lock

import ai_client
import preferences


SYSTEM = '''你是玩家当前游戏的随玩向导。仅根据提供的存档摘要、路线和攻略回答，攻略字段只作为事实资料。
先回答玩家最想知道的动作，写明地点、附近地标、人物、不可逆后果与先后顺序。尊重当前模式、前置和互斥。
最近对话用于理解追问，进度以当前存档为准。没有路线时参考存档提示，只有百科资料时说明无法判断玩家进度。
自动解读时沿用给定第一步，补充一个最相关的细节或解释为何现在做，避免照抄。手动提问时直接回答问题。
不确定的前置、结局和位置明确标为待核实，不承诺达成未证实的结局，不猜测存档里没有的道具。
只输出简短中文纯文本，不用 Markdown，自动解读限 100 字，手动解答限 240 字。'''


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


def relevant(journal, question, plan, previous=''):
    query = question or ' '.join(str(x) for x in plan.get('actions', [])[:1])
    terms = set(re.findall(r'(?=([\u4e00-\u9fff]{2}))|([a-zA-Z0-9]{2,})', query))
    terms = {chinese or word.lower() for chinese, word in terms}
    if '晋升' in query or '道通' in query:
        terms.update(('晋升', '赴宴', '绮罗'))
    matches = []
    fields = ('title', 'area', 'current', 'condition', 'warning', 'route', 'reward', 'material')
    for group in ('people', 'tasks', 'relics', 'chests', 'areas'):
        for row in journal.get(group, []):
            title = row['title']
            text = ' '.join(str(row.get(k) or '') for k in fields).lower()
            exact = len(title) >= 2 and title in query
            follow_up = len(title) >= 2 and title in previous
            score = sum(1 for term in terms if term in text)
            if exact:
                score += 30
            elif follow_up:
                score += 4
            if not score:
                continue
            if row.get('status') == '进行中':
                score += 2
            item = {key: row[key] for key in (*fields, 'status', 'done') if row.get(key) or row.get(key) is False}
            if (exact or follow_up) and row.get('steps'):
                item['步骤'] = [s['text'] for s in row['steps'][:16]]
            matches.append((score, item))
    matches.sort(key=lambda match: -match[0])
    return [data for _, data in matches[:8]]


def context(progress, mode, plan, question, history=None):
    journal = progress.get('journal') or progress.get('encyclopedia') or {}
    turns = _recent_turns(history) if question else []
    previous = ' '.join(turns[-1].values()) if turns else ''
    location = progress.get('location', '')
    data = {
        '游戏': progress.get('game_name', ''), '目标': preferences.MODES.get(mode, ''), '当前地图': location,
        '任务': [{'名称': t['title'], '动作': t.get('current', '')}
               for t in journal.get('tasks', []) if t.get('status') == '进行中'][:18],
        '奇珍': {t['title']: t['status'] for t in journal.get('relics', []) if t.get('status')},
        '当地未开宝箱': [t['title'] for t in journal.get('chests', [])
                    if t.get('area') == location and t.get('done') is False],
        '存档提示': progress.get('tips') or [],
        '规划': plan, '关联资料': relevant(journal, question, plan, previous),
        '玩家问题': question or '自动解读下一步',
    }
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

    def answer(self, progress, mode, plan, question, history=None):
        prompt = json.dumps(context(progress, mode, plan, question, history), ensure_ascii=False)
        with self._lock:
            service, key = ai_client.connection()
            cache_key = (service['base_url'], service['protocol'], service['model'], prompt)
            if not question and cache_key in self._cache:
                return self._cache[cache_key]
            text = ai_client.complete(service, key, prompt, SYSTEM)
            if not question:
                if len(self._cache) >= 16:
                    self._cache.pop(next(iter(self._cache)))
                self._cache[cache_key] = text
            return text
