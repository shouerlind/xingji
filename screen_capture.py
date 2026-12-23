"""本机游戏窗口或屏幕截图，并压缩为适合多模态模型的 JPEG。"""
from __future__ import annotations

import base64
import ctypes
from ctypes import wintypes
from datetime import datetime
import io
import os
from pathlib import Path

from PIL import Image


_PROCESS_QUERY_LIMITED_INFORMATION = 0x1000


class _RECT(ctypes.Structure):
    _fields_ = [('left', wintypes.LONG), ('top', wintypes.LONG),
                ('right', wintypes.LONG), ('bottom', wintypes.LONG)]


class _POINT(ctypes.Structure):
    _fields_ = [('x', wintypes.LONG), ('y', wintypes.LONG)]


def _process_name(pid: int) -> str:
    if os.name != 'nt' or not pid:
        return ''
    kernel32 = ctypes.windll.kernel32
    handle = kernel32.OpenProcess(_PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if not handle:
        return ''
    try:
        buf = ctypes.create_unicode_buffer(512)
        size = wintypes.DWORD(len(buf))
        if kernel32.QueryFullProcessImageNameW(handle, 0, buf, ctypes.byref(size)):
            return Path(buf.value).name.lower()
    finally:
        kernel32.CloseHandle(handle)
    return ''


def find_window_rect(process_name: str = '', *, exclude_pid: int = 0) -> tuple[tuple[int, int, int, int] | None, str]:
    """寻找目标游戏窗口客户区在屏幕上的矩形；未找到时返回 None。"""
    if os.name != 'nt' or not process_name:
        return None, ''
    target = process_name.lower()
    user32 = ctypes.windll.user32
    candidates: list[tuple[int, tuple[int, int, int, int], str]] = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def callback(hwnd, _lparam):
        if not user32.IsWindowVisible(hwnd) or user32.IsIconic(hwnd):
            return True
        pid = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if not pid.value or pid.value == exclude_pid:
            return True
        if _process_name(pid.value) != target:
            return True
        client = _RECT()
        if not user32.GetClientRect(hwnd, ctypes.byref(client)):
            return True
        width, height = client.right - client.left, client.bottom - client.top
        if width < 240 or height < 180:
            return True
        origin = _POINT(0, 0)
        if not user32.ClientToScreen(hwnd, ctypes.byref(origin)):
            return True
        length = user32.GetWindowTextLengthW(hwnd)
        title_buf = ctypes.create_unicode_buffer(length + 1)
        user32.GetWindowTextW(hwnd, title_buf, length + 1)
        rect = (origin.x, origin.y, width, height)
        candidates.append((width * height, rect, title_buf.value.strip()))
        return True

    user32.EnumWindows(callback, 0)
    if not candidates:
        return None, ''
    candidates.sort(key=lambda item: item[0], reverse=True)
    _, rect, title = candidates[0]
    return rect, title


def _clamp_region(rect: tuple[int, int, int, int], virtual: dict) -> dict | None:
    left, top, width, height = rect
    v_left, v_top = virtual['left'], virtual['top']
    v_right, v_bottom = v_left + virtual['width'], v_top + virtual['height']
    x1 = max(v_left, left)
    y1 = max(v_top, top)
    x2 = min(v_right, left + width)
    y2 = min(v_bottom, top + height)
    if x2 - x1 < 120 or y2 - y1 < 120:
        return None
    return {'left': x1, 'top': y1, 'width': x2 - x1, 'height': y2 - y1}


def capture(process_name: str = '', game_name: str = '', *, max_side: int = 1280) -> dict:
    """截取当前游戏窗口画面；若游戏未运行则回退至主屏幕。"""
    import mss

    with mss.mss() as sct:
        virtual = sct.monitors[0]
        primary = sct.monitors[1] if len(sct.monitors) > 1 else virtual
        rect, title = find_window_rect(process_name, exclude_pid=os.getpid())
        region = _clamp_region(rect, virtual) if rect else None
        if region:
            source = f'游戏画面 · {game_name or title or process_name}'
        else:
            region = primary
            source = '当前主屏幕（未检测到游戏窗口）' if process_name else '当前主屏幕'
        raw = sct.grab(region)
        image = Image.frombytes('RGB', raw.size, raw.bgra, 'raw', 'BGRX')

    width, height = image.size
    if max(width, height) > max_side:
        scale = max_side / max(width, height)
        width, height = max(1, round(width * scale)), max(1, round(height * scale))
        image = image.resize((width, height), Image.Resampling.LANCZOS)

    buffer = io.BytesIO()
    image.save(buffer, format='JPEG', quality=82, optimize=True)
    encoded = base64.b64encode(buffer.getvalue()).decode('ascii')
    return {
        'dataUrl': 'data:image/jpeg;base64,' + encoded,
        'width': width,
        'height': height,
        'bytes': buffer.tell(),
        'source': source,
        'capturedAt': datetime.now().strftime('%H:%M:%S'),
    }
