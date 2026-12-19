"""用户设置和 Windows 当前账户的密钥保存。"""
import ctypes
from ctypes import wintypes
import json
import os
from pathlib import Path
import sys
from tempfile import NamedTemporaryFile


ROOT = Path(os.getenv('LOCALAPPDATA', Path.home())) / 'Xingji'
if getattr(sys, 'frozen', False):
    ROOT = ROOT / 'Release'
MODES = {'balanced': '推荐路线', 'collect': '全收集', 'ending': '完美结局', 'story': '主线优先'}
WRITE_HINT = '当前窗口无法写入插件或设置。请将行迹压缩包完整解压到「下载」文件夹，再打开新目录里的行迹.exe。'


def storage_warning():
    # Windows 受限启动时，目录可读且 ACL 正常，实际创建文件仍会被拒绝。
    try:
        for folder in (ROOT, ROOT / 'plugins'):
            folder.mkdir(parents=True, exist_ok=True)
            with NamedTemporaryFile(dir=folder):
                pass
    except OSError:
        return WRITE_HINT
    return ''


def save(name, data):
    ROOT.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=ROOT, delete=False) as f:
        temp = Path(f.name)
        f.write(json.dumps(data, ensure_ascii=False).encode('utf-8'))
    try:
        temp.replace(ROOT / name)
    finally:
        temp.unlink(missing_ok=True)


def read(name, default=None):
    try:
        return json.loads((ROOT / name).read_text(encoding='utf-8'))
    except (ValueError, OSError):
        return default


class _Blob(ctypes.Structure):
    _fields_ = [('size', wintypes.DWORD), ('data', ctypes.c_void_p)]


def _protect(raw, decrypt=False):
    memory = ctypes.create_string_buffer(raw)
    src = _Blob(len(raw), ctypes.addressof(memory))
    out = _Blob()
    crypto = ctypes.windll.crypt32
    operate = crypto.CryptUnprotectData if decrypt else crypto.CryptProtectData
    if not operate(ctypes.byref(src), None, None, None, None, 1, ctypes.byref(out)):
        raise OSError('Windows 账户无法读写密钥，请重新填写。')
    try:
        return ctypes.string_at(out.data, out.size)
    finally:
        ctypes.windll.kernel32.LocalFree(ctypes.c_void_p(out.data))


def store_key(value):
    key = value.strip()
    if not key:
        (ROOT / 'deepseek.json').unlink(missing_ok=True)
        return
    if not key.isascii() or not key.isprintable() or ' ' in key or not 12 <= len(key) <= 512:
        raise ValueError('请粘贴完整的 DeepSeek API Key。')
    save('deepseek.json', _protect(key.encode()).hex())


def get_key():
    encoded = read('deepseek.json')
    return _protect(bytes.fromhex(encoded), True).decode() if encoded else ''
