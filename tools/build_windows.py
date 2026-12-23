"""构建 Windows x64 便携版。需在 Windows 上安装 requirements.txt 及 PyInstaller 6。"""
from __future__ import annotations

import argparse
from pathlib import Path
import platform
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile


ROOT = Path(__file__).resolve().parents[1]
ASSETS = ('guide.html', 'guide.css', 'pixel.js', 'guide.js', 'journey.js',
          'companion.html', 'companion.js', 'publisher.pub')
ARCHIVE = 'Xingji-Windows-x64.zip'
# 这些依赖由动态安装的 ZIP 游戏插件导入，静态扫描无法解析。
IMPORTS = ('argparse', 'base64', 'importlib.resources', 'json', 'os', 'pathlib',
           'struct', 'winreg', 'zipfile', 'zipimport', 'zlib',
           'PIL.Image', 'mss', 'webview.platforms.edgechromium')


def freeze(temp: Path) -> Path:
    from PyInstaller.utils.win32.winmanifest import create_application_manifest

    # clr_loader 将 Python.Runtime.dll 的绝对路径按 UTF-8 传给 .NET Framework。
    # 让该进程的 Windows ANSI API 也按 UTF-8 解读路径，支持中文目录和用户名。
    manifest = create_application_manifest().decode('utf-8')
    closing = '</windowsSettings>'
    if closing not in manifest:
        raise RuntimeError('无法添加 UTF-8 路径支持，请检查 PyInstaller 版本。')
    code_page = '<activeCodePage xmlns="http://schemas.microsoft.com/SMI/2019/WindowsSettings">UTF-8</activeCodePage>'
    manifest_path = temp / 'Xingji.manifest'
    manifest_path.write_text(manifest.replace(closing, code_page + closing, 1), encoding='utf-8')
    command = [
        sys.executable, '-m', 'PyInstaller', '--onedir', '--windowed', '--noupx',
        '--name', 'Xingji', '--manifest', str(manifest_path), '--log-level', 'WARN',
        '--specpath', str(temp), '--workpath', str(temp / 'build'), '--distpath', str(temp / 'dist'),
        '--exclude-module', 'games', '--exclude-module', 'modules', '--exclude-module', 'tkinter',
        '--exclude-module', 'PyQt5', '--exclude-module', 'PyQt6', '--exclude-module', 'PySide6',
    ]
    for asset in ASSETS:
        command.extend(['--add-data', f'{ROOT / asset}:.'])
    for module in IMPORTS:
        command.extend(['--hidden-import', module])
    subprocess.run([*command, str(ROOT / 'app.py')], check=True, cwd=temp)
    bundle = temp / 'dist' / 'Xingji'
    (bundle / 'Xingji.exe').rename(bundle / '行迹.exe')
    return bundle


def verify(bundle: Path):
    internal = bundle / '_internal'
    for name in (*ASSETS, 'python312.dll', 'pythonnet/runtime/Python.Runtime.dll',
                 'clr_loader/ffi/dlls/amd64/ClrLoader.dll', 'webview/lib/Microsoft.Web.WebView2.Core.dll',
                 'webview/lib/runtimes/win-x64/native/WebView2Loader.dll'):
        if not (internal / name).is_file():
            raise RuntimeError(f'缺少运行文件 {name}')
    for path in bundle.rglob('*'):
        relative = path.relative_to(bundle)
        if set(relative.parts) & {'modules', 'games', 'plugins', '__pycache__', 'WebView2'}:
            raise RuntimeError(f'发现额外目录 {relative}')
        if path.suffix in ('.key', '.pyc') or path.name in (
            'deepseek.json', 'auto.json', 'mode.json', 'catalog.json', 'plugin-catalog.json', 'game.json',
        ):
            raise RuntimeError(f'发现额外文件 {relative}')


def build(output: Path):
    if sys.platform != 'win32' or platform.machine().lower() not in ('amd64', 'x86_64') or sys.maxsize < 2**32:
        raise SystemExit('请使用 Windows x64 构建。')
    if sys.version_info[:2] != (3, 12):
        raise SystemExit('请用 Python 3.12 构建。')
    output.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix='xingji-build-') as work:
        bundle = freeze(Path(work))
        verify(bundle)
        with TemporaryDirectory(dir=output) as staging:
            temp_zip = Path(staging) / ARCHIVE
            with ZipFile(temp_zip, 'w', compression=ZIP_DEFLATED) as archive:
                for path in sorted(bundle.rglob('*')):
                    if path.is_file():
                        archive.write(path, path.relative_to(bundle.parent))
            with ZipFile(temp_zip) as archive:
                if archive.testzip() is not None:
                    raise RuntimeError('压缩包校验失败')
                count = len(archive.namelist())
            temp_zip.replace(output / ARCHIVE)
    print(f'{output / ARCHIVE}  ({count} files, {(output / ARCHIVE).stat().st_size:,} bytes)')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=ROOT, help='压缩包输出目录')
    build(parser.parse_args().output.resolve())
