"""Windows 全局快捷键（Alt+G 呼出/隐藏悬浮窗，Alt+S 截屏问 AI）。"""
from __future__ import annotations

import ctypes
from ctypes import wintypes
import os
from threading import Event, Thread


_MOD_ALT = 0x0001
_MOD_NOREPEAT = 0x4000
_WM_HOTKEY = 0x0312
_WM_QUIT = 0x0012

HOTKEY_TOGGLE = 1
HOTKEY_CAPTURE = 2


class GlobalHotkeys:
    def __init__(self, on_toggle, on_capture):
        self._on_toggle = on_toggle
        self._on_capture = on_capture
        self._thread: Thread | None = None
        self._thread_id = 0
        self._ready = Event()
        self.bindings = {'toggle': '', 'capture': ''}

    def start(self) -> dict[str, str]:
        if os.name != 'nt' or self._thread is not None:
            return dict(self.bindings)
        self._thread = Thread(target=self._run, name='xingji-hotkeys', daemon=True)
        self._thread.start()
        self._ready.wait(timeout=2.0)
        return dict(self.bindings)

    def _run(self):
        user32 = ctypes.windll.user32
        kernel32 = ctypes.windll.kernel32
        self._thread_id = kernel32.GetCurrentThreadId()
        # 确保消息队列已创建。
        msg = wintypes.MSG()
        user32.PeekMessageW(ctypes.byref(msg), None, 0, 0, 0)

        mods = _MOD_ALT | _MOD_NOREPEAT
        if user32.RegisterHotKey(None, HOTKEY_TOGGLE, mods, ord('G')):
            self.bindings['toggle'] = 'Alt+G'
        if user32.RegisterHotKey(None, HOTKEY_CAPTURE, mods, ord('S')):
            self.bindings['capture'] = 'Alt+S'
        self._ready.set()

        if not any(self.bindings.values()):
            return
        try:
            while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
                if msg.message == _WM_HOTKEY:
                    if msg.wParam == HOTKEY_TOGGLE and self._on_toggle:
                        Thread(target=self._safe_call, args=(self._on_toggle,), daemon=True).start()
                    elif msg.wParam == HOTKEY_CAPTURE and self._on_capture:
                        Thread(target=self._safe_call, args=(self._on_capture,), daemon=True).start()
        finally:
            if self.bindings['toggle']:
                user32.UnregisterHotKey(None, HOTKEY_TOGGLE)
            if self.bindings['capture']:
                user32.UnregisterHotKey(None, HOTKEY_CAPTURE)

    @staticmethod
    def _safe_call(fn):
        try:
            fn()
        except Exception:
            pass

    def stop(self):
        if os.name == 'nt' and self._thread_id:
            ctypes.windll.user32.PostThreadMessageW(self._thread_id, _WM_QUIT, 0, 0)
            self._thread_id = 0
