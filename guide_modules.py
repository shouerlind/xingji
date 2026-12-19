"""行迹游戏插件目录、安装和按需加载。"""
from __future__ import annotations

import base64
import hashlib
from http.client import HTTPException
import importlib
import importlib.util
import json
from pathlib import Path
import re
import sys
import tempfile
import time
from threading import Lock
import urllib.request
import zipimport

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

import preferences

REPOSITORY = 'shouerlind/xingji-plugins'
PUBLIC_KEY = Path(__file__).with_name('publisher.pub')
MAX_SIZE = 16 * 1024 * 1024


def _download(filename, limit):
    sources = (
        f'https://raw.githubusercontent.com/{REPOSITORY}/main/',
        'https://shouerlind.github.io/xingji-plugins/',
        f'https://github.com/{REPOSITORY}/releases/latest/download/',
    )
    deadline = time.monotonic() + (6 if filename == 'catalog.json' else 20)
    for index, base in enumerate(sources):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        # 给备用地址留出连接时间，首选地址不可用时也能从公开发行页安装。
        timeout = remaining / (len(sources) - index)
        request = urllib.request.Request(base + filename, headers={'User-Agent': 'Xingji/1.0'})
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                if response.headers.get_content_type() == 'text/html':
                    continue
                data = response.read(limit + 1)
        except (OSError, HTTPException):
            continue
        if len(data) > limit:
            raise ValueError('发布文件长度不符。')
        if data:
            return data
    raise ValueError('暂时无法从 GitHub 下载，请检查网络后重试。')


def _verify(data):
    try:
        if not isinstance(data,dict) or data.get('format')!=1 or not isinstance(data.get('games'),list):
            raise ValueError
        public = Ed25519PublicKey.from_public_bytes(bytes.fromhex(PUBLIC_KEY.read_text().strip()))
        raw = json.dumps(data['games'],sort_keys=True,ensure_ascii=False).encode()
        public.verify(base64.b64decode(data['signature'], validate=True), raw)
        games = {}
        for item in data['games']:
            if item['api'] != 1:
                continue
            key = item['id']
            if (not re.fullmatch('[a-z][a-z0-9_]{0,42}',key) or key in games
                    or not re.fullmatch(r'\d+\.\d+\.\d+', item['version'])
                    or not re.fullmatch('[a-f0-9]{64}', item['sha256'])
                    or not re.fullmatch(r'\.[a-z0-9]+',item['extension'])
                    or not 0<item['size']<=MAX_SIZE
                    or not all(isinstance(item[k],str) for k in ('name','description','hint'))):
                raise ValueError
            games[key] = item
        return games
    except (InvalidSignature, KeyError, TypeError, ValueError):
        raise ValueError('插件目录签名或格式校验失败。') from None


def _version(game):
    return tuple(int(n) for n in game['version'].split('.'))


def _filename(game):
    return f"{game['id']}-{game['version']}.zip"


def _check(content, game):
    if len(content)!=game['size'] or hashlib.sha256(content).hexdigest()!=game['sha256']:
        raise ValueError('游戏插件校验失败，请重新下载安装。')


def _unload(name):
    for module in list(sys.modules):
        if module == name or module.startswith(name+'.'):
            del sys.modules[module]
    importlib.invalidate_caches()


def _load(path,game):
    name='_xingji_'+game['id']
    _check(path.read_bytes(),game)
    _unload(name)
    try:
        spec=zipimport.zipimporter(str(path)).find_spec(name)
        if not spec:
            raise ImportError(name)
        adapter=importlib.util.module_from_spec(spec)
        sys.modules[name]=adapter
        spec.loader.exec_module(adapter)
        if not all(callable(getattr(adapter,k,None)) for k in ('discover','parse')):
            raise ValueError('缺少游戏插件入口。')
        return adapter
    except Exception as error:
        _unload(name)
        raise ValueError(f"{game['name']} 插件加载失败，请检查更新或重新安装。") from error


