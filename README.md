# VidFlow Desktop

[![最新正式版](https://img.shields.io/github/v/release/ShuaiJustin/VidFlow?label=Release)](https://github.com/ShuaiJustin/VidFlow/releases/latest)
[![CI](https://github.com/ShuaiJustin/VidFlow/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/ShuaiJustin/VidFlow/actions/workflows/ci.yml)
[![MIT License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

VidFlow 是一款视频下载与字幕处理桌面应用。你可以在下载中心管理多个平台的任务，也可以为本地视频生成、翻译和烧录字幕。

## 下载安装

[获取最新正式版](https://github.com/ShuaiJustin/VidFlow/releases/latest) · [查看所有版本](https://github.com/ShuaiJustin/VidFlow/releases)

### v1.0.8 安装包

| 系统 | 下载 | 安装方式 |
| --- | --- | --- |
| Windows x64 | [下载 EXE](https://github.com/ShuaiJustin/VidFlow/releases/download/v1.0.8/VidFlow-Setup-1.0.8-x64.exe) | 运行安装程序，按提示完成安装 |
| macOS · Apple Silicon | [下载 ARM64 DMG](https://github.com/ShuaiJustin/VidFlow/releases/download/v1.0.8/VidFlow-1.0.8-macOS-arm64.dmg) | 打开 DMG，将 VidFlow 拖入“应用程序” |
| macOS · Intel | [下载 x64 DMG](https://github.com/ShuaiJustin/VidFlow/releases/download/v1.0.8/VidFlow-1.0.8-macOS-x64.dmg) | 打开 DMG，将 VidFlow 拖入“应用程序” |

在 Mac 的苹果菜单中打开“关于本机”。看到 Apple M 系列芯片时选 ARM64，看到 Intel 处理器时选 x64。当前 Mac 版本尚未经过 Apple 公证，首次打开时系统可能显示安全提示。

### 已安装旧版？

1. 打开 **系统设置 → 高级设置 → 检查新版本**。如果旧版没有此入口，可直接下载上方安装包。
2. 查看更新说明和安装包大小，点击 **下载更新**。客户端会验证更新描述文件的 Ed25519 签名和安装包的 SHA-512 摘要。
3. 保存手头的工作。Windows 上点击 **立即重启**，应用会退出，安装完成后自动启动。Mac 上点击 **打开安装包**，手动替换“应用程序”中的旧版。

开启 **自动更新** 并点击 **保存设置** 后，下次启动约 5 秒时会检查一次，此后每 4 小时检查一次。发现新版时，应用会先提示你确认下载。

## v1.0.8 更新内容

- 修复启动时可能遗漏更新提示、重新检查后安装按钮消失的问题。
- 改进系统设置保存、恢复默认值和工具安装进度显示。
- 改进受控浏览器登录、Cookie 获取和平台匹配。
- 修复多平台下载、任务队列、进度同步和删除任务时的问题。

[查看本版发布说明](Docs/releases/v1.0.8.md)

## 第一次使用

### 下载视频

在 **下载中心 → 新建下载任务** 中粘贴视频链接，选择清晰度和格式后开始下载。可在 **系统设置 → 下载设置** 中调整保存目录、默认画质和并发任务数。

支持 YouTube、哔哩哔哩、抖音、小红书、TikTok 等平台。实际可用的画质和格式取决于视频源及账号权限。请仅下载你有权保存的内容。

### 登录需要账号的平台

打开 **系统设置 → Cookie 管理**，选择目标平台和浏览器。可以先尝试读取浏览器中的 Cookie，也可以直接选择 **受控浏览器登录**。在打开的浏览器中完成登录，回到 VidFlow 点击 **完成登录**。

Cookie 可能包含登录凭据。提交问题反馈时，请勿附上 Cookie 文件、登录二维码或包含账号信息的截图。

### 字幕和工具

- 在 **系统设置 → 工具管理** 中检查或安装 yt-dlp、FFmpeg 等工具。下载或合并失败时，先检查相应工具的状态。
- 使用 AI 生成字幕时，按提示安装 faster-whisper 和所需模型。字幕生成后可继续翻译或烧录到视频中。

## 从源码运行

普通用户可直接使用安装包。下面的命令供开发者在仓库根目录运行，建议使用与发布流程一致的 Node.js 22 和 Python 3.11。

### Windows

```bat
scripts\dev\setup.bat
scripts\dev\start.bat
```

### macOS

```bash
npm run setup:mac
npm run dev:mac
```

### 手动配置开发环境

```bash
npm ci
npm ci --prefix frontend
python -m venv backend/venv
```

Windows PowerShell 执行 `.\backend\venv\Scripts\Activate.ps1`，macOS 执行 `source backend/venv/bin/activate`。激活虚拟环境后运行以下命令。

```bash
python -m pip install -r backend/requirements.txt
npm run dev
```

前端使用 React、TypeScript 和 Vite，Electron 负责桌面窗口与系统集成，Python 后端使用 FastAPI 和 SQLite。开发时可从后端日志确认服务端口，访问 `http://127.0.0.1:<端口>/docs` 查看 API 文档。

## 测试与打包

| 命令 | 用途 |
| --- | --- |
| `npm run test:updater` | 测试桌面更新器和发布描述文件生成 |
| `npm --prefix frontend run test:run` | 运行前端测试 |
| `npm --prefix frontend run lint` | 检查前端代码 |
| `npm run build:frontend` | 构建前端 |
| `npm run build:backend` | 打包 Python 后端 |
| `npm run build:win` | 在 Windows 构建安装包 |
| `npm run build-script:mac` | 在 macOS 运行打包脚本 |

Windows 也可运行 `scripts\build\build-optimized.bat` 进行精简构建，或运行 `scripts\build\build-release.bat` 选择单独的构建步骤。精简构建日志位于 `build-logs/optimized/`，安装包输出到 `dist-output/`。

正式版以根目录 `package.json` 的版本号为准。推送匹配的版本标签后，GitHub Actions 会构建 Windows x64、macOS ARM64 和 macOS x64 安装包，生成签名更新描述文件，再发布到 GitHub Releases。

- [更新签名配置与发布流程](Docs/GITHUB_RELEASE_UPDATES.md)
- [开发与构建脚本说明](scripts/docs/README.md)
- [macOS 开发与构建说明](scripts/docs/README-macOS.md)

## 许可证

[MIT License](LICENSE) · VidFlow Team
