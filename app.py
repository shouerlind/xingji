"""行迹 · 本机存档攻略。"""
from __future__ import annotations

import ctypes
import json
import os
import time
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from threading import Lock
import uuid

import advisor
import ai_client
import app_log
import gap_log
import guide_modules
import hotkeys
import preferences
import save_finder
import screen_capture
import web_search


@dataclass(frozen=True)
class Save:
    path: Path
    modified: int
    size: int
    inode: int

    @classmethod
    def inspect(cls, path):
        stat = path.stat()
        return cls(path, stat.st_mtime_ns, stat.st_size, stat.st_ino)

    def label(self):
        date = datetime.fromtimestamp(self.modified / 1e9)
        return f'{self.path.name}  ·  {date:%Y-%m-%d %H:%M:%S}'

    @property
    def save_group(self):
        # 神界的每个槽位各有一层同名目录，跨槽位时按剧情目录分组。
        folder = self.path.parent
        if self.path.suffix.lower() == '.lsv' and folder.name == self.path.stem:
            return folder.parent
        return folder


@dataclass
class Snapshot:
    source: Save
    progress: dict
    changes: list[str]

    def token(self,key):
        src=self.source
        return f'{key}:{src.path}:{src.modified}:{src.size}:{src.inode}'

    def display(self):
        return {
            'name': self.source.path.name,
            'label': self.source.label(),
            'origin': save_finder.origin(self.source.path),
            'location': self.progress['location'],
            'facts': self.progress['facts'],
            'tips': self.progress['tips'],
            'changes': self.changes,
            'journal': self.progress.get('journal'),
            'plans': self.progress.get('plans'),
        }


def compare(previous, current):
    changes = []
    if previous['location'] != current['location']:
        changes.append(f"{previous['location']} → {current['location']}")
    for name, value in current['facts'].items():
        before = previous['facts'].get(name)
        if before is not None and before != value:
            changes.append(f'{name}  {before} → {value}')
    old = previous.get('quests', {})
    new = current.get('quests', {})
    if 'quests' in previous and 'quests' in current:
        added = len(new.keys() - old.keys())
        removed = len(old.keys() - new.keys())
        changed = sum(old[key] != new[key] for key in old.keys() & new.keys())
        for count, label in ((added, '新增'), (removed, '减少'), (changed, '状态变化')):
            if count:
                changes.append(f'任务记录{label} {count} 条')
    for group, field in [('chests', 'done'), ('relics', 'status'), ('tasks', 'status')]:
        before = {row['id']: row for row in previous.get('journal', {}).get(group, [])}
        for row in current.get('journal', {}).get(group, []):
            prior = before.get(row['id'])
            if not prior:
                continue
            if prior[field] != row[field]:
                state = row[field]
                if group == 'chests':
                    state = '已开启' if state else '未开启'
                changes.append(f"{row['title']} · {state}")
            elif group == 'tasks' and row['status'] == '进行中' and prior['current'] != row['current']:
                changes.append(f"{row['title']} · {row['current']}")
    return changes


_HWND_TOPMOST = -1
_HWND_NOTOPMOST = -2
_SWP_NOSIZE = 0x0001
_SWP_NOMOVE = 0x0002
_SWP_NOACTIVATE = 0x0010
_SWP_ASYNCWINDOWPOS = 0x4000


def _window_hwnd(window, title=''):
    if os.name != 'nt' or not window:
        return 0
    native = getattr(window, 'native', None)
    if native is not None:
        handle = getattr(native, 'Handle', None)
        if handle is not None:
            try:
                return int(handle.ToInt64())
            except Exception:
                pass
    if title:
        return int(ctypes.windll.user32.FindWindowW(None, title) or 0)
    return 0


def _set_window_opacity(hwnd: int, alpha: float):
    if os.name != 'nt' or not hwnd:
        return False
    clamped = max(0.58, min(1.0, float(alpha)))
    user32 = ctypes.windll.user32
    style = user32.GetWindowLongW(hwnd, -20)
    user32.SetWindowLongW(hwnd, -20, style | 0x80000)
    return bool(user32.SetLayeredWindowAttributes(hwnd, 0, round(clamped * 255), 2))