class Plugins:
    def __init__(self):
        self.root=preferences.ROOT/'plugins'
        self.root.mkdir(parents=True,exist_ok=True)
        self.installed={}
        self._catalog_lock = Lock()
        self._refresh_lock = Lock()
        self.catalog = None
        self.available = {}
        self.active=None
        self.adapter=None
        for info in self.root.glob('*.json'):
            try:
                game=_verify(json.loads(info.read_bytes()))[info.stem]
                if self._path(game).is_file():
                    self.installed[info.stem]=game
            except (ValueError,KeyError,OSError):
                continue

        # 启动即验证本地目录，网络异常时仍能显示已知游戏。
        local = Path(__file__).with_name('modules') / 'catalog.json'
        candidates = [preferences.read('plugin-catalog.json')]
        if local.is_file():
            try:
                candidates.append(json.loads(local.read_bytes()))
            except (OSError, ValueError):
                pass
        for catalog in candidates:
            if not catalog:
                continue
            try:
                games = _verify(catalog)
            except ValueError:
                continue
            if not self.catalog or any(key not in self.available or _version(game) > _version(self.available[key])
                                       for key, game in games.items()):
                self.catalog, self.available = catalog, games

    def _path(self,game):
        return self.root/_filename(game)

    def listing(self, warning=''):
        with self._catalog_lock:
            rows = []
            for key, game in self.available.items():
                local = self.installed.get(key)
                rows.append({**game, 'installed': local['version'] if local else '',
                             'update': bool(local and _version(game) > _version(local))})
            return {'games': rows, 'source': REPOSITORY, 'warning': warning}

    def list_remote(self):
        if not self._refresh_lock.acquire(blocking=False):
            return self.listing('已有一次更新检查正在进行。')
        try:
            catalog = json.loads(_download('catalog.json', 512 * 1024))
            games = _verify(catalog)
            with self._catalog_lock:
                self.catalog, self.available = catalog, games
            preferences.save('plugin-catalog.json', catalog)
            return self.listing()
        except (ValueError, OSError) as error:
            extra = ' 正在显示本地目录。' if self.available else ' 可以稍后重试。'
            return self.listing(str(error) + extra)
        finally:
            self._refresh_lock.release()

    def _release(self):
        if self.active:
            _unload('_xingji_'+self.active)
        self.active=None
        self.adapter=None

    def use(self,key):
        if key not in self.installed:
            raise ValueError('请从插件中心安装这款游戏。')
        if key!=self.active:
            self._release()
            game=self.installed[key]
            self.adapter=_load(self._path(game),game)
            self.active=key
        return self.adapter

    def install(self,key):
        with self._catalog_lock:
            game = self.available.get(key)
            catalog = self.catalog
        if not game:
            raise ValueError('请先刷新插件目录。')
        old=self.installed.get(key)
        if old and _version(old)>_version(game):
            raise ValueError('本地版本较新，请刷新插件目录。')
        bundled = Path(__file__).with_name('modules') / _filename(game)
        content = bundled.read_bytes() if bundled.is_file() else _download(_filename(game), game['size'])
        _check(content, game)
        path=self._path(game)
        if old and old['version'] == game['version'] and old['sha256'] != game['sha256']:
            raise ValueError('同版本的发布文件发生了变化，请检查版本号。')
        previous=self.active
        with tempfile.TemporaryDirectory(dir=self.root) as tmp:
            staging=Path(tmp)/path.name
            staging.write_bytes(content)
            self._release()
            try:
                # 试载成功后才切换安装记录，旧版保留到发布文件完整落盘。
                _load(staging,game)
                _unload('_xingji_'+key)
                staging.replace(path)
                adapter=_load(path,game)
                preferences.save(f'plugins/{key}.json', catalog)
            except Exception:
                _unload('_xingji_'+key)
                if previous:
                    self.use(previous)
                raise
        self.installed[key]=game
        self.adapter=adapter
        self.active=key
        if old and self._path(old)!=path:
            self._path(old).unlink(missing_ok=True)

    def remove(self,key):
        if key not in self.installed:
            return
        if self.active==key:
            self._release()
        (self.root/f'{key}.json').unlink(missing_ok=True)
        game=self.installed.pop(key)
        self._path(game).unlink(missing_ok=True)
