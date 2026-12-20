"""
基础下载器抽象类
定义所有下载器的通用接口
"""
from abc import ABC, abstractmethod
from typing import Dict, Any, Optional, Callable
from pathlib import Path
import logging
import re
import os
from urllib.parse import urlsplit

logger = logging.getLogger(__name__)

PLATFORM_HOSTS = {
    'youtube.com': 'youtube',
    'youtu.be': 'youtube',
    'bilibili.com': 'bilibili',
    'b23.tv': 'bilibili',
    'douyin.com': 'douyin',
    'tiktok.com': 'tiktok',
    'xiaohongshu.com': 'xiaohongshu',
    'xhslink.com': 'xiaohongshu',
    'xinpianchang.com': 'xinpianchang',
    'weixin.qq.com': 'weixin',
    'finder.video.qq.com': 'weixin',
    'finder.video.wechat.com': 'weixin',
    'v.qq.com': 'tencent',
    'youku.com': 'youku',
    'iqiyi.com': 'iqiyi',
    'vimeo.com': 'vimeo',
    'twitter.com': 'twitter',
    'x.com': 'twitter',
    'instagram.com': 'instagram',
    'facebook.com': 'facebook',
}


def detect_platform(url: str) -> str:
    """只按真实主机名判定平台，忽略分享链接中嵌套的其他站点地址。"""
    try:
        parsed = urlsplit(url)
        host = (parsed.hostname or '').rstrip('.')
    except ValueError:
        return 'generic'
    if parsed.scheme not in ('http', 'https'):
        return 'generic'
    if (host == 'qq.com' or host.endswith('.qq.com')) and parsed.path.lower().split('/')[:2] == ['', 'channels']:
        return 'weixin'
    while host:
        if host in PLATFORM_HOSTS:
            return PLATFORM_HOSTS[host]
        host = host.partition('.')[2]
    return 'generic'


def _validate_safe_path(base_dir: Path, target_path: Path) -> Path:
    base_abs = base_dir.resolve()
    target_abs = target_path.resolve()

    try:
        target_abs.relative_to(base_abs)
    except ValueError as e:
        raise ValueError(
            f"Path validation failed: '{target_path}' is outside base directory '{base_dir}'"
        ) from e

    return target_abs


def _sanitize_filename(filename: str, max_length: int = 200) -> str:
    name = str(filename or "")
    name = name.replace('/', '_').replace('\\', '_')
    name = name.replace('..', '_')
    name = re.sub(r'[<>:"|?*]', '', name)
    name = re.sub(r'[\x00-\x1f\x7f]', '', name)
    name = name.strip()

    if len(name) > max_length:
        stem, ext = os.path.splitext(name)
        name = stem[:max(1, max_length - len(ext))] + ext

    if not name:
        name = 'video'

    return name