def _set_window_topmost(hwnd: int, enabled: bool):
    """用异步 Win32 SetWindowPos 置顶，绕开 pywebview WinForms 跨线程设置 TopMost 引发的 GIL 死锁。"""
    if os.name != 'nt' or not hwnd:
        return False
    user32 = ctypes.windll.user32
    user32.SetWindowPos.argtypes = [
        ctypes.c_void_p, ctypes.c_void_p,
        ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_uint,
    ]
    user32.SetWindowPos.restype = ctypes.c_int
    insert_after = ctypes.c_void_p(_HWND_TOPMOST if enabled else _HWND_NOTOPMOST)
    flags = _SWP_NOMOVE | _SWP_NOSIZE | _SWP_NOACTIVATE | _SWP_ASYNCWINDOWPOS
    return bool(user32.SetWindowPos(ctypes.c_void_p(hwnd), insert_after, 0, 0, 0, 0, flags))


class _RECT(ctypes.Structure):
    _fields_ = [('left', ctypes.c_long), ('top', ctypes.c_long),
                ('right', ctypes.c_long), ('bottom', ctypes.c_long)]


class _POINT(ctypes.Structure):
    _fields_ = [('x', ctypes.c_long), ('y', ctypes.c_long)]


def _cursor_pos():
    if os.name == 'nt':
        pt = _POINT()
        if ctypes.windll.user32.GetCursorPos(ctypes.byref(pt)):
            return int(pt.x), int(pt.y)
    return 0, 0


def _move_window_async(hwnd: int, x: int, y: int):
    if os.name != 'nt' or not hwnd:
        return False
    user32 = ctypes.windll.user32
    user32.SetWindowPos.argtypes = [
        ctypes.c_void_p, ctypes.c_void_p,
        ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_uint,
    ]
    user32.SetWindowPos.restype = ctypes.c_int
    # SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS
    flags = _SWP_NOSIZE | 0x0004 | _SWP_NOACTIVATE | _SWP_ASYNCWINDOWPOS
    return bool(user32.SetWindowPos(ctypes.c_void_p(hwnd), None, int(x), int(y), 0, 0, flags))


def _work_area():
    if os.name == 'nt':
        try:
            rc = _RECT()
            if ctypes.windll.user32.SystemParametersInfoW(0x0030, 0, ctypes.byref(rc), 0):
                if rc.right - rc.left > 400 and rc.bottom - rc.top > 300:
                    return rc.left, rc.top, rc.right, rc.bottom
        except Exception:
            pass
    return 0, 0, 1920, 1080


def _place_hud_top_right(hwnd: int, *, force: bool = False):
    """按物理工作区把 HUD 停靠在屏幕右上角，避免高 DPI 下 pywebview 坐标放大导致窗口飞出屏幕外。"""
    if os.name != 'nt' or not hwnd:
        return False
    user32 = ctypes.windll.user32
    rc = _RECT()
    if not user32.GetWindowRect(hwnd, ctypes.byref(rc)):
        return False
    w, h = max(300, rc.right - rc.left), max(150, rc.bottom - rc.top)
    wl, wt, wr, wb = _work_area()
    offscreen = rc.right < wl + 80 or rc.left > wr - 80 or rc.bottom < wt + 60 or rc.top > wb - 60
    if not force and not offscreen:
        return False
    nx = max(wl + 16, wr - w - 24)
    ny = max(wt + 16, wt + 24)
    user32.SetWindowPos.argtypes = [
        ctypes.c_void_p, ctypes.c_void_p,
        ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_uint,
    ]
    user32.SetWindowPos.restype = ctypes.c_int
    flags = _SWP_NOSIZE | _SWP_NOACTIVATE | _SWP_ASYNCWINDOWPOS
    return bool(user32.SetWindowPos(ctypes.c_void_p(hwnd), ctypes.c_void_p(_HWND_TOPMOST), nx, ny, 0, 0, flags))


