"""Managed browser lifecycle and automatic fallback contracts. No user profiles."""
import asyncio
import sys
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from src.api import system
from src.core import cookie_helper as helper


@pytest.fixture
def manager(monkeypatch):
    instance = helper.CookieBrowserManager()
    monkeypatch.setattr(helper, "get_cookie_browser_manager", lambda: instance)
    monkeypatch.setattr(instance, "is_selenium_available", lambda: True)
    yield instance
    instance.executor.shutdown(wait=True)


@pytest.mark.asyncio
@pytest.mark.parametrize("exc", [
    PermissionError("access denied"),
    RuntimeError("could not decrypt test data"),
    FileNotFoundError("profile missing"),
    RuntimeError("Unable to read database file"),
])
async def test_unavailable_browser_data_can_use_managed_login(monkeypatch, exc):
    reader = Mock(side_effect=exc)
    monkeypatch.setitem(sys.modules, "browser_cookie3", SimpleNamespace(chrome=reader, edge=reader, firefox=reader))
    result = await system.extract_cookies_from_installed_browser({"platform": "douyin", "browser": "edge"})
    assert result["error_code"] == "BROWSER_DATA_UNAVAILABLE"
    assert str(exc) not in result["error"]


@pytest.mark.asyncio
async def test_expired_import_does_not_replace_config_and_allows_fallback(monkeypatch, tmp_path):
    monkeypatch.setattr(system, "get_cookies_dir", lambda: tmp_path)
    original = tmp_path / "douyin_cookies.txt"
    original.write_text("existing", encoding="utf-8")
    reader = Mock(return_value=[SimpleNamespace(
        name="demo", domain="douyin.com", value="expired", expires=1, path="/", secure=False,
    )])
    monkeypatch.setitem(sys.modules, "browser_cookie3", SimpleNamespace(chrome=reader, edge=reader, firefox=reader))
    result = await system.extract_cookies_from_installed_browser({"platform": "douyin"})
    assert result.get("error_code") == "NO_COOKIES_FOUND"
    assert original.read_bytes() == b"existing"


def test_cdp_session_cookie_is_not_immediately_expired(manager):
    # CDP 返回 -1 表示会话 Cookie。Netscape 文件中负值会被当成过去的时间。
    cookie = {"name": "demo", "domain": "xinpianchang.com", "value": "fake", "expiry": -1}
    row = manager.convert_cookies_to_netscape([cookie], cookie["domain"]).splitlines()[-1]
    assert row.split("\t")[4] == "0"


@pytest.mark.asyncio
async def test_serializes_competing_launch_and_close(manager, monkeypatch):
    def launch(platform, browser, target_url):
        manager.driver = Mock(window_handles=["one"], service=None)
        return {"status": "success", "platform": platform}

    start = Mock(side_effect=launch)
    monkeypatch.setattr(manager, "_start_browser_sync", start)
    first, second = await asyncio.gather(
        manager.start_browser("douyin", "edge"),
        manager.start_browser("youtube", "chrome"),
    )
    assert start.call_count == 1
    assert first["status"] == "success"
    assert second["error_code"] == "BROWSER_ALREADY_RUNNING"
    state = (await system.check_selenium_status())["data"]
    assert (state["platform"], state["browser"]) == ("douyin", "edge")
    driver = manager.driver
    await manager.close_browser()
    driver.quit.assert_called_once()
    assert not manager.get_status()["is_running"]


@pytest.mark.asyncio
@pytest.mark.parametrize("browser", ["edge", "chrome", "firefox", "cdp"])
async def test_closed_window_not_restored(manager, browser):
    manager.current_browser = browser if browser != "cdp" else "chrome"
    manager.current_platform = "xinpianchang" if browser == "cdp" else "douyin"
    manager.is_running = True
    if browser == "cdp":
        manager.cdp_session = Mock()
        manager.cdp_session.is_alive.return_value = False
    else:
        manager.driver = Mock(window_handles=[], service=None)
    state = (await system.check_selenium_status())["data"]
    assert not state["is_running"]
    assert state["platform"] is None and state["browser"] is None
    result = await manager.extract_cookies()
    assert result["error_code"] == "BROWSER_NOT_RUNNING" and result["should_reset"]


@pytest.mark.asyncio
async def test_cancel_during_start_does_not_leave_orphan(manager, monkeypatch):
    def launch(*_args):
        manager.driver = Mock(window_handles=["one"], service=None)
        return {"status": "success"}

    monkeypatch.setattr(manager, "_start_browser_sync", launch)
    await asyncio.gather(manager.start_browser("douyin"), manager.close_browser())
    assert not manager.is_running
    assert manager.driver is None


@pytest.mark.asyncio
async def test_unexpected_cdp_start_failure_closes_partial_session(manager, monkeypatch):
    session = Mock()
    session.start.side_effect = ValueError("invalid response")
    monkeypatch.setattr(helper, "ChromeCdpSession", lambda *_args: session)
    monkeypatch.setattr(helper, "find_chrome_executable", lambda: "test-chrome")
    result = await manager.start_browser("xinpianchang")
    assert result["status"] == "error"
    session.close.assert_called_once()
    assert not manager.is_running

@pytest.mark.asyncio
@pytest.mark.parametrize("platform", sorted(set(helper.PLATFORM_URLS) - {"xinpianchang"}))
async def test_local_chrome_skips_driver_and_uses_temporary_profile(manager, monkeypatch, platform):
    session = Mock()
    session.start.return_value = {"current_url": helper.PLATFORM_URLS[platform]}
    factory = Mock(return_value=session)
    monkeypatch.setattr(helper, "ChromeCdpSession", factory)
    monkeypatch.setattr(helper, "find_chrome_executable", lambda: "test-chrome")
    monkeypatch.setattr(manager, "is_selenium_available", lambda: False)
    result = await manager.start_browser(platform, "chrome", "https://example.org/")
    assert result["status"] == "success"
    factory.assert_called_once_with("test-chrome", None)
    session.start.assert_called_once_with(helper.PLATFORM_URLS[platform])
    await manager.close_browser()
    session.close.assert_called_once()


@pytest.mark.asyncio
@pytest.mark.parametrize("browser", ["chrome", "edge", "firefox"])
async def test_selenium_fallback_when_no_local_chrome(manager, monkeypatch, browser):
    monkeypatch.setattr(helper, "find_chrome_executable", lambda: None)
    monkeypatch.setattr(manager, "is_selenium_available", lambda: False)
    result = await manager.start_browser("youtube", browser)
    assert result["error_code"] == "SELENIUM_NOT_INSTALLED"
    assert not manager.is_running