class BaseDownloader(ABC):
    """下载器基类，定义统一接口"""

    def __init__(self, output_dir: str = None, enable_cache: bool = True):
        # 如果没有指定输出目录，使用系统默认下载路径
        if output_dir is None:
            from src.core.config_manager import get_default_download_path
            output_dir = get_default_download_path()
        self.output_dir = Path(output_dir)
        self.output_dir.mkdir(parents=True, exist_ok=True)
        self.platform_name = "generic"
        self.enable_cache = enable_cache
        self._cache = None  # 延迟加载缓存

    @abstractmethod
    async def get_video_info(self, url: str) -> Dict[str, Any]:
        """
        获取视频信息（不下载）

        Args:
            url: 视频链接

        Returns:
            视频信息字典，包含：
            - title: 标题
            - duration: 时长（秒）
            - thumbnail: 缩略图URL
            - description: 描述
            - uploader: 上传者
            - formats: 可用格式列表
        """
        pass

    @abstractmethod
    async def download_video(
        self,
        url: str,
        quality: str = "best",
        output_path: Optional[str] = None,
        format_id: Optional[str] = None,
        progress_callback: Optional[Callable] = None,
        task_id: Optional[str] = None
    ) -> Dict[str, Any]:
        """
        下载视频

        Args:
            url: 视频链接
            quality: 质量选择
            output_path: 输出路径
            format_id: 指定格式ID
            progress_callback: 进度回调函数
            task_id: 任务ID

        Returns:
            下载结果信息
        """
        pass

    @staticmethod
    def supports_url(url: str) -> bool:
        """
        检查此下载器是否支持该URL

        Args:
            url: 视频链接

        Returns:
            是否支持
        """
        return False

    async def _download_direct(
        self, url: str, title: str, output_path: Optional[str], format_id: Optional[str],
        headers: dict, progress_callback: Optional[Callable], task_id: Optional[str],
        proxy: Optional[str] = None,
    ) -> Path:
        """只在媒体完整写入并完成格式转换后，才把文件移入下载目录。"""
        import asyncio
        import subprocess
        import tempfile
        import time
        from datetime import datetime

        import httpx

        output_dir = Path(output_path or self.output_dir)
        output_dir.mkdir(parents=True, exist_ok=True)
        fmt = (format_id or 'mp4').strip().lower()
        if fmt not in ('mp3', 'm4a', 'mp4', 'mkv', 'webm'):
            fmt = 'mp4'
        stamp = datetime.now().strftime('%Y%m%d_%H%M%S_%f')
        destination = output_dir / f"{self._sanitize_filename(title)}_{stamp}.{fmt}"

        with tempfile.TemporaryDirectory(dir=output_dir, prefix='.vidflow-') as staging:
            source = Path(staging) / 'source.mp4'
            async with httpx.AsyncClient(headers=headers, follow_redirects=True, timeout=300, proxy=proxy) as client:
                async with client.stream('GET', url) as response:
                    response.raise_for_status()
                    kind = response.headers.get('content-type', '').lower().split(';')[0].strip()
                    if kind.startswith('text/') or kind in ('application/json', 'application/xml'):
                        raise ValueError("返回的内容不是视频文件")
                    total = int(response.headers.get('content-length', 0))
                    downloaded = 0
                    start = last_update = time.monotonic()
                    with source.open('wb') as stream:
                        async for chunk in response.aiter_bytes(chunk_size=65536):
                            stream.write(chunk)
                            downloaded += len(chunk)
                            now = time.monotonic()
                            if progress_callback and (now - last_update >= 0.5 or downloaded == total):
                                speed = downloaded / max(now - start, 0.001)
                                await progress_callback({
                                    'task_id': task_id, 'status': 'downloading',
                                    'progress': min(99.9, round(downloaded * 100 / total, 2)) if total else 0,
                                    'downloaded': downloaded, 'total': total, 'speed': speed,
                                    'eta': int(max(0, total - downloaded) / speed) if speed else 0,
                                })
                                last_update = now
                    if not downloaded:
                        raise ValueError("返回的视频文件为空")

            if fmt != 'mp4':
                from src.core.tool_manager import get_tool_manager

                ffmpeg = get_tool_manager().get_ffmpeg_path()
                if not ffmpeg:
                    raise RuntimeError("请先在工具管理中安装 FFmpeg 以转换视频格式")
                converted = Path(staging) / f'converted.{fmt}'
                options = {
                    'mp3': ['-vn', '-c:a', 'libmp3lame', '-q:a', '0'],
                    'm4a': ['-vn', '-c:a', 'aac', '-b:a', '192k'],
                    'mkv': ['-c', 'copy'],
                    'webm': ['-c:v', 'libvpx-vp9', '-c:a', 'libopus'],
                }
                process = await asyncio.create_subprocess_exec(
                    str(ffmpeg), '-nostdin', '-v', 'error', '-i', str(source), *options[fmt], str(converted),
                    stderr=asyncio.subprocess.PIPE, creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0,
                )
                try:
                    _, error = await process.communicate()
                except asyncio.CancelledError:
                    if process.returncode is None:
                        process.kill()
                    await process.wait()
                    raise
                if process.returncode or not converted.is_file() or not converted.stat().st_size:
                    raise RuntimeError(f"视频转换失败: {error.decode(errors='replace')[-300:]}")
                source = converted
            if destination.exists():
                raise FileExistsError(destination)
            source.rename(destination)
        return destination

    @staticmethod
    def _configure_output(opts: dict, output_format: Optional[str]) -> None:
        """合并容器只对分离流生效，单文件也必须按用户选择完成后处理。"""
        if output_format in ('mp3', 'm4a', 'mkv', 'webm'):
            # 格式之间隔离中间文件，避免转码移除先前下载的同名 MP4。
            opts['outtmpl'] = opts['outtmpl'].replace('.%(ext)s', f'_{output_format}.%(ext)s')
        if output_format in ('mp3', 'm4a'):
            opts.pop('merge_output_format', None)
            opts['postprocessors'] = [{
                'key': 'FFmpegExtractAudio', 'preferredcodec': output_format,
                'preferredquality': '192' if output_format == 'm4a' else '0',
            }]
        elif output_format in ('mp4', 'mkv', 'webm'):
            # H.264/AAC 等不能直接封装为 WebM，先合并到 MKV 再转换。
            opts['merge_output_format'] = 'mkv' if output_format == 'webm' else output_format
            opts['postprocessors'] = [{
                'key': 'FFmpegVideoConvertor' if output_format == 'webm' else 'FFmpegVideoRemuxer',
                'preferedformat': output_format,
            }]

    @staticmethod
    def _downloaded_file(ydl, info: dict) -> dict:
        """优先使用后处理器记录的最终路径，避免返回已删除的源文件。"""
        items = info.get('requested_downloads') or []
        filename = next((item['filepath'] for item in items if item.get('filepath')), None)
        path = Path(filename or info.get('filepath') or ydl.prepare_filename(info))
        return {
            'filename': str(path),
            'filesize': path.stat().st_size if path.is_file() else info.get('filesize') or 0,
        }

    def _get_format_selector(self, quality: str, format_id: Optional[str] = None) -> str:
        """获取格式选择器字符串

        优先选择 H.264 (avc1) 编码，确保在手机和微信等应用中兼容播放
        """
        if format_id:
            fid = str(format_id).strip().lower()
            if fid not in ('mp4', 'mkv', 'webm', 'mp3', 'm4a'):
                return format_id

        q = (quality or 'best').strip().lower()
        if re.fullmatch(r'\d{3,4}', q):
            q = f"{q}p"

        # 改进的格式选择器 - 优先 H.264 编码确保兼容性
        # vcodec^=avc 表示优先选择 H.264 编码（avc1）
        # 回退策略：H.264 -> 任意编码 -> best
        quality_map = {
            # best: 优先 H.264 编码的最佳视频+AAC音频，确保手机兼容
            'best': 'bestvideo[vcodec^=avc]+bestaudio[acodec^=mp4a]/bestvideo[vcodec^=avc]+bestaudio/bestvideo+bestaudio/best',
            # 指定分辨率: 优先 H.264 编码
            '2160p': 'bestvideo[height<=2160][vcodec^=avc]+bestaudio[acodec^=mp4a]/bestvideo[height<=2160][vcodec^=avc]+bestaudio/bestvideo[height<=2160]+bestaudio/best[height<=2160]/best',
            '1440p': 'bestvideo[height<=1440][vcodec^=avc]+bestaudio[acodec^=mp4a]/bestvideo[height<=1440][vcodec^=avc]+bestaudio/bestvideo[height<=1440]+bestaudio/best[height<=1440]/best',
            '1080p': 'bestvideo[height<=1080][vcodec^=avc]+bestaudio[acodec^=mp4a]/bestvideo[height<=1080][vcodec^=avc]+bestaudio/bestvideo[height<=1080]+bestaudio/best[height<=1080]/best',
            '720p': 'bestvideo[height<=720][vcodec^=avc]+bestaudio[acodec^=mp4a]/bestvideo[height<=720][vcodec^=avc]+bestaudio/bestvideo[height<=720]+bestaudio/best[height<=720]/best',
            '480p': 'bestvideo[height<=480][vcodec^=avc]+bestaudio[acodec^=mp4a]/bestvideo[height<=480][vcodec^=avc]+bestaudio/bestvideo[height<=480]+bestaudio/best[height<=480]/best',
            '360p': 'bestvideo[height<=360][vcodec^=avc]+bestaudio[acodec^=mp4a]/bestvideo[height<=360][vcodec^=avc]+bestaudio/bestvideo[height<=360]+bestaudio/best[height<=360]/best',
            # 仅音频
            'audio': 'bestaudio[acodec^=mp4a]/bestaudio/best',
        }

        return quality_map.get(q, quality_map['best'])

    def _get_base_ydl_opts(self) -> dict:
        return {
            'continuedl': True,
            'nopart': False,
            'overwrites': False,
            'noprogress': False,
            'retries': 10,
            'fragment_retries': 10,
            'skip_unavailable_fragments': False,
        }

    def _extract_formats(self, info: Dict) -> list:
        """从视频信息中提取格式列表"""
        formats = []

        if 'formats' in info:
            for fmt in info['formats']:
                format_info = {
                    'format_id': fmt.get('format_id', ''),
                    'ext': fmt.get('ext', ''),
                    'quality': fmt.get('format_note', ''),
                    'filesize': fmt.get('filesize', 0),
                    'vcodec': fmt.get('vcodec', ''),
                    'acodec': fmt.get('acodec', ''),
                    'height': fmt.get('height', 0),
                    'width': fmt.get('width', 0),
                    'fps': fmt.get('fps', 0),
                }
                formats.append(format_info)

        return formats

    def _get_cache(self):
        """获取缓存实例（延迟加载）"""
        if self._cache is None and self.enable_cache:
            try:
                from .cache_manager import get_cache
                self._cache = get_cache()
            except Exception as e:
                logger.warning(f"Failed to initialize cache: {e}")
                self.enable_cache = False
        return self._cache

    def _get_cached_info(self, url: str) -> Optional[Dict[str, Any]]:
        """从缓存获取视频信息"""
        if not self.enable_cache:
            return None

        cache = self._get_cache()
        if cache:
            return cache.get(url)
        return None

    def _cache_info(self, url: str, info: Dict[str, Any]):
        """缓存视频信息"""
        if not self.enable_cache:
            return

        cache = self._get_cache()
        if cache:
            cache.set(url, info)

    def _sanitize_filename(self, filename: str, max_length: int = 200) -> str:
        """
        清理文件名，移除非法字符

        Args:
            filename: 原始文件名
            max_length: 最大长度

        Returns:
            清理后的文件名
        """
        return _sanitize_filename(filename, max_length=max_length)