class Guide:
    def __init__(self):
        self._custom = {}
        self._previous = {}
        self._selection = {}
        self._lock = Lock()
        self._mode_lock = Lock()
        self._advisor = advisor.Advisor()
        self._ai_lock = Lock()
        self._ai_revision = 0
        self._storage_warning = preferences.storage_warning()
        self._plugins = guide_modules.Plugins()
        self._chosen = preferences.read("game.json", "")
        self._main = None
        self._main_hwnd = 0
        self._pinned = False
        self._companion = None
        self._companion_hwnd = 0
        self._companion_visible = False
        self._drag_origin = None
        self._companion_state = {}
        self._shots = {}
        self._pending_shot = None
        self._hotkeys = hotkeys.GlobalHotkeys(self.toggle_companion, self.capture_to_companion)
        self._hotkey_bindings = {}
        self._book = {}
        self._book_key = ''
        self._mode = preferences.read('mode.json', 'balanced')
        if self._mode not in preferences.MODES:
            self._mode = 'balanced'
        self._spoiler_guard = bool(preferences.read('spoiler_guard.json', True))
        try:
            self._hud_opacity = max(0.58, min(1.0, float(preferences.read('hud_opacity.json', 0.92))))
        except (TypeError, ValueError):
            self._hud_opacity = 0.92
        self._hud_compact = bool(preferences.read('hud_compact.json', False))

    def startup(self):
        installed = self._plugins.installed
        current = next((key for key, game in installed.items() if save_finder.running(game)), '')
        if not current:
            current = self._chosen if self._chosen in installed else next(iter(installed), '')
        return self._state(current)

    def _state(self, key):
        return {'game': key, 'games': list(self._plugins.installed.values()), 'mode': self._mode,
                'storageWarning': self._storage_warning, 'spoilerGuard': self._spoiler_guard,
                'hudOpacity': self._hud_opacity, 'hudCompact': self._hud_compact,
                'hotkeys': dict(self._hotkey_bindings), 'gapCount': gap_log.count(),
                'catalog': self._plugins.listing(), **self.ai_state()}

    def ai_state(self):
        saved = preferences.read_ai()
        return {'ai': bool(saved), 'auto': bool(saved.get('auto')),
                'aiService': saved.get('service', ai_client.DEEPSEEK), 'aiDefault': ai_client.DEEPSEEK,
                'aiHasKey': bool(saved.get('secret')), 'aiRevision': self._ai_revision}

    def ai_models(self, key, settings):
        return ai_client.models(key, settings)

    def test_ai(self, key=None, settings=None):
        return advisor.test_connection(key, settings)

    def configure_ai(self, key, auto, settings=None):
        with self._ai_lock:
            previous = self.ai_state()
            if key == '' and settings is None:
                service, secret = None, ''
            else:
                service, secret = ai_client.connection(key, settings)
            preferences.save_ai(service, secret, auto)
            if previous['aiService'] != service or key is not None:
                self._advisor = advisor.Advisor()
                self._ai_revision += 1
            return service is not None

    def modules(self):
        return self._plugins.list_remote()

    def encyclopedia(self, key):
        with self._lock:
            self._previous.clear()
            self._book = {}
            self._book_key = ''
            adapter = self._plugins.use(key)
            self._remember(key)
            can_read = all(callable(getattr(adapter, name, None)) for name in ('discover', 'parse'))
            load = getattr(adapter, 'encyclopedia', None)
            if callable(load):
                self._book = load()
            self._book_key = key
            return {'journal': self._book, 'canRead': can_read}

    def install_game(self, key):
        with self._lock:
            self._plugins.install(key)
            self._book_key = ''
            self._book = {}
            self._previous.clear()
            self._remember(key)
            return self._state(key)

    def uninstall_game(self, key):
        with self._lock:
            self._plugins.remove(key)
            if self._book_key == key:
                self._book_key = ''
                self._book = {}
            self._previous.pop(key, None)
            self._custom.pop(key, None)
            self._selection.pop(key, None)
            if key == self._chosen:
                self._remember(next(iter(self._plugins.installed), ''))
            return self._state(self._chosen)

    def _remember(self, key):
        if key != self._chosen:
            self._chosen = key
            try:
                preferences.save('game.json', key)
            except OSError:
                # 插件操作已完成，保存上次选择失败时仍可在本次运行使用。
                if not self._storage_warning:
                    self._storage_warning = '本次选择已生效，但无法保存上次使用的游戏。'

    def _prepare_ask(self, question, revision, mode, game=None, *, allow_empty=False):
        question = (question or '').strip()
        if len(question) > 300:
            raise ValueError('请将问题控制在 300 字以内。')
        with self._lock:
            key = self._plugins.active
            saved = self._previous.get(key)
            if not key or (game and game != key) or mode not in preferences.MODES:
                raise ValueError('游戏或路线已更换，请重新提问。')
            if revision and (not saved or revision != saved.token(key)):
                raise ValueError('进度已更新，请按最新路线重试。')
            if not revision and not ((question or allow_empty) and self._book_key == key and self._book):
                raise ValueError('请先加载游戏百科或存档。')
            progress = dict(saved.progress) if revision else {'game_name': self._plugins.installed[key]['name']}
            if key == self._book_key:
                progress['encyclopedia'] = self._book
            plan = progress.get('plans', {}).get(mode, {})
        return key, question, progress, plan

    def ask(self, question, revision, mode, history=None, game=None):
        _, question, progress, plan = self._prepare_ask(question, revision, mode, game)
        return self._advisor.answer(progress, mode, plan, question, history)

    def ask_plus(self, question, revision, mode, history=None, game=None, shot_id='', use_web=False):
        shot = self._shots.get(shot_id) if shot_id else None
        if shot_id and not shot:
            raise ValueError('截图已失效，请重新截屏。')
        image_url = shot['dataUrl'] if shot else ''
        key, question, progress, plan = self._prepare_ask(
            question, revision, mode, game, allow_empty=bool(image_url)
        )
        effective_question = question or (
            '结合这张游戏画面和当前进度，告诉我现在该怎么走或注意什么。' if image_url else ''
        )
        first = next(iter(plan.get('actions', [])), {})
        target = first.get('title', '')
        web_results = []
        if use_web and effective_question:
            query = web_search.build_query(
                progress.get('game_name', ''), progress.get('location', ''), target, effective_question
            )
            web_results = web_search.search(query, limit=5)
        answer = self._advisor.answer(
            progress, mode, plan, effective_question, history,
            image_url=image_url, web_results=web_results,
        )
        logged = False
        if gap_log.should_auto_log(effective_question, used_image=bool(image_url), used_web=bool(use_web)):
            radar = (progress.get('journal') or {}).get('radar') or {}
            logged = gap_log.record(
                game=key, location=progress.get('location', ''), mode=mode, target=target,
                question=effective_question, answer=answer, player=radar.get('player'),
                used_image=bool(image_url), used_web=bool(use_web), sources=web_results, manual=False,
            )
        return {
            'answer': answer,
            'sources': web_results,
            'loggedGap': logged,
            'usedImage': bool(image_url),
            'usedWeb': bool(use_web),
            'webCount': len(web_results),
            'gapCount': gap_log.count(),
        }

    def capture_screen(self, hide_companion=True):
        with self._lock:
            key = self._plugins.active or self._chosen
            game = self._plugins.installed.get(key) or {}
        companion = self._companion
        hid = False
        if hide_companion and companion and self._companion_visible and not companion.events.closing.is_set():
            try:
                companion.hide()
                hid = True
                time.sleep(0.14)
            except Exception:
                hid = False
        try:
            shot = screen_capture.capture(game.get('process', ''), game.get('name', ''))
        finally:
            if hid and companion and not companion.events.closing.is_set():
                try:
                    companion.show()
                except Exception:
                    pass
        shot_id = uuid.uuid4().hex[:12]
        shot['id'] = shot_id
        self._shots[shot_id] = shot
        if len(self._shots) > 6:
            self._shots.pop(next(iter(self._shots)))
        return shot

    def consume_pending_shot(self):
        shot = self._pending_shot
        self._pending_shot = None
        return shot

    def log_gap(self, question, answer, game='', location='', mode='', target='', sources=None):
        with self._lock:
            key = game or self._plugins.active or self._chosen
            saved = self._previous.get(key)
            radar = (saved.progress.get('journal') or {}).get('radar') or {} if saved else {}
            loc = location or (saved.progress.get('location', '') if saved else '')
        ok = gap_log.record(
            game=key, location=loc, mode=mode or self._mode, target=target,
            question=question, answer=answer, player=radar.get('player'),
            sources=sources, manual=True,
        )
        return {'ok': ok, 'gapCount': gap_log.count()}

    def hotkey_state(self):
        return dict(self._hotkey_bindings)

    def mode(self, mode):
        if mode not in preferences.MODES:
            raise ValueError('请选择游玩目标。')
        with self._mode_lock:
            self._mode = mode
            preferences.save('mode.json', mode)
        return mode

    def set_spoiler_guard(self, enabled):
        self._spoiler_guard = bool(enabled)
        try:
            preferences.save('spoiler_guard.json', self._spoiler_guard)
        except OSError:
            pass
        return self._spoiler_guard

    def hud_set_mode(self, compact):
        self._hud_compact = bool(compact)
        try:
            preferences.save('hud_compact.json', self._hud_compact)
        except OSError:
            pass
        window = self._companion
        if window and not window.events.closing.is_set():
            try:
                if self._hud_compact:
                    window.resize(364, 240)
                else:
                    window.resize(416, 624)
            except Exception:
                pass
        return self._hud_compact

    def report_js_error(self, page, detail):
        app_log.error(f'js:{page}', str(detail or '')[:800])
        return True

    def hud_set_opacity(self, alpha):
        try:
            value = max(0.58, min(1.0, float(alpha)))
        except (TypeError, ValueError):
            value = 0.92
        self._hud_opacity = round(value, 2)
        try:
            preferences.save('hud_opacity.json', self._hud_opacity)
        except OSError:
            pass
        hwnd = self._companion_hwnd or _window_hwnd(self._companion, '行迹 · 随玩 HUD')
        if hwnd:
            self._companion_hwnd = hwnd
            _set_window_opacity(hwnd, self._hud_opacity)
        return self._hud_opacity

    def hud_drag_begin(self):
        hwnd = self._companion_hwnd or _window_hwnd(self._companion, '行迹 · 随玩 HUD')
        if not hwnd or os.name != 'nt':
            self._drag_origin = None
            return False
        self._companion_hwnd = hwnd
        rc = _RECT()
        if not ctypes.windll.user32.GetWindowRect(hwnd, ctypes.byref(rc)):
            self._drag_origin = None
            return False
        cx, cy = _cursor_pos()
        self._drag_origin = (hwnd, int(rc.left), int(rc.top), cx, cy)
        return True

    def hud_drag_step(self):
        origin = self._drag_origin
        if not origin:
            return False
        hwnd, wx0, wy0, cx0, cy0 = origin
        cx, cy = _cursor_pos()
        return _move_window_async(hwnd, wx0 + (cx - cx0), wy0 + (cy - cy0))

    def hud_drag_end(self):
        self._drag_origin = None
        return True

    def _notify_hud_visible(self, visible: bool):
        main = self._main
        if main and not main.events.closing.is_set():
            try:
                main.run_js(f'companionVisible({"true" if visible else "false"})')
            except Exception:
                pass

    def close_companion(self):
        app_log.info('hud', 'close_companion')
        self._companion_visible = False
        self._notify_hud_visible(False)
        window = self._companion
        if window and not window.events.closing.is_set() and not window.events.closed.is_set():
            from threading import Timer
            def _destroy():
                try:
                    if not window.events.closing.is_set() and not window.events.closed.is_set():
                        window.destroy()
                except Exception:
                    pass
            Timer(0.05, _destroy).start()
        return True

    def show_companion(self):
        import webview
        app_log.info('hud', f'show_companion existing={bool(self._companion)} compact={self._hud_compact}')
        if self._companion:
            self._companion.restore()
            self._companion.show()
            self._companion_visible = True
            self._notify_hud_visible(True)
            hwnd = self._companion_hwnd or _window_hwnd(self._companion, '行迹 · 随玩 HUD')
            if hwnd:
                self._companion_hwnd = hwnd
                _place_hud_top_right(hwnd, force=False)
                _set_window_topmost(hwnd, True)
                _set_window_opacity(hwnd, self._hud_opacity)
            return
        w, h = (364, 240) if self._hud_compact else (416, 624)
        # 不向 create_window 传 x/y，避免高 DPI 下被 pywebview 二次放大到屏幕之外；加载后按真实工作区停靠右上角。
        window = webview.create_window(
            '行迹 · 随玩 HUD', html=page_html('companion'), js_api=self,
            width=w, height=h, min_size=(316, 152),
            frameless=True, easy_drag=False, shadow=True, on_top=True,
            text_select=True, background_color='#0b1115',
        )
        self._companion = window
        self._companion_hwnd = 0
        self._companion_visible = True
        self._notify_hud_visible(True)

        def on_loaded():
            self._companion_hwnd = _window_hwnd(window, '行迹 · 随玩 HUD')
            _place_hud_top_right(self._companion_hwnd, force=True)
            _set_window_opacity(self._companion_hwnd, self._hud_opacity)
            app_log.info('hud', f'loaded hwnd={self._companion_hwnd}')

        def closed():
            if self._companion is window:
                self._companion = None
                self._companion_hwnd = 0
                self._companion_visible = False
                main = self._main
                if main and not main.events.closing.is_set():
                    main.run_js('companionClosed()')

        window.events.loaded += on_loaded
        # closing 在窗口线程同步执行，等窗口退出后再通知百科，避免阻塞下一次切换。
        window.events.closed += closed

    def toggle_companion(self):
        window = self._companion
        if window and not window.events.closing.is_set():
            if self._companion_visible:
                window.hide()
                self._companion_visible = False
                self._notify_hud_visible(False)
                app_log.info('hud', 'toggle -> hidden')
            else:
                window.restore()
                window.show()
                self._companion_visible = True
                self._notify_hud_visible(True)
                hwnd = self._companion_hwnd or _window_hwnd(window, '行迹 · 随玩 HUD')
                if hwnd:
                    self._companion_hwnd = hwnd
                    _place_hud_top_right(hwnd, force=False)
                    _set_window_topmost(hwnd, True)
                    _set_window_opacity(hwnd, self._hud_opacity)
                app_log.info('hud', 'toggle -> shown')
            return self._companion_visible
        main = self._main
        if main and not main.events.closing.is_set():
            main.run_js('showCompanion()')
        else:
            self.show_companion()
        return True

    def capture_to_companion(self):
        shot = self.capture_screen(hide_companion=True)
        self._pending_shot = shot
        if self._hud_compact:
            self._hud_compact = False
        window = self._companion
        if window and not window.events.closing.is_set():
            try:
                window.resize(416, 624)
            except Exception:
                pass
            window.restore()
            window.show()
            self._companion_visible = True
            hwnd = self._companion_hwnd or _window_hwnd(window, '行迹 · 随玩 HUD')
            if hwnd:
                self._companion_hwnd = hwnd
                _set_window_opacity(hwnd, self._hud_opacity)
            if window.events.loaded.is_set():
                self._pending_shot = None
                window.run_js('attachShot(' + json.dumps(shot) + ')')
            return
        main = self._main
        if main and not main.events.closing.is_set():
            main.run_js('showCompanion()')
        else:
            self.show_companion()

    def _close_windows(self):
        self._hotkeys.stop()
        self._main = None
        window = self._companion
        if window and not window.events.closing.is_set() and not window.events.closed.is_set():
            window.destroy()

    def update_companion(self, state):
        if state == self._companion_state:
            return
        self._companion_state = state
        window = self._companion
        if window and window.events.loaded.is_set() and not window.events.closing.is_set():
            window.run_js('apply(' + json.dumps(state) + ')')

    def companion_state(self):
        return self._companion_state

    def companion_action(self, action, value=''):
        if action not in ('settings', 'book', 'mode', 'save') or not self._main:
            return
        if action != 'mode':
            self._main.restore()
            self._main.show()
        args = json.dumps([action, value])
        self._main.run_js(f'companionAction(...{args})')

    def _saves(self, key):
        adapter = self._plugins.use(key)
        steam = save_finder.locations(self._plugins.installed[key].get('steam'))
        paths = set(adapter.discover(steam))
        if key in self._custom:
            paths.add(self._custom[key])
        saves = []
        for path in paths:
            try:
                saves.append(Save.inspect(path))
            except FileNotFoundError:
                continue  # 自动存档切换时，旧文件可能已被移走。
        return sorted(saves, key=lambda s: (s.modified, str(s.path)), reverse=True)

    def refresh(self, key, pinned='', force=False, revision=''):
        with self._lock:
            result = self._refresh(key, pinned, force)
            # 任务和图鉴只在进度变更时传到窗口，轮询仅传档位信息。
            snapshot = self._previous.get(key)
            if snapshot:
                token = snapshot.token(key)
                result['revision'] = token
                if revision == token and not force:
                    result.pop('view', None)
            return result

    def _refresh(self, key, pinned, force):
        try:
            if key != self._plugins.active:
                self._previous.clear()
            adapter = self._plugins.use(key)
            self._remember(key)
            game = self._plugins.installed[key]
        except (OSError, ValueError) as error:
            return {'saves': [], 'view': None, 'warning': str(error)}
        if self._selection.get(key) != pinned:
            self._previous.pop(key, None)
            self._selection[key] = pinned
        last = self._previous.get(key)
        result = {'saves': [], 'view': last.display() if last else None, 'warning': ''}
        try:
            saves = self._saves(key)
            result['saves'] = [{'path': str(s.path), 'label': s.label()} for s in saves]
            active = next((s for s in saves if not pinned or str(s.path) == pinned), None)
            if not active:
                if pinned:
                    result['warning'] = '选中的存档已移走。可切换到“跟随最新存档”。'
                elif last:
                    result['warning'] = '暂时找不到存档，正在重新查找。'
                else:
                    result['hint'] = game['hint']
                return result
            if last and active == last.source and not force:
                return result

            # 等最近的一次写入稳定，再确认读取期间文件没有被替换。
            if time.time_ns() - active.modified < 1_000_000_000:
                time.sleep(0.4)
            if Save.inspect(active.path) != active:
                raise OSError('save in progress')
            try:
                progress = adapter.parse(active.path)
            except ValueError:
                if pinned or last:
                    raise
                for fallback in saves[1:]:
                    try:
                        progress = adapter.parse(fallback.path)
                    except (ValueError, OSError):
                        continue
                    active = fallback
                    result['warning'] = '最新文件尚未就绪，先显示最近可读的存档。'
                    break
                else:
                    raise
            if Save.inspect(active.path) != active:
                raise OSError('save replaced')
            progress['game_name'] = game['name']
            changes = []
            if last and last.source == active:
                changes = last.changes
            elif last and last.source.save_group == active.save_group:
                changes = compare(last.progress, progress)
            snapshot = Snapshot(active, progress, changes)
            result['view'] = snapshot.display()
            self._previous[key] = snapshot
        except OSError:
            result['warning'] = '暂时读不到存档，稍后自动重试。'
        except ValueError as exc:
            result['warning'] = str(exc) or '暂时无法识别此存档，可切换其他槽位。'
        return result

    def browse(self, key):
        import webview
        ext = self._plugins.installed[key]['extension']
        chosen = webview.windows[0].create_file_dialog(
            webview.FileDialog.OPEN, allow_multiple=False, file_types=(f'游戏存档 (*{ext})',)
        )
        if not chosen:
            return ''
        path = Path(chosen[0])
        if path.suffix.lower() != ext or not path.is_file():
            raise ValueError(f'请选择 {ext} 存档文件。')
        with self._lock:
            self._custom[key] = path
        return str(path)

    def pin(self, enabled):
        flag = bool(enabled)
        hwnd = self._main_hwnd or _window_hwnd(self._main, '行迹 · 实时攻略')
        if hwnd:
            self._main_hwnd = hwnd
            if _set_window_topmost(hwnd, flag):
                self._pinned = flag
                app_log.info('window', f'pin={flag}')
                return self._pinned
        app_log.warn('window', f'pin fallback hwnd={hwnd} target={flag}')
        return self._pinned


