"""平台识别、下载分派、Cookie 隔离和下载结果的离线契约。"""
from pathlib import Path
from types import SimpleNamespace
import logging
import sys

import pytest
from fastapi import HTTPException

from src.api import system
from src.core import cookie_helper
from src.core.cookie_storage import read_cookie_file, validate_netscape_cookie_format
from src.core.downloaders import cookie_manager
from src.core.downloaders.downloader_factory import DownloaderFactory
from src.core.downloaders.generic_downloader import GenericDownloader


@pytest.mark.parametrize("link,platform,adapter", [
    ("www.youtube.com/watch?v=1", "youtube", "YoutubeDownloader"),
    ("youtu.be/abc", "youtube", "YoutubeDownloader"),
    ("www.bilibili.com/video/BV1", "bilibili", "BilibiliDownloader"),
    ("b23.tv/abc", "bilibili", "BilibiliDownloader"),
    ("v.douyin.com/abc", "douyin", "DouyinDownloader"),
    ("www.tiktok.com/@demo/video/1", "tiktok", "DouyinDownloader"),
    ("www.xiaohongshu.com/explore/1", "xiaohongshu", "GenericDownloader"),
    ("xhslink.com/a/abc", "xiaohongshu", "GenericDownloader"),
    ("www.xinpianchang.com/a1", "xinpianchang", "GenericDownloader"),
    ("www.iqiyi.com/v_1.html", "iqiyi", "IqiyiDownloader"),
    ("v.qq.com/x/cover/demo.html", "tencent", "TencentDownloader"),
    ("v.youku.com/v_show/id_abc.html", "youku", "YoukuDownloader"),
    ("player.vimeo.com/video/1", "vimeo", "VimeoDownloader"),
    ("x.com/demo/status/1", "twitter", "GenericDownloader"),
    ("www.instagram.com/p/1", "instagram", "GenericDownloader"),
    ("www.facebook.com/watch?v=1", "facebook", "GenericDownloader"),
    ("channels.weixin.qq.com/1", "weixin", "GenericDownloader"),
    ("example.org/?next=https://www.youtube.com", "generic", "GenericDownloader"),
    ("box.com/example", "generic", "GenericDownloader"),
    ("notdouyin.com/video/1", "generic", "GenericDownloader"),
    ("example.org/weixin", "generic", "GenericDownloader"),
    ("youtube.com.example.org/a", "generic", "GenericDownloader"),
    ("x.com/demo/status/1?url=https://youtu.be/a", "twitter", "GenericDownloader"),
])
def test_platform_routing(tmp_path, link, platform, adapter):
    url = f"https://{link}"
    assert DownloaderFactory.detect_platform(url) == platform
    assert GenericDownloader(str(tmp_path))._detect_platform(url) == platform
    assert type(DownloaderFactory.get_specialized_downloader(url, str(tmp_path))).__name__ == adapter


@pytest.fixture
def isolated_cookies(tmp_path, monkeypatch):
    monkeypatch.setattr(cookie_manager, "get_cookie_base_dir", lambda: tmp_path)
    return tmp_path


@pytest.mark.asyncio
@pytest.mark.parametrize("platform", sorted(system.SUPPORTED_PLATFORMS))
async def test_cookie_lifecycle(isolated_cookies, platform):
    async def status():
        items = (await system.get_cookies_status())["platforms"]
        return next(item for item in items if item.platform == platform)

    assert not (await status()).configured
    content = "# Netscape HTTP Cookie File\n#HttpOnly_.example.test\tTRUE\t/\tTRUE\t0\tdemo\ttest"
    for item in (content, content + "-edited"):
        await system.save_cookie_content(platform, system.CookieContent(content=item))
        assert (await status()).configured
        assert (await system.get_cookie_content(platform))["content"] == item
        path = cookie_manager.get_cookie_path_for_platform(platform)
        assert path and read_cookie_file(path) == item
    with pytest.raises(HTTPException) as exc:
        await system.save_cookie_content(platform, system.CookieContent(content="# header only"))
    assert exc.value.status_code == 400
    assert (await system.get_cookie_content(platform))["content"] == content + "-edited"
    await system.delete_cookie(platform)
    assert not (await status()).configured
    assert not cookie_manager.has_cookie_for_platform(platform)


@pytest.mark.asyncio
async def test_browser_capabilities():
    for item in (await system.get_cookies_status())["platforms"]:
        assert item.browser_supported == (
            item.platform in cookie_helper.PLATFORM_URLS and item.platform in cookie_helper.PLATFORM_DOMAINS
        )


@pytest.mark.parametrize("line", [
    "#HttpOnly_bad",
    ".test\tTRUE\t/\tTRUE\t0\tname\tvalue\textra",
    ".test\tTRUE\tinvalid\tTRUE\t0\tname\tvalue",
])
def test_reject_invalid_cookie(line):
    assert not validate_netscape_cookie_format(line)[0]


@pytest.mark.parametrize("platform,domain", sorted(cookie_helper.PLATFORM_DOMAINS.items()))
def test_managed_browser_domain_filter(platform, domain, caplog):
    manager = cookie_helper.CookieBrowserManager()
    manager.current_platform = platform
    rows = [{"domain": f".other-{domain}", "name": "other", "value": "wrong"}]
    manager.cdp_session = SimpleNamespace(snapshot=lambda: {
        "current_url": f"https://www.{domain}/", "cookies": rows,
    })
    assert manager._extract_cookies_sync()["status"] == "error"
    rows.append({"domain": f".{domain}", "name": "", "value": "private-sentinel"})
    with caplog.at_level(logging.WARNING):
        assert manager._extract_cookies_sync()["status"] == "error"
    assert "private-sentinel" not in caplog.text
    rows.append({"domain": f"www.{domain}", "name": "demo", "value": "correct"})
    result = manager._extract_cookies_sync()
    assert result["count"] == 1
    assert "correct" in result["content"]
    assert "wrong" not in result["content"]


