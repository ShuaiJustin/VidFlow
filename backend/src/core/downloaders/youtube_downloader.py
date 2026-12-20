"""
YouTube 专用下载器
针对 YouTube 进行优化
"""
import asyncio
import logging
import os
import re
from typing import Dict, Any, Optional, Callable
from datetime import datetime
from pathlib import Path
import yt_dlp
from src.core.tool_manager import get_tool_manager
from src.core.cookie_storage import cookiefile_for_ytdlp
from .base_downloader import BaseDownloader, detect_platform
from .proxy_config import get_ydl_proxy_opts

logger = logging.getLogger(__name__)


class YoutubeDownloader(BaseDownloader):
    """YouTube 专用下载器"""

    # YouTube 格式选择器映射（多层回退策略）
    FORMAT_SELECTORS = {
        'best': (
            'bestvideo[vcodec^=avc][protocol!*=m3u8][protocol!*=dash]+bestaudio[acodec^=mp4a][protocol!*=m3u8][protocol!*=dash]/'
            'bestvideo[protocol!*=m3u8][protocol!*=dash]+bestaudio[protocol!*=m3u8][protocol!*=dash]/'
            'bestvideo+bestaudio/best'
        ),
        '2160p': (
            'bestvideo[height<=2160][vcodec^=avc][protocol!*=m3u8][protocol!*=dash]+bestaudio[acodec^=mp4a][protocol!*=m3u8][protocol!*=dash]/'
            'bestvideo[height<=2160][protocol!*=m3u8][protocol!*=dash]+bestaudio[protocol!*=m3u8][protocol!*=dash]/'
            'bestvideo[height<=2160]+bestaudio/best[height<=2160]/best'
        ),
        '1440p': (
            'bestvideo[height<=1440][vcodec^=avc][protocol!*=m3u8][protocol!*=dash]+bestaudio[acodec^=mp4a][protocol!*=m3u8][protocol!*=dash]/'
            'bestvideo[height<=1440][protocol!*=m3u8][protocol!*=dash]+bestaudio[protocol!*=m3u8][protocol!*=dash]/'
            'bestvideo[height<=1440]+bestaudio/best[height<=1440]/best'
        ),
        '1080p': (
            'bestvideo[height<=1080][vcodec^=avc][protocol!*=m3u8][protocol!*=dash]+bestaudio[acodec^=mp4a][protocol!*=m3u8][protocol!*=dash]/'
            'bestvideo[height<=1080][protocol!*=m3u8][protocol!*=dash]+bestaudio[protocol!*=m3u8][protocol!*=dash]/'
            'bestvideo[height<=1080]+bestaudio/best[height<=1080]/best'
        ),
        '720p': (
            'bestvideo[height<=720][vcodec^=avc][protocol!*=m3u8][protocol!*=dash]+bestaudio[acodec^=mp4a][protocol!*=m3u8][protocol!*=dash]/'
            'bestvideo[height<=720][protocol!*=m3u8][protocol!*=dash]+bestaudio[protocol!*=m3u8][protocol!*=dash]/'
            'bestvideo[height<=720]+bestaudio/best[height<=720]/best'
        ),
        '480p': (
            'bestvideo[height<=480][vcodec^=avc][protocol!*=m3u8][protocol!*=dash]+bestaudio[acodec^=mp4a][protocol!*=m3u8][protocol!*=dash]/'
            'bestvideo[height<=480][protocol!*=m3u8][protocol!*=dash]+bestaudio[protocol!*=m3u8][protocol!*=dash]/'
            'bestvideo[height<=480]+bestaudio/best[height<=480]/best'
        ),
        '360p': (
            'bestvideo[height<=360][vcodec^=avc][protocol!*=m3u8][protocol!*=dash]+bestaudio[acodec^=mp4a][protocol!*=m3u8][protocol!*=dash]/'
            'bestvideo[height<=360][protocol!*=m3u8][protocol!*=dash]+bestaudio[protocol!*=m3u8][protocol!*=dash]/'
            'bestvideo[height<=360]+bestaudio/best[height<=360]/best'
        ),
        'audio': 'bestaudio[acodec^=mp4a][protocol!*=m3u8][protocol!*=dash]/bestaudio[protocol!*=m3u8][protocol!*=dash]/bestaudio/best',
    }

    def __init__(self, output_dir: str = None):
        super().__init__(output_dir)
        self.platform_name = "youtube"

    def _get_format_selector(self, quality: str, format_id: Optional[str] = None) -> str:
        """获取格式选择器字符串（YouTube 专用）"""
        if format_id:
            fid = str(format_id).strip().lower()
            if fid not in ('mp4', 'mkv', 'webm', 'mp3', 'm4a'):
                return format_id

        q = (quality or 'best').strip().lower()
        if re.fullmatch(r'\d{3,4}', q):
            q = f"{q}p"

        return self.FORMAT_SELECTORS.get(q, self.FORMAT_SELECTORS['best'])

    @staticmethod
    def supports_url(url: str) -> bool:
        """检查是否支持该URL"""
        return detect_platform(url) == 'youtube'

    def _get_youtube_cookie_path(self) -> Optional[Path]:
        """
        获取 YouTube Cookie 文件路径

        Returns:
            Cookie 文件路径，如果不存在则返回 None
        """
        # 使用统一的 Cookie 目录获取函数（支持打包环境）
        from .cookie_manager import get_cookie_base_dir
        cookie_dir = get_cookie_base_dir()
        cookie_file = cookie_dir / "youtube_cookies.txt"

        if cookie_file.exists():
            logger.debug(f"Found YouTube cookie file: {cookie_file}")
            return cookie_file

        return None

    async def get_video_info(self, url: str) -> Dict[str, Any]:
        """获取YouTube视频信息"""
        try:
            # 检查缓存
            cached_info = self._get_cached_info(url)
            if cached_info:
                logger.debug(f"Using cached info for: {url}")
                return cached_info

            # 获取代理配置
            proxy_opts = get_ydl_proxy_opts()
            if proxy_opts.get('proxy'):
                logger.info(f"[YouTube] Using proxy: {proxy_opts['proxy']}")
            else:
                logger.info("[YouTube] No proxy configured")

            ydl_opts = {
                'quiet': True,
                'no_warnings': True,
                'extract_flat': False,
                'http_headers': {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
                    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
                    'Accept-Language': 'en-US,en;q=0.9',
                    'Accept-Encoding': 'gzip, deflate',
                    'Sec-Fetch-Dest': 'document',
                    'Sec-Fetch-Mode': 'navigate',
                    'Sec-Fetch-Site': 'none',
                },
                'socket_timeout': 30,
                # 代理配置
                **proxy_opts,
            }

            # 添加 Cookie 支持（仅在用户已配置时使用）
            cookie_path = self._get_youtube_cookie_path()

            # 如果没有配置 Cookie 文件，尝试从浏览器直接读取
            use_browser_cookies = False
            if not cookie_path:
                # 检查是否可以从浏览器读取 Cookie
                import sys
                if sys.platform == 'darwin':
                    # macOS: 优先尝试 Safari（不需要关闭浏览器）
                    use_browser_cookies = 'safari'
                    logger.info("[YouTube] No cookie file, will try Safari cookies")

            loop = asyncio.get_event_loop()

            with cookiefile_for_ytdlp(cookie_path) as ytdlp_cookie_path:
                if ytdlp_cookie_path:
                    ydl_opts['cookiefile'] = str(ytdlp_cookie_path)
                    logger.info(f"Using YouTube cookies from: {cookie_path}")
                elif use_browser_cookies:
                    # 使用浏览器 Cookie（yt-dlp 内置功能）
                    ydl_opts['cookiesfrombrowser'] = (use_browser_cookies,)
                    logger.info(f"[YouTube] Using cookies from browser: {use_browser_cookies}")

                # 2025年更新：YouTube 强制要求 PO Token，优先使用不需要 PO Token 的客户端
                # 参考: https://github.com/yt-dlp/yt-dlp/wiki/PO-Token-Guide
                player_client_attempts = [
                    ['tv_embedded'],           # 不需要 PO Token，但只支持可嵌入视频
                    ['mweb'],                  # 移动端，需要 Cookie + PO Token
                    ['web_safari'],            # 提供 HLS 格式，GVS 暂不需要 PO Token
                    ['android_vr'],            # 不需要 PO Token，但 YouTube Kids 视频不可用
                    ['tv'],                    # 不需要 PO Token，但可能有 DRM
                    ['android_sdkless', 'web_safari'],
                    ['android_sdkless'],
                    ['ios'],
                    None,                      # 默认客户端
                ]

                info = None
                last_error: Optional[Exception] = None
                for player_clients in player_client_attempts:
                    attempt_opts = ydl_opts.copy()
                    attempt_opts['http_headers'] = ydl_opts.get('http_headers', {}).copy()
                    if player_clients:
                        attempt_opts['extractor_args'] = {
                            'youtube': {
                                'player_client': player_clients,
                            }
                        }

                    def _extract_info():
                        with yt_dlp.YoutubeDL(attempt_opts) as ydl:
                            return ydl.extract_info(url, download=False)

                    try:
                        info = await loop.run_in_executor(None, _extract_info)
                        break
                    except Exception as e:
                        last_error = e
                        err_lower = str(e).lower()
                        # 可重试的错误关键词（这些错误可能通过切换 player_client 解决）
                        retryable_keywords = [
                            'failed to extract any player response',
                            'please sign in',
                            'sign in',
                            "confirm you're not a bot",
                            'confirm your age',
                            'http error 403',
                            'forbidden',
                        ]
                        if any(keyword in err_lower for keyword in retryable_keywords):
                            logger.warning(f"YouTube info extraction failed (player_client={player_clients}), retrying with different client...")
                            continue
                        raise

            if info is None and last_error is not None:
                raise last_error

            # 提取YouTube特有信息
            video_info = {
                'title': info.get('title', 'Unknown'),
                'duration': info.get('duration', 0),
                'thumbnail': info.get('thumbnail', ''),
                'description': info.get('description', ''),
                'uploader': info.get('uploader', 'Unknown'),
                'uploader_id': info.get('uploader_id', ''),
                'channel': info.get('channel', ''),
                'channel_id': info.get('channel_id', ''),
                'upload_date': info.get('upload_date', ''),
                'view_count': info.get('view_count', 0),
                'like_count': info.get('like_count', 0),
                'comment_count': info.get('comment_count', 0),
                'platform': 'youtube',
                'formats': self._extract_formats(info),
                'url': url,
                'categories': info.get('categories', []),
                'tags': info.get('tags', []),
            }

            # 缓存结果
            self._cache_info(url, video_info)

            logger.info(f"Successfully extracted YouTube info: {video_info['title']}")
            return video_info

        except Exception as e:
            error_msg = str(e)
            logger.error(f"Error extracting YouTube video info: {error_msg}")

            # 检测是否真正需要 Cookie（登录验证）
            needs_cookie_keywords = [
                'sign in',
                'login required',
                'members-only',
                'private video',
                'this video is private',
                'confirm you\'re not a bot',
                'confirm your age'
            ]

            if any(keyword in error_msg.lower() for keyword in needs_cookie_keywords):
                # 真正需要 Cookie/PO Token 的情况
                import sys
                if sys.platform == 'darwin':
                    # macOS 特殊提示
                    friendly_error = (
                        "YouTube 检测到机器人行为，需要验证身份。\n\n"
                        "💡 这是 YouTube 2025 年新增的 PO Token 验证机制导致的。\n\n"
                        "✅ 解决方法（按推荐顺序）：\n"
                        "1. 🔥 使用手机热点连接网络后重试（最有效）\n"
                        "2. 更换代理/VPN 节点（换一个不同地区的节点）\n"
                        "3. 在 Safari 浏览器中登录 YouTube（应用会自动读取 Cookie）\n"
                        "4. 在「系统设置 → Cookie 管理」中手动配置 YouTube Cookie\n"
                        "5. 等待几分钟后重试（IP 可能被临时限制）\n\n"
                        "📖 技术说明：您当前的网络 IP 被 YouTube 标记为可疑流量。"
                    )
                else:
                    friendly_error = (
                        "YouTube 检测到机器人行为，需要验证身份。\n\n"
                        "💡 这是 YouTube 2025 年新增的 PO Token 验证机制导致的。\n\n"
                        "✅ 解决方法（按推荐顺序）：\n"
                        "1. 尝试更换代理/VPN 节点后重试\n"
                        "2. 在「系统设置 → Cookie 管理」中配置 YouTube Cookie\n"
                        "   - 使用浏览器扩展（如 Cookie Editor）导出 Cookie\n"
                        "   - 确保已登录 YouTube 账号\n"
                        "3. 如果使用代理，尝试暂时关闭代理直连\n"
                        "4. 等待几分钟后重试（IP 可能被临时限制）\n\n"
                        "📖 技术说明：YouTube 正在逐步强制要求 PO Token (Proof of Origin)，\n"
                        "   某些 IP/代理可能被标记为可疑流量。"
                    )
            elif 'failed to extract any player response' in error_msg.lower():
                friendly_error = (
                    "YouTube 解析失败：无法提取播放器响应。\n\n"
                    "💡 可能原因：\n"
                    "1. YouTube 近期更新了页面/接口\n"
                    "2. 网络/代理不稳定导致播放器接口请求异常\n"
                    "3. 需要配置 Cookie（部分地区/账号/视频会触发验证）\n\n"
                    "✅ 建议操作：\n"
                    "1. 确认代理可用后重试\n"
                    "2. 在「系统设置 → Cookie 管理」中配置 YouTube Cookie\n"
                    "3. 如仍失败，请在终端执行 `yt-dlp -U` 或更新后端依赖的 yt-dlp 版本\n\n"
                    f"详细错误: {error_msg}"
                )
            else:
                # 其他错误，直接返回原始错误信息
                friendly_error = error_msg

            raise Exception(f"获取视频信息失败: {friendly_error}")

    async def download_video(
        self,
        url: str,
        quality: str = "best",
        output_path: Optional[str] = None,
        format_id: Optional[str] = None,
        progress_callback: Optional[Callable] = None,
        task_id: Optional[str] = None
    ) -> Dict[str, Any]:
        """下载YouTube视频"""
        try:
            output_path = output_path or str(self.output_dir)
            output_format = (format_id or '').strip().lower()
            format_quality = 'audio' if output_format in ('mp3', 'm4a') else quality

            # YouTube 优化的下载选项
            ydl_opts = {
                'format': self._get_format_selector(format_quality, format_id),
                'outtmpl': f'{output_path}/%(title)s_{quality}.%(ext)s',
                'quiet': False,
                'no_warnings': False,
                'progress_hooks': [],
                'merge_output_format': 'mp4',
                'http_headers': {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
                    'Accept': '*/*',
                    'Accept-Language': 'en-US,en;q=0.9',
                    'Accept-Encoding': 'gzip, deflate',
                    'Origin': 'https://www.youtube.com',
                    'Referer': 'https://www.youtube.com/',
                },
                'socket_timeout': 60,
                'retries': 10,
                'fragment_retries': 10,
                'skip_unavailable_fragments': False,
                'extractor_retries': 3,
                'file_access_retries': 3,
                # 🔥 避免 HLS/DASH 格式（YouTube SABR 限制导致片段 403）
                'format_sort': [
                    'proto:https',      # 优先 HTTPS 直接下载
                    'proto:http',       # 其次 HTTP
                    'vcodec:h264',      # 优先 H.264 编码（兼容性好）
                    'acodec:aac',       # 优先 AAC 音频
                    'res',              # 按分辨率排序
                    'fps',              # 按帧率排序
                ],
                'prefer_free_formats': False,
                # 🔥 禁用分片下载，使用单线程（避免触发限流）
                'concurrent_fragment_downloads': 1,
                'http_chunk_size': 10485760,  # 10MB 分块
                # 🔥 禁用断点续传（YouTube URL 会过期，续传会 403）
                'continuedl': False,
                'nopart': False,  # 使用 .part 临时文件
                'noprogress': False,
                # 代理配置
                **get_ydl_proxy_opts(),
            }

            po_token = os.environ.get('YTDLP_YOUTUBE_PO_TOKEN')
            if po_token:
                ydl_opts['extractor_args']['youtube']['po_token'] = po_token

            tool_mgr = get_tool_manager()
            ffmpeg_path = tool_mgr.get_ffmpeg_path()
            if ffmpeg_path:
                ydl_opts['ffmpeg_location'] = str(Path(ffmpeg_path).parent)

            self._configure_output(ydl_opts, output_format)

            # 添加 Cookie 支持（仅在用户已配置时使用）
            cookie_path = self._get_youtube_cookie_path()

            # 如果没有配置 Cookie 文件，尝试从浏览器直接读取
            use_browser_cookies = False
            if not cookie_path:
                import sys
                if sys.platform == 'darwin':
                    use_browser_cookies = 'safari'
                    logger.info("[YouTube] No cookie file, will try Safari cookies for download")

            # 取消检查标志（用于在 progress_hook 中检查）
            cancel_checker = None
            if task_id:
                try:
                    from src.core.download_queue import get_download_queue
                    cancel_checker = get_download_queue().stop_checker(task_id)
                except Exception:
                    pass

            # 添加进度钩子
            if progress_callback:
                # 获取当前事件循环供 progress_hook 使用
                loop = asyncio.get_event_loop()

                # 用于跟踪多分片下载的累积进度
                progress_state = {
                    'total_downloaded': 0,  # 累积已下载字节
                    'estimated_total': 0,   # 估算总大小
                    'last_progress': 0,     # 上次进度（用于防止回退）
                    'fragment_index': 0,    # 当前分片索引
                    'fragment_count': 0,    # 总分片数
                }

                def progress_hook(d):
                    # 检查任务是否被取消
                    if cancel_checker and cancel_checker():
                        logger.info(f"Task {task_id} cancelled, raising exception to stop download")
                        raise Exception(f"Download cancelled by user")

                    if d['status'] == 'downloading':
                        try:
                            downloaded = d.get('downloaded_bytes', 0)
                            total = d.get('total_bytes') or d.get('total_bytes_estimate', 0)
                            speed = d.get('speed', 0)
                            eta = d.get('eta', 0)

                            # 获取分片信息（用于 HLS/DASH 流）
                            fragment_index = d.get('fragment_index', 0)
                            fragment_count = d.get('fragment_count', 0)

                            # 计算进度
                            if fragment_count > 0:
                                # 多分片下载：基于分片索引计算进度
                                fragment_progress = (downloaded / total) if total > 0 else 0
                                progress = ((fragment_index + fragment_progress) / fragment_count) * 100

                                # 更新状态
                                progress_state['fragment_index'] = fragment_index
                                progress_state['fragment_count'] = fragment_count

                                # 估算总大小
                                if fragment_index > 0:
                                    avg_fragment_size = (progress_state['total_downloaded'] + downloaded) / (fragment_index + fragment_progress)
                                    progress_state['estimated_total'] = int(avg_fragment_size * fragment_count)

                                if fragment_progress >= 0.99:
                                    progress_state['total_downloaded'] += total
                            elif total > 0:
                                progress = (downloaded / total) * 100
                                progress_state['estimated_total'] = total
                            else:
                                progress = progress_state['last_progress']

                            # 防止进度回退
                            progress = max(progress, progress_state['last_progress'])
                            progress_state['last_progress'] = progress

                            display_total = progress_state['estimated_total'] if progress_state['estimated_total'] > 0 else total
                            display_downloaded = int(display_total * progress / 100) if display_total > 0 else downloaded

                            # 使用 run_coroutine_threadsafe 从非事件循环线程调度协程
                            asyncio.run_coroutine_threadsafe(
                                progress_callback({
                                    'task_id': task_id,
                                    'status': 'downloading',
                                    'progress': round(progress, 1),
                                    'downloaded': display_downloaded,
                                    'total': display_total,
                                    'speed': speed,
                                    'eta': eta
                                }),
                                loop
                            )
                        except Exception as e:
                            if "cancelled" in str(e).lower():
                                raise  # 重新抛出取消异常
                            logger.error(f"Progress callback error: {e}")

                    elif d['status'] == 'finished':
                        asyncio.run_coroutine_threadsafe(
                            progress_callback({
                                'task_id': task_id,
                                'status': 'finished',
                                'filename': d.get('filename', '')
                            }),
                            loop
                        )

                ydl_opts['progress_hooks'].append(progress_hook)

            # 执行下载
            loop = asyncio.get_event_loop()

            # 优先使用的客户端列表（按稳定性排序）
            player_client_attempts = [
                ['android_sdkless'],        # 最稳定，支持大部分格式
                ['web_safari'],             # 备选，HLS 格式较多但有回退
                ['ios'],                    # iOS 客户端
                None,                       # 默认客户端（最后回退）
            ]

            result = None
            last_error: Optional[Exception] = None

            with cookiefile_for_ytdlp(cookie_path) as ytdlp_cookie_path:
                if ytdlp_cookie_path:
                    ydl_opts['cookiefile'] = str(ytdlp_cookie_path)
                    logger.info(f"Using YouTube cookies for download from: {cookie_path}")
                elif use_browser_cookies:
                    ydl_opts['cookiesfrombrowser'] = (use_browser_cookies,)
                    logger.info(f"[YouTube] Using cookies from browser for download: {use_browser_cookies}")

                # 尝试不同的客户端
                for player_clients in player_client_attempts:
                    attempt_opts = ydl_opts.copy()
                    attempt_opts['http_headers'] = ydl_opts.get('http_headers', {}).copy()

                    youtube_args = {}
                    if player_clients:
                        youtube_args['player_client'] = player_clients
                    if po_token:
                        youtube_args['po_token'] = po_token

                    if youtube_args:
                        attempt_opts['extractor_args'] = {'youtube': youtube_args}

                    def _download_with_opts():
                        with yt_dlp.YoutubeDL(attempt_opts) as ydl:
                            info = ydl.extract_info(url, download=True)
                            return {
                                'title': info.get('title', 'Unknown'),
                                **self._downloaded_file(ydl, info),
                                'duration': info.get('duration', 0),
                            }

                    try:
                        result = await loop.run_in_executor(None, _download_with_opts)
                        logger.info(f"[YouTube] Download succeeded with client: {player_clients}")
                        break
                    except Exception as e:
                        last_error = e
                        err_lower = str(e).lower()

                        # 可重试的错误（切换客户端可能解决）
                        retryable_keywords = [
                            'please sign in',
                            'sign in',
                            'login required',
                            'members-only',
                            'private video',
                            "confirm you're not a bot",
                            'confirm your age',
                            'failed to extract any player response',
                        ]

                        if any(keyword in err_lower for keyword in retryable_keywords):
                            logger.warning(f"[YouTube] Download failed with client {player_clients}, trying next...")
                            continue

                        # 不可重试的错误，直接抛出
                        raise

            if result is None and last_error is not None:
                raise last_error

            logger.info(f"Successfully downloaded YouTube video: {result['title']}")

            return {
                'status': 'success',
                'title': result['title'],
                'filename': result['filename'],
                'duration': result['duration'],
                'filesize': result['filesize'],
                'platform': 'youtube',
                'download_time': datetime.now().isoformat()
            }

        except Exception as e:
            error_msg = str(e)
            logger.error(f"Error downloading YouTube video: {error_msg}")

            needs_cookie_keywords = [
                'please sign in',
                'sign in',
                'login required',
                'members-only',
                'private video',
                'this video is private',
                "confirm you're not a bot",
                'confirm your age'
            ]

            # 检测 Chrome Cookie 数据库访问错误
            if 'could not copy chrome cookie' in error_msg.lower() or 'cookie database' in error_msg.lower():
                friendly_error = (
                    "无法访问 Chrome Cookie 数据库。\n\n"
                    "💡 解决方法：\n"
                    "1. 关闭所有 Chrome 浏览器窗口后重试\n"
                    "2. 或在「系统设置 → Cookie 管理」中手动配置 YouTube Cookie\n"
                    "3. 使用浏览器扩展（如 Cookie Editor）导出 Cookie 文件\n\n"
                    f"详细错误: {error_msg}"
                )
            # 检测片段 403 错误（URL 过期或限流）
            elif 'http error 403' in error_msg.lower() and 'fragment' in error_msg.lower():
                friendly_error = (
                    "YouTube 视频片段下载失败（HTTP 403）。\n\n"
                    "💡 这通常是 YouTube 的反爬虫限制导致的。\n\n"
                    "✅ 建议操作（按优先级）：\n"
                    "1. 等待 2-5 分钟后重试（让 IP 限流解除）\n"
                    "2. 更换代理节点或切换网络环境\n"
                    "3. 降低视频质量（选择 480p 或 360p）\n"
                    "4. 配置 YouTube Cookie（在系统设置中）\n\n"
                    "📖 说明：YouTube 对频繁下载有速率限制，这是正常的保护机制。"
                )
            # 检测 HTTP 403 但不是片段错误（可能是视频本身限制）
            elif 'http error 403' in error_msg.lower():
                friendly_error = (
                    "YouTube 访问被拒绝（HTTP 403）。\n\n"
                    "💡 可能原因：\n"
                    "1. 视频有地区限制\n"
                    "2. 需要登录才能观看\n"
                    "3. IP 被 YouTube 临时封禁\n\n"
                    "✅ 建议操作：\n"
                    "1. 配置 YouTube Cookie（在系统设置中）\n"
                    "2. 更换代理到视频允许的地区\n"
                    "3. 等待一段时间后重试\n\n"
                    f"详细错误: {error_msg}"
                )
            elif any(keyword in error_msg.lower() for keyword in needs_cookie_keywords):
                friendly_error = (
                    "该 YouTube 视频需要登录/验证才能下载。\n\n"
                    "💡 解决方法：\n"
                    "1. 在「系统设置 → Cookie 管理」中配置 YouTube Cookie\n"
                    "2. 重新获取 Cookie 后重试\n\n"
                    f"详细错误: {error_msg}"
                )
            else:
                friendly_error = error_msg

            if progress_callback and task_id:
                await progress_callback({
                    'task_id': task_id,
                    'status': 'error',
                    'error': friendly_error
                })
            raise Exception(f"下载失败: {friendly_error}")
