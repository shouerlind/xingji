# 行迹

行迹是一款 Windows 游戏攻略助手。主窗口提供可搜索的游戏百科，悬浮窗根据最近一次存档给出下一步建议和错过提醒。每款游戏的存档解析、路线和攻略资料都由独立插件提供。

**[下载 Windows x64 版](https://github.com/shouerlind/xingji/releases/latest/download/Xingji-Windows-x64.zip)** · [查看发行说明](https://github.com/shouerlind/xingji/releases/latest) · [浏览游戏插件](https://shouerlind.github.io/xingji-plugins/)

## 第一次使用

1. 下载 `Xingji-Windows-x64.zip`，选择「全部解压」，保留 `Xingji` 目录中的所有文件。
2. 双击 `行迹.exe`。首次启动会打开「插件中心」，点击想玩的游戏旁的「安装」。下载主程序和安装插件均可直接访问，无需登录 GitHub。
3. 安装完成后就能查百科。按 `/` 聚焦搜索框，查看任务、人物、地点或奖励。已有插件可在「插件中心」检查更新。
4. 点击「打开悬浮窗」或「自动读档」，行迹会查找本机最新存档，每两秒检查一次变化。打开「切换存档」可以指定槽位或文件。

适用于 Windows 10 1903 及更新版本的 64 位系统，依赖 Microsoft Edge WebView2 运行时。Windows 11 通常已预装，缺少时可从微软下载安装。[获取 WebView2](https://developer.microsoft.com/microsoft-edge/webview2/#download)

## 游戏插件

| 游戏 | 当前支持 |
| --- | --- |
| 逸剑风云决 | 推荐路线、全收集、完美结局、主线优先，任务阶段与 DLC 时机、人物位置、宝箱和奇珍 |
| 神界：原罪 2 | 区域与部分任务百科、终极版剧情存档、所在区域与队伍信息 |

首次安装和检查更新需要联网。已经安装的插件可以离线读档。点击顶部「插件中心」可检查更新、安装其他游戏或卸载插件。插件包含在本机运行的代码，行迹会验证目录签名和下载文件的 SHA-256。[插件仓库](https://github.com/shouerlind/xingji-plugins)

## 存档与 AI

行迹在本机读取游戏存档。发布版的插件与设置保存在 `%LOCALAPPDATA%\Xingji\Release`，升级主程序后可继续使用。源码开发版使用 `%LOCALAPPDATA%\Xingji`。

百科和路线可离线使用。在「AI 设置」中可直接填写 DeepSeek API Key，也可以接入其他 OpenAI 兼容服务。

1. 填写基础地址或完整接口链接。以 `/responses` 或 `/chat/completions` 结尾的链接会自动选择协议。填写基础地址时，请按服务商说明选择协议。
2. 填写该地址对应的 API Key。本机网关可用 HTTP，免鉴权的本机服务可以留空。远程接口请使用 HTTPS。
3. 点击「获取模型」并选择模型，或手动输入模型 ID。点击「测试并保存」，收到模型回复后即可在悬浮窗提问。

密钥由当前 Windows 账户加密保存。连接测试只发送「只回复 OK」。提问或启用自动解读时，行迹会向所选服务发送问题、进度摘要和相关攻略，追问会附上最近四轮对话。费用由所选服务按账户计收。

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
