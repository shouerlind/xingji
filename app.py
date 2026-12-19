"""行迹 · 本机存档攻略。"""
from __future__ import annotations

import time
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from threading import Lock

import advisor
import guide_modules
import preferences
import save_finder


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


class Guide:
    def __init__(self):
        self._custom = {}
        self._previous = {}
        self._selection = {}
        self._lock = Lock()
        self._mode_lock = Lock()
        self._advisor = advisor.Advisor()
        self._storage_warning = preferences.storage_warning()
        self._plugins = guide_modules.Plugins()
        self._chosen = preferences.read("game.json", "")
        self._window_state = None
        self._mode = preferences.read('mode.json', 'balanced')
        if self._mode not in preferences.MODES:
            self._mode = 'balanced'

    def startup(self):
        installed = self._plugins.installed
        current = next((key for key, game in installed.items() if save_finder.running(game)), '')
        if not current:
            current = self._chosen if self._chosen in installed else next(iter(installed), '')
        return self._state(current)

    def _state(self, key):
        return {'game': key, 'games': list(self._plugins.installed.values()), 'mode': self._mode,
                'storageWarning': self._storage_warning,
                'catalog': self._plugins.listing(),
                'ai': bool(preferences.read('deepseek.json')), 'auto': preferences.read('auto.json', True)}

    def configure_ai(self, key, auto):
        if key is not None:
            preferences.store_key(key)
            self._advisor = advisor.Advisor()
        preferences.save('auto.json', bool(auto))
        return bool(preferences.read('deepseek.json'))

    def modules(self):
        return self._plugins.list_remote()

    def install_game(self, key):
        with self._lock:
            self._plugins.install(key)
            self._previous.clear()
            self._remember(key)
            return self._state(key)

    def uninstall_game(self, key):
        with self._lock:
            self._plugins.remove(key)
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

    def ask(self, question, revision, mode):
        question=question.strip()
        if len(question)>300:
            raise ValueError('请将问题控制在 300 字以内。')
        with self._lock:
            key = self._plugins.active
            saved = self._previous.get(key)
            if not saved or mode not in saved.progress.get('plans', {}) or revision != saved.token(key):
                raise ValueError('进度已更新，请按最新路线重试。')
            progress=saved.progress
            plan=progress['plans'][mode]
        return self._advisor.answer(progress, mode, plan, question)

    def mode(self, mode):
        if mode not in preferences.MODES:
            raise ValueError('请选择游玩目标。')
        with self._mode_lock:
            self._mode = mode
            preferences.save('mode.json', mode)
        return mode

    def compact(self, enabled):
        import webview
        window=webview.windows[0]
        if enabled and not self._window_state:
            self._window_state=(window.width,window.height,window.x,window.y,window.on_top)
            window.restore()
            window.resize(398,332)
            window.on_top=True
        elif not enabled and self._window_state:
            width,height,x,y,top=self._window_state
            window.resize(width,height)
            window.move(x,y)
            window.on_top=top
            self._window_state=None
        return bool(self._window_state)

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
        import webview
        webview.windows[0].on_top = bool(enabled)
        return webview.windows[0].on_top


def page_html():
    root = Path(__file__).parent
    html = (root / 'guide.html').read_text(encoding='utf-8')
    for asset in ('guide.css', 'pixel.js', 'guide.js', 'journey.js'):
        html = html.replace('/* ' + asset + ' */', (root / asset).read_text(encoding='utf-8'))
    return html


def main():
    import webview
    html = page_html()
    webview.create_window('行迹 · 实时攻略', html=html, js_api=Guide(),
                          width=1190, height=830, min_size=(360, 235),
                          text_select=True, background_color='#0d111c')
    webview.start(gui='edgechromium')


if __name__ == '__main__':
    main()
