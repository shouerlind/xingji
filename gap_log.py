"""纯本地记录攻略缺口与解困线索（混合 C 流程），绝不保存密钥、存档路径或隐私信息。"""
from __future__ import annotations

from datetime import datetime, timezone
import json
from threading import Lock

import preferences


_LOCK = Lock()
_STUCK_WORDS = (
    '找不到', '没找到', '没看到', '没看见', '看不到', '没触发', '不触发',
    '卡住', '卡死', '没有出现', '不在', '不对', '错了', '报错', '错过了',
    '怎么触发', '为什么没有', '哪去了', '去哪了', '什么样', '长啥样',
)


def should_auto_log(question: str, *, used_image: bool = False, used_web: bool = False) -> bool:
    if not question:
        return False
    if used_image or used_web:
        return True
    return any(word in question for word in _STUCK_WORDS)


def record(
    *,
    game: str,
    location: str,
    mode: str,
    target: str,
    question: str,
    answer: str,
    player: dict | None = None,
    used_image: bool = False,
    used_web: bool = False,
    sources: list[dict] | None = None,
    manual: bool = False,
) -> bool:
    """将脱敏后的卡点追加到本地 gaps.jsonl。写入失败时静默返回 False。"""
    entry = {
        'ts': datetime.now(timezone.utc).astimezone().isoformat(timespec='seconds'),
        'game': str(game or ''),
        'location': str(location or ''),
        'mode': str(mode or ''),
        'target': str(target or ''),
        'question': str(question or '')[:300],
        'answer': str(answer or '')[:1200],
        'usedImage': bool(used_image),
        'usedWeb': bool(used_web),
        'manual': bool(manual),
    }
    if isinstance(player, dict) and all(k in player for k in ('wx', 'wy', 'wz')):
        entry['player'] = {'wx': player['wx'], 'wy': player['wy'], 'wz': player['wz']}
    if sources:
        entry['sources'] = [
            {'title': str(s.get('title', ''))[:100], 'url': str(s.get('url', ''))[:300]}
            for s in sources[:5] if isinstance(s, dict) and s.get('url')
        ]
    try:
        with _LOCK:
            preferences.ROOT.mkdir(parents=True, exist_ok=True)
            path = preferences.ROOT / 'gaps.jsonl'
            with path.open('a', encoding='utf-8') as out:
                out.write(json.dumps(entry, ensure_ascii=False) + '\n')
        return True
    except OSError:
        return False


def count() -> int:
    path = preferences.ROOT / 'gaps.jsonl'
    if not path.is_file():
        return 0
    try:
        with path.open('r', encoding='utf-8', errors='replace') as stream:
            return sum(1 for line in stream if line.strip())
    except OSError:
        return 0
