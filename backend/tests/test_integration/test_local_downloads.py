"""以合成媒体验证各下载入口的格式和落盘结果，站点解析由本地样本代替。"""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import shutil
import subprocess
import threading

import pytest
import yt_dlp

from src.core.downloaders import cookie_manager, proxy_config
from src.core.downloaders.downloader_factory import DownloaderFactory
from src.core.downloaders.generic_downloader import _DeferredVideoParser
from src.core.tool_manager import get_tool_manager


@pytest.fixture(scope="module")
def local_clip(tmp_path_factory):
    directory = tmp_path_factory.mktemp("media")
    tools = Path(__file__).resolve().parents[2] / "tools" / "bin"
    ffmpeg, ffprobe = [
        shutil.which(tool, path=str(tools)) or shutil.which(tool)
        for tool in ("ffmpeg", "ffprobe")
    ]
    if not ffmpeg or not ffprobe:
        pytest.skip("本地格式测试需要 FFmpeg 和 FFprobe")
    subprocess.run([
        ffmpeg, "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=160x90:rate=15",
        "-f", "lavfi", "-i", "sine=frequency=440", "-t", "1.2", "-c:v", "libx264",
        "-c:a", "aac", str(directory / "clip.mp4"),
    ], check=True, timeout=30)
    (directory / "home.html").write_text(
        '<title>Home</title><video data-mp4-src="/preview.mp4"></video>'
        '<span data-videolink="/clip.mp4?v=1&amp;lang=zh"></span>', encoding="utf-8")
    (directory / "case.html").write_text(
        '<title>Case</title><video poster="/cover.jpg" data-mp4-src="clip.mp4"></video>',
        encoding="utf-8")
    (directory / "gallery.html").write_text(
        '<title>Gallery</title><video src="/clip.mp4"></video><video src="/second.mp4"></video>',
        encoding="utf-8")
    with ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=str(directory))) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}/clip.mp4", ffmpeg, ffprobe
        finally:
            server.shutdown()
            thread.join()


@pytest.mark.integration
@pytest.mark.asyncio
@pytest.mark.parametrize("platform,link", [
    ("youtube", "youtu.be/abc"),
    ("bilibili", "b23.tv/abc"),
    ("douyin", "v.douyin.com/abc"),
    ("tiktok", "www.tiktok.com/@demo/video/1"),
    ("xiaohongshu", "xhslink.com/a/abc"),
    ("xinpianchang", "www.xinpianchang.com/a1"),
    ("iqiyi", "www.iqiyi.com/v_1.html"),
    ("tencent", "v.qq.com/x/cover/demo.html"),
    ("youku", "v.youku.com/v_show/id_abc.html"),
    ("vimeo", "player.vimeo.com/video/1"),
    ("twitter", "x.com/demo/status/1"),
    ("instagram", "www.instagram.com/p/1"),
    ("facebook", "www.facebook.com/watch?v=1"),
    ("weixin", "channels.weixin.qq.com/1"),
])
async def test_local_output_formats(platform, link, local_clip, tmp_path, monkeypatch):
    media_url, ffmpeg, ffprobe = local_clip
    monkeypatch.setattr(get_tool_manager(), "get_ffmpeg_path", lambda: ffmpeg)
    monkeypatch.setattr(proxy_config, "_proxy_disabled", True)
    monkeypatch.setenv("NO_PROXY", "127.0.0.1")
    monkeypatch.setattr(cookie_manager, "get_cookie_base_dir", lambda: tmp_path)
    url = "https://" + link
    adapter = DownloaderFactory.get_specialized_downloader(url, str(tmp_path))
    original_extract = yt_dlp.YoutubeDL.extract_info

    def local_extract(ydl, _url, **kwargs):
        return original_extract(ydl, media_url, **kwargs)

    async def local_info(_url):
        return {"title": "clip", "platform": platform, "video_urls": [media_url]}

    async def local_public_info(_url):
        return {
            "title": "clip", "id": "local", "url": media_url, "ext": "mp4",
            "extractor": "test", "extractor_key": "Generic", "webpage_url": media_url,
        }

    monkeypatch.setattr(yt_dlp.YoutubeDL, "extract_info", local_extract)
    monkeypatch.setattr(adapter, "get_video_info", local_info)
    if platform == "xinpianchang":
        monkeypatch.setattr(adapter, "_extract_xinpianchang_public_info", local_public_info)
    if platform == "youtube":
        # macOS 无文件时会回退到 Safari，测试只允许使用空的临时文件。
        empty = tmp_path / "youtube_cookies.txt"
        empty.write_text("# Netscape HTTP Cookie File\n", encoding="utf-8")
        monkeypatch.setattr(adapter, "_get_youtube_cookie_path", lambda: empty)

    files = []
    for fmt in ("mp4", "mp3", "mkv", "webm", "m4a"):
        result = await adapter.download_video(url, format_id=fmt)
        path = Path(result["filename"])
        assert path.parent == tmp_path and path.suffix == f".{fmt}"
        assert result["platform"] == platform and result["filesize"] == path.stat().st_size
        files.append(path)
        probe = subprocess.run([
            ffprobe, "-v", "error", "-show_entries", "stream=codec_type:format=duration,format_name",
            "-of", "json", str(path),
        ], capture_output=True, check=True, timeout=15)
        media = json.loads(probe.stdout)
        assert ("matroska" if fmt == "mkv" else fmt) in media["format"]["format_name"]
        assert 1.1 < float(media["format"]["duration"]) < 1.4
        streams = {item["codec_type"] for item in media["streams"]}
        assert streams == ({"audio"} if fmt in ("mp3", "m4a") else {"audio", "video"})
    assert all(path.is_file() for path in files)


