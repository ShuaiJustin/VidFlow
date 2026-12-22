<p align="center">
  <img src="resources/icons/icon-128.png" width="96" height="96" alt="VidFlow">
</p>

<h1 align="center">VidFlow Desktop</h1>

<p align="center">适用于 Windows 和 macOS 的视频下载与字幕处理工具</p>

<p align="center">
  <a href="https://github.com/ShuaiJustin/VidFlow/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/ShuaiJustin/VidFlow?label=release"></a>
  <a href="https://github.com/ShuaiJustin/VidFlow/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/ShuaiJustin/VidFlow/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
</p>

<p align="center">
  <a href="https://github.com/ShuaiJustin/VidFlow/releases/latest"><strong>下载最新版</strong></a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="https://github.com/ShuaiJustin/VidFlow/releases">更新日志</a> ·
  <a href="https://github.com/ShuaiJustin/VidFlow/issues">问题反馈</a>
</p>

## 功能

- **多平台下载**　支持 YouTube、哔哩哔哩、抖音、小红书、TikTok 等平台，可选择画质和文件格式。
- **任务管理**　设置并发数和保存目录，查看下载队列、实时进度和历史记录。
- **字幕处理**　使用 faster-whisper 为本地视频生成字幕，支持字幕翻译和视频烧录。
- **平台登录**　按平台管理 Cookie，可读取浏览器中的登录状态，也可在受控浏览器中登录。
- **工具管理**　在应用内安装和维护 yt-dlp、FFmpeg 及 AI 字幕所需组件。

## 下载与安装

[GitHub Releases](https://github.com/ShuaiJustin/VidFlow/releases/latest) 提供最新正式版。下表为 [v1.0.10](https://github.com/ShuaiJustin/VidFlow/releases/tag/v1.0.10) 的安装包直链。

| 操作系统 | 处理器 | 安装包 |
| --- | --- | --- |
| Windows | Intel / AMD x64 | [下载 EXE](https://github.com/ShuaiJustin/VidFlow/releases/download/v1.0.10/VidFlow-Setup-1.0.10-x64.exe) |
| macOS | Apple Silicon（M 系列） | [下载 ARM64 DMG](https://github.com/ShuaiJustin/VidFlow/releases/download/v1.0.10/VidFlow-1.0.10-macOS-arm64.dmg) |
| macOS | Intel | [下载 x64 DMG](https://github.com/ShuaiJustin/VidFlow/releases/download/v1.0.10/VidFlow-1.0.10-macOS-x64.dmg) |

**Windows** 用户运行安装程序并按提示完成安装。**macOS** 用户打开 DMG，将 VidFlow 拖入“应用程序”。如不确定 Mac 的处理器型号，可在苹果菜单中查看“关于本机”。

> [!NOTE]
> macOS 版尚未经过 Apple 公证，首次打开时系统可能显示安全提示。

已安装的用户可在 **系统设置 → 高级设置 → 检查新版本** 中获取更新。客户端会验证更新描述文件的签名和安装包的完整性。Windows 支持退出后自动安装，macOS 需手动替换应用。

## 快速开始

1. 打开 **系统设置 → 下载设置**，选择保存目录、默认画质和格式，点击 **保存设置**。
2. 在 **下载中心** 的 **新建下载任务** 区域粘贴视频链接，确认下载选项后开始下载。
3. 在任务列表查看进度。若提示缺少下载或合并工具，前往 **系统设置 → 工具管理** 安装相应组件。

<details>
<summary>视频需要登录才能访问？</summary>

打开 **系统设置 → Cookie 管理**，选择目标平台和浏览器，尝试读取已有登录状态。也可以选择 **受控浏览器登录**，在弹出的浏览器中登录后，回到 VidFlow 点击 **完成登录**。

请仅下载你有权保存的内容。可用画质和格式取决于视频源及账号权限。

</details>

## 本地开发

项目使用 Electron、React 和 TypeScript 构建桌面界面，后端使用 Python、FastAPI 和 SQLite。建议使用 Node.js 22 和 Python 3.11。

```sh
git clone https://github.com/ShuaiJustin/VidFlow.git
cd VidFlow
```

**Windows（PowerShell）**

```powershell
.\scripts\dev\setup.bat
.\scripts\dev\start.bat
```

**macOS**

```sh
npm run setup:mac
npm run dev:mac
```

<details>
<summary>手动配置、测试与构建</summary>

在仓库根目录安装依赖并创建虚拟环境。

```sh
npm ci
npm ci --prefix frontend
python -m venv backend/venv
```

在 PowerShell 中执行 `.\backend\venv\Scripts\Activate.ps1`，在 macOS 中执行 `source backend/venv/bin/activate`。激活后运行以下命令。

```sh
python -m pip install -r backend/requirements.txt
npm run dev
```

| 任务 | 命令 |
| --- | --- |
| 前端代码检查 | `npm --prefix frontend run lint` |
| 前端测试 | `npm --prefix frontend run test:run` |
| 更新器与发布元数据测试 | `npm run test:updater` |
| 构建 Windows 安装包 | `npm run build:win` |
| 构建 macOS 安装包 | `npm run build-script:mac` |

</details>

[开发脚本](scripts/docs/README.md) · [macOS 构建](scripts/docs/README-macOS.md) · [更新签名与发布流程](Docs/GITHUB_RELEASE_UPDATES.md)

## 问题反馈与贡献

提交前请先搜索 [已有 Issues](https://github.com/ShuaiJustin/VidFlow/issues)。报告问题时，请提供系统版本、VidFlow 版本、复现步骤、预期结果和实际结果。请先移除日志或截图中的 Cookie、登录二维码和账号信息。

欢迎提交 Pull Request。请说明改动目的、影响范围和验证方式，修复缺陷时请附上回归测试。

## 许可证

本项目采用 [MIT 许可证](LICENSE)。
