"""脱敏本地运行日志（滚动保存于当前配置目录 app.log，不记录密钥、存档路径或隐私信息）。"""
from __future__ import annotations

from datetime import datetime
import re
import sys
import threading
import traceback

import preferences


_LOCK = threading.Lock()
_MAX_BYTES = 256 * 1024
_SECRET_RE = re.compile(r'(Bearer\s+\S+|sk-[A-Za-z0-9_-]{8,}|gh[po]_[A-Za-z0-9_]{8,})', re.I)


def _redact(text: str) -> str:
    return _SECRET_RE.sub('<REDACTED>', str(text or ''))[:1500]


def write(level: str, scope: str, message: str) -> None:
    try:
        preferences.ROOT.mkdir(parents=True, exist_ok=True)
        path = preferences.ROOT / 'app.log'
        ts = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
        line = f'{ts} [{level}] {scope}: {_redact(message)}\n'
        with _LOCK:
            if path.is_file() and path.stat().st_size >= _MAX_BYTES:
                backup = preferences.ROOT / 'app.log.1'
                backup.unlink(missing_ok=True)
                path.replace(backup)
            with path.open('a', encoding='utf-8') as out:
                out.write(line)
    except OSError:
        pass


def info(scope: str, message: str) -> None:
    write('INFO', scope, message)


def warn(scope: str, message: str) -> None:
    write('WARN', scope, message)


def error(scope: str, message: str) -> None:
    write('ERROR', scope, message)


def install_hooks() -> None:
    """捕获未处理的主线程与后台线程异常写入本地 app.log。"""
    prev_sys = sys.excepthook
    prev_thread = threading.excepthook

    def handle_sys(exc_type, exc_value, exc_tb):
        text = ''.join(traceback.format_exception(exc_type, exc_value, exc_tb))
        error('python', text)
        if prev_sys:
            prev_sys(exc_type, exc_value, exc_tb)

    def handle_thread(args):
        text = ''.join(traceback.format_exception(args.exc_type, args.exc_value, args.exc_traceback))
        error(f'thread:{getattr(args.thread, "name", "unknown")}', text)
        if prev_thread:
            prev_thread(args)

    sys.excepthook = handle_sys
    threading.excepthook = handle_thread