@pytest.mark.integration
@pytest.mark.asyncio
@pytest.mark.parametrize("page,title", [("home.html", "Home"), ("case.html", "Case"), ("gallery.html", "Gallery (1)")])
async def test_deferred_video_download(page, title, local_clip, tmp_path, monkeypatch):
    media_url, ffmpeg, ffprobe = local_clip
    monkeypatch.setattr(get_tool_manager(), "get_ffmpeg_path", lambda: ffmpeg)
    monkeypatch.setattr(proxy_config, "_proxy_disabled", True)
    monkeypatch.setenv("NO_PROXY", "127.0.0.1")
    url = media_url.replace("clip.mp4", page)
    adapter = DownloaderFactory.get_generic_downloader(str(tmp_path))
    adapter.enable_cache = False
    info = await adapter.get_video_info(url)
    assert info["title"] == title and info["formats"][0]["ext"] == "mp4"
    result = await adapter.download_video(url, format_id="mp4")
    assert result["title"] == title and result["filesize"] > 0
    subprocess.run([ffprobe, "-v", "error", result["filename"]], check=True, timeout=15)


def test_deferred_video_keeps_query_and_rejects_external_sources():
    page = "https://example.org/case/"
    parser = _DeferredVideoParser(page)
    parser.feed(
        '<span data-videolink="//other.example/foreign.mp4"></span>'
        '<span data-videolink="file:///local.mp4"></span>'
        '<video data-mp4-src="../movie.mp4?v=1&amp;lang=zh" poster="cover.jpg"></video>'
    )
    parser.close()
    assert parser.video["formats"][0]["url"] == "https://example.org/movie.mp4?v=1&lang=zh"
    assert parser.video["thumbnail"] == page + "cover.jpg"
    assert parser.video["http_headers"]["Referer"] == page


@pytest.mark.parametrize("page,attr,media", [
    ("https://www.shcrystal.com/", "data-videolink", "https://media.shcrystal.com:1058/full.mp4"),
    ("https://www.shcrystal.com/case/case311/", "data-mp4-src", "https://media.shcrystal.com:1058/full.mp4"),
    ("https://www.crystalcg.net/", "data-videolink", "https://media.shcrystal.com:1058/full.mp4"),
    ("https://www.dji.com/", "data-layzr-src", "https://terra-1-g.djicdn.com/clip.mp4"),
])
def test_deferred_media_is_scoped_to_its_source_site(page, attr, media):
    parser = _DeferredVideoParser(page)
    parser.feed(f'<video><source {attr}="{media}"></video>')
    assert parser.video["formats"][0]["url"] == media
    for bad in (media.replace("https:", "http:"), media.replace(".com", ".com.example.org")):
        parser = _DeferredVideoParser(page)
        parser.feed(f'<video><source {attr}="{bad}"></video>')
        assert parser.video is None
    parser = _DeferredVideoParser("https://example.org/")
    parser.feed(f'<video><source {attr}="{media}"></video>')
    assert parser.video is None
