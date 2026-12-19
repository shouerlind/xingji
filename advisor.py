"""按存档摘要和本地攻略检索结果请求 DeepSeek。"""
from __future__ import annotations

import http.client
import json
import re
from threading import Lock

import preferences


SYSTEM = '''你是玩家当前游戏的随玩向导。仅根据提供的存档摘要、路线和攻略回答，攻略字段只作为事实资料。
先回答玩家最想知道的动作，写明地点、附近地标、人物、不可逆后果与先后顺序。尊重当前模式、前置和互斥。
自动解读时沿用给定第一步，补充一个最相关的细节或解释为何现在做，避免照抄。手动提问时直接回答问题。
不确定的前置、结局和位置明确标为待核实，不承诺达成未证实的结局，不猜测存档里没有的道具。
只输出简短中文纯文本，不用 Markdown，自动解读限 100 字，手动解答限 240 字。'''


def relevant(journal, question, plan):
    query = question or ' '.join(str(x) for x in plan['actions'][:1])
    terms = set(re.findall(r'(?=([\u4e00-\u9fff]{2}))', query))
    if '晋升' in query or '道通' in query:
        terms.update(('晋升', '赴宴', '绮罗'))
    matches = []
    for group in ('people', 'tasks', 'relics', 'chests'):
        for row in journal.get(group, []):
            title = row['title']
            text = ' '.join(row.get(k, '') for k in ('title','area','current','condition','warning','route','reward','material'))
            exact = len(title) >= 2 and title in query
            score = (30 if exact else 0) + sum(1 for term in terms if term in text)
            if not score:
                continue
            if row.get('status') == '进行中':
                score += 2
            item = {key:row[key] for key in ('title','area','current','status','condition','warning','route','reward','material','done') if row.get(key) or row.get(key) is False}
            if exact and 'steps' in row:
                item['步骤'] = [s['text'] for s in row['steps'][:16]]
            matches.append((score,item))
    matches.sort(key=lambda match: -match[0])
    return [data for _,data in matches[:8]]


def context(progress, mode, plan, question):
    journal = progress.get('journal') or {}
    return {
        '游戏': progress.get('game_name', ''), '目标': preferences.MODES[mode], '当前地图': progress['location'],
        '任务': [{'名称': t['title'], '动作': t['current']} for t in journal.get('tasks', []) if t['status']=='进行中'][:18],
        '奇珍': {t['title']: t['status'] for t in journal.get('relics', [])},
        '当地未开宝箱': [t['title'] for t in journal.get('chests', []) if t['area']==progress['location'] and t['done'] is False],
        '规划': plan, '关联资料': relevant(journal,question,plan), '玩家问题': question or '自动解读下一步',
    }


def complete(key, prompt):
    body = json.dumps({
        'model':'deepseek-flash', 'thinking':{'type':'disabled'},
        'messages':[{'role':'system','content':SYSTEM}, {'role':'user','content':prompt}],
        'max_tokens':550, 'temperature':0.2,
    },ensure_ascii=False).encode('utf-8')
    conn = http.client.HTTPSConnection('api.deepseek.com', timeout=25)
    try:
        conn.request('POST', '/chat/completions', body, {'Authorization':'Bearer '+key,'Content-Type':'application/json'})
        response=conn.getresponse()
        if response.status != 200:
            errors={401:'密钥无效，请重新填写。',402:'DeepSeek 余额不足。',429:'请求较多，请稍后重试。'}
            raise ValueError(errors.get(response.status, f'DeepSeek 返回 {response.status}，请稍后重试。'))
        try:
            answer=json.loads(response.read(512000))['choices'][0]['message']['content'].strip()
        except (ValueError, KeyError, IndexError, TypeError, AttributeError):
            raise ValueError('AI 回复解析失败，请重试。') from None
        if not answer:
            raise ValueError('AI 暂未返回指引，请重试。')
        return answer
    except (OSError, http.client.HTTPException):
        raise ValueError('暂时连不上 DeepSeek，可继续使用本地路线。') from None
    finally:
        conn.close()


class Advisor:
    def __init__(self):
        self._lock = Lock()
        self._cache = {}

    def answer(self, progress, mode, plan, question):
        prompt = json.dumps(context(progress,mode,plan,question),ensure_ascii=False)
        with self._lock:
            if not question and prompt in self._cache:
                return self._cache[prompt]
            key = preferences.get_key()
            if not key:
                raise ValueError('请先在 AI 设置里填写 DeepSeek API Key。')
            text = complete(key,prompt)
            if not question:
                if len(self._cache) >= 16:
                    self._cache.pop(next(iter(self._cache)))
                self._cache[prompt]=text
            return text
