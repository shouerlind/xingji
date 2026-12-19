# 行迹

行迹是一款 Windows 游戏攻略助手。它跟随本机存档，在你保存游戏后更新任务进度和下一步建议。每款游戏的存档解析、路线和攻略资料都由独立插件提供。

**[下载 Windows x64 版](https://github.com/shouerlind/xingji/releases/latest/download/Xingji-Windows-x64.zip)** · [查看发行说明](https://github.com/shouerlind/xingji/releases/latest) · [浏览游戏插件](https://shouerlind.github.io/xingji-plugins/)

## 第一次使用

1. 下载 `Xingji-Windows-x64.zip`，选择「全部解压」，保留 `Xingji` 目录中的所有文件。
2. 双击 `行迹.exe`。首次启动会打开「插件中心」，点击想玩的游戏旁的「安装」。下载主程序和安装插件均可直接访问，无需登录 GitHub。
3. 安装完成后，行迹会查找当前 Steam 用户和本机的最新存档。需要指定进度时，打开「切换存档」选择槽位或文件。
4. 在游戏中保存后，行迹每两秒检查一次变化。使用「悬浮窗」可以把下一步留在游戏旁边。

适用于 Windows 10 1903 及更新版本的 64 位系统，依赖 Microsoft Edge WebView2 运行时。Windows 11 通常已预装，缺少时可从微软下载安装。[获取 WebView2](https://developer.microsoft.com/microsoft-edge/webview2/#download)

## 游戏插件

| 游戏 | 当前支持 |
| --- | --- |
| 逸剑风云决 | 推荐路线、全收集、完美结局、主线优先，任务阶段与 DLC 时机、人物位置、宝箱和奇珍 |
| 神界：原罪 2 | 终极版剧情存档、所在区域、队伍信息和部分任务建议 |

首次安装和检查更新需要联网。已经安装的插件可以离线读档。点击顶部「插件中心」可检查更新、安装其他游戏或卸载插件。插件包含在本机运行的代码，行迹会验证目录签名和下载文件的 SHA-256。[插件仓库](https://github.com/shouerlind/xingji-plugins)

## 存档与 AI

行迹在本机读取游戏存档。发布版的插件与设置保存在 `%LOCALAPPDATA%\Xingji\Release`，升级主程序后可继续使用。源码开发版使用 `%LOCALAPPDATA%\Xingji`。

本地路线可以直接使用。需要 AI 解读时，在「AI 设置」填写自己的 DeepSeek API Key。密钥由当前 Windows 账户加密保存。提问或启用自动解读时，行迹会将问题、进度摘要和相关攻略发送给 DeepSeek，费用由该账户承担。

## 从源码运行

在 Windows x64 上使用 Python 3.12，进入项目目录后执行以下命令。

```powershell
python -m pip install -r requirements.txt
python app.py
```

构建解压版时，运行以下命令即可在项目根目录生成 `Xingji-Windows-x64.zip`。

```powershell
python -m pip install "pyinstaller>=6.22,<7"
python tools/build_windows.py
```
