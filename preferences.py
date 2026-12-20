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


def read_ai():
    # 复用原配置文件，旧版本只保存了加密后的 DeepSeek Key 字符串。
    data = read('deepseek.json')
    if isinstance(data, str) and data:
        return {'secret': data, 'auto': bool(read('auto.json', False))}
    return data if isinstance(data, dict) else {}


def save_ai(service, key, auto):
    if service is None:
        (ROOT / 'deepseek.json').unlink(missing_ok=True)
        return
    # 地址、密钥和自动解读选项一起替换，避免只写入一部分。
    secret = ''
    if key:
        bound = json.dumps([service['base_url'], key]).encode()
        secret = _protect(bound).hex()
    save('deepseek.json', {'service': service, 'secret': secret, 'auto': bool(auto)})


def get_key(saved):
    if not saved.get('secret'):
        return ''
    try:
        value = _protect(bytes.fromhex(saved['secret']), True).decode()
        if 'service' not in saved:
            return value
        address, key = json.loads(value)
        if address == saved['service']['base_url']:
            return key
    except (ValueError, TypeError, KeyError, OSError):
        pass
    raise ValueError('无法读取此地址的密钥，请在 AI 设置中重新填写。')