def page_html(page='guide'):
    root = Path(__file__).parent
    html = (root / (page + '.html')).read_text(encoding='utf-8')
    scripts = ('pixel.js', 'guide.js', 'journey.js') if page == 'guide' else ('companion.js',)
    for asset in ('guide.css', *scripts):
        html = html.replace('/* ' + asset + ' */', (root / asset).read_text(encoding='utf-8'))
    return html


def main():
    import webview
    app_log.install_hooks()
    app_log.info('app', 'startup')
    html = page_html()
    guide = Guide()
    window = webview.create_window('行迹 · 实时攻略', html=html, js_api=guide,
                                   width=1260, height=840, min_size=(420, 320),
                                   text_select=True, background_color='#0b1115')
    guide._main = window
    guide._hotkey_bindings = guide._hotkeys.start()
    app_log.info('hotkeys', f'bindings={guide._hotkey_bindings}')

    def on_main_loaded():
        guide._main_hwnd = _window_hwnd(window, '行迹 · 实时攻略')
        app_log.info('app', f'main_loaded hwnd={guide._main_hwnd}')

    window.events.loaded += on_main_loaded
    window.events.closed += guide._close_windows
    webview.start(gui='edgechromium')
    app_log.info('app', 'exit')


if __name__ == '__main__':
    main()