@pytest.mark.asyncio
@pytest.mark.parametrize("platform,domain", sorted(cookie_helper.PLATFORM_DOMAINS.items()))
@pytest.mark.parametrize("browser", ["chrome", "edge", "firefox"])
async def test_browser_import(isolated_cookies, monkeypatch, browser, platform, domain):
    def fake_store(*, domain_name):
        assert domain_name == domain
        return [
            SimpleNamespace(name="other", value="wrong", domain=f"not{domain}", path="/", secure=True, expires=0),
            SimpleNamespace(name="demo", value="test", domain=domain, path="/", secure=True, expires=0),
        ]

    monkeypatch.setitem(sys.modules, "browser_cookie3", SimpleNamespace(
        chrome=fake_store, edge=fake_store, firefox=fake_store,
    ))
    result = await system.extract_cookies_from_installed_browser({"browser": browser, "platform": platform})
    assert result["status"] == "success" and result["count"] == 1
    assert "content" not in result
    data = (await system.get_cookie_content(platform))["content"]
    assert f"{domain}\tFALSE\t/" in data and "wrong" not in data


@pytest.mark.asyncio
async def test_capture_without_cookie_does_not_replace_previous_file(isolated_cookies, monkeypatch):
    path = isolated_cookies / "xinpianchang_cookies.txt"
    path.write_text("previous", encoding="utf-8")

    async def captured():
        return {"platform": "xinpianchang", "count": 0, "content": "# header", "status": "success"}

    monkeypatch.setattr(cookie_helper, "get_cookie_browser_manager", lambda: SimpleNamespace(extract_cookies=captured))
    result = await system.extract_cookies_from_browser()
    assert result["status"] == "success"
    assert path.read_text(encoding="utf-8") == "previous"
    assert "content" not in result


@pytest.mark.asyncio
async def test_postprocessed_file_used_in_download_result(monkeypatch, tmp_path):
    final = tmp_path / "clip.mp3"
    final.write_bytes(b"test audio")

    class LocalYDL:
        def __init__(self, opts):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def extract_info(self, url, download):
            return {"title": "clip", "filesize": 1234, "requested_downloads": [{"filepath": str(final)}]}

        def prepare_filename(self, info):
            return str(final.with_suffix(".mp4"))

    monkeypatch.setattr("yt_dlp.YoutubeDL", LocalYDL)
    result = await GenericDownloader(str(tmp_path)).download_video("https://example.test/clip.mp4", format_id="mp3")
    assert Path(result["filename"]) == final
    assert result["filesize"] == final.stat().st_size


@pytest.mark.parametrize("url,platform", [
    ("https://www.tiktok.com/@demo/video/1", "tiktok"),
    ("https://www.douyin.com/video/1", "douyin"),
])
def test_short_video_cookie_isolation(isolated_cookies, url, platform):
    adapter = DownloaderFactory.get_specialized_downloader(url, str(isolated_cookies))
    for site in ("douyin", "tiktok"):
        (isolated_cookies / f"{site}_cookies.txt").write_text("fake", encoding="utf-8")
    expected = isolated_cookies / f"{platform}_cookies.txt"
    assert adapter._get_cookie_path(url) == expected
    expected.unlink()
    assert adapter._get_cookie_path(url) is None


@pytest.mark.asyncio
@pytest.mark.parametrize("host", ["v.douyin.com", "www.tiktok.com", "v.qq.com", "v.youku.com", "www.iqiyi.com"])
@pytest.mark.parametrize("code,body,kind", [
    (404, b"unavailable", "text/plain"),
    (200, b"<html>error</html>", "text/html"),
    (200, b"", "video/mp4"),
])
async def test_direct_download_rejects_non_media(tmp_path, monkeypatch, host, code, body, kind):
    import httpx

    url = f"https://{host}/sample"
    adapter = DownloaderFactory.get_specialized_downloader(url, str(tmp_path))

    async def local_info(_url):
        return {"title": "demo", "video_urls": ["https://example.test/demo.mp4"], "platform": "test"}

    client = httpx.AsyncClient
    transport = httpx.MockTransport(lambda req: httpx.Response(
        code, content=body, headers={"Content-Type": kind},
    ))
    monkeypatch.setattr(adapter, "get_video_info", local_info)
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: client(transport=transport))
    with pytest.raises(Exception, match="404|视频|空|media"):
        await adapter.download_video(url, format_id="mp4")
    assert not list(tmp_path.iterdir())


@pytest.mark.asyncio
@pytest.mark.parametrize("cookies", [None, "# header only", "invalid"])
async def test_qr_login_requires_a_saved_cookie(isolated_cookies, monkeypatch, cookies):
    from src.api import qr_login

    path = isolated_cookies / "bilibili_cookies.txt"
    path.write_text("existing", encoding="utf-8")

    async def confirmed(platform):
        return SimpleNamespace(status=qr_login.QRLoginStatus.SUCCESS, cookies=cookies, message="ok")

    monkeypatch.setattr(qr_login, "get_qr_login_service", lambda: SimpleNamespace(check_status=confirmed))
    response = await qr_login.check_qrcode_status("bilibili")
    assert response.status == "error"
    assert path.read_text(encoding="utf-8") == "existing"
