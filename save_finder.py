"""仅查找本机游戏目录和当前 Steam 用户的本地同步文件。"""
from __future__ import annotations

import os
from pathlib import Path
import re
import subprocess

_STEAM_ID_BASE = 76561197960265728


def _registry(subkey, name, *, machine=False):
    if os.name != 'nt':
        return None
    import winreg

    hive = winreg.HKEY_LOCAL_MACHINE if machine else winreg.HKEY_CURRENT_USER
    try:
        with winreg.OpenKey(hive, subkey) as key:
            return winreg.QueryValueEx(key, name)[0]
    except OSError:
        return None


def _steam_root():
    path = (_registry(r'Software\Valve\Steam', 'SteamPath')
            or _registry(r'Software\WOW6432Node\Valve\Steam', 'InstallPath', machine=True)
            or _registry(r'Software\Valve\Steam', 'InstallPath', machine=True))
    if path:
        return Path(path)
    program_files = os.environ.get('ProgramFiles(x86)') or os.environ.get('ProgramFiles')
    return Path(program_files) / 'Steam' if program_files else None


def _read_config(path):
    try:
        return path.read_text(encoding='utf-8-sig', errors='replace')
    except OSError:
        return ''


def _installations(steam, app):
    config = _read_config(steam / 'steamapps/libraryfolders.vdf')
    roots = {steam}
    for value in re.findall(r'"path"\s*"([^"]+)"', config, re.IGNORECASE):
        library = Path(value.replace(r'\\', os.sep))
        if library.is_absolute():
            roots.add(library)
    for root in roots:
        apps = root / 'steamapps'
        manifest = _read_config(apps / f'appmanifest_{app}.acf')
        folder = re.search(r'"installdir"\s*"([^"\\/]+)"', manifest, re.IGNORECASE)
        if folder and folder[1] not in ('.', '..'):
            yield apps / 'common' / folder[1]


def _remote_folders(steam, app, user):
    data = steam / 'userdata'
    if user:
        yield data / str(user) / app / 'remote'
        return
    # Steam 退出后 ActiveUser 可能为零。仅在本机只有一个对应账号时自动跟随。
    folders = [p for p in data.glob(f'*/{app}/remote') if p.parent.parent.name.isdecimal()]
    if len(folders) == 1:
        yield folders[0]


def locations(app):
    """只传递当前游戏的 Steam 安装目录、云副本目录和本机账户。"""
    steam = _steam_root()
    user = _registry(r'Software\Valve\Steam\ActiveProcess', 'ActiveUser')
    return {
        'libraries': list(_installations(steam, app)) if steam and app else [],
        'remote': list(_remote_folders(steam, app, user)) if steam and app else [],
        'account': str(_STEAM_ID_BASE + user) if user else '',
    }


def origin(path: Path) -> str:
    parts = {part.casefold() for part in path.parts}
    if 'userdata' in parts and 'remote' in parts:
        return 'Steam 云存档本地副本'
    if 'steamapps' in parts:
        return '游戏安装目录'
    return '本机游戏存档'


def running(game):
    app, exe = game.get('steam'), game.get('process')
    if not app or not exe:
        return False
    if _registry(r'Software\Valve\Steam\Apps' + '\\' + app, 'Running'):
        return True
    if os.name != 'nt':
        return False
    tasklist = Path(os.environ.get('SystemRoot', r'C:\Windows')) / 'System32/tasklist.exe'
    try:
        result = subprocess.run(
            [str(tasklist), '/FI', f'IMAGENAME eq {exe}', '/NH', '/FO', 'CSV'],
            capture_output=True, timeout=1.5, creationflags=subprocess.CREATE_NO_WINDOW,
        )
    except (OSError, subprocess.TimeoutExpired):
        return False
    return f'"{exe}"'.lower().encode() in result.stdout.lower()
