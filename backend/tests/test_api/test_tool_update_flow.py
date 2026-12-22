"""Exercise manual, startup and scheduled tool updates without external downloads."""
import asyncio
import io
import zipfile
from unittest.mock import AsyncMock

import pytest
import pytest_asyncio
from aiohttp import web

from src.api import system
from src.core import tool_manager as tools


@pytest_asyncio.fixture
async def source(tmp_path, monkeypatch):
    binary = tmp_path / "bin"
    binary.mkdir()
    for key, value in {"TOOLS_DIR": tmp_path, "BIN_DIR": binary, "BUNDLED_BIN_DIR": tmp_path / "bundle",
                       "TOOLS_META_PATH": tmp_path / "meta.json"}.items():
        monkeypatch.setattr(tools, key, value)
    manager = tools.ToolManager()
    manager.system = "Windows"
    manager.proxy = None
    monkeypatch.setattr(tools, "get_tool_manager", lambda: manager)
    monkeypatch.setattr(tools.shutil, "which", lambda name: None)
    state = {"etag": "build1", "downloads": 0}

    async def serve(request):
        if request.method == "GET":
            state["downloads"] += 1
        output = io.BytesIO()
        with zipfile.ZipFile(output, "w") as archive:
            for name in ["ffmpeg.exe", "ffprobe.exe"]:
                archive.writestr("bin/" + name, b"MZ" + state["etag"].encode())
        return web.Response(body=output.getvalue(), headers={"ETag": state["etag"]})

    app = web.Application()
    app.router.add_get("/latest", serve)
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, "127.0.0.1", 0)
    await site.start()
    url = f"http://127.0.0.1:{runner.addresses[0][1]}/latest"
    monkeypatch.setattr(manager, "_get_download_url", lambda tool: url)
    monkeypatch.setattr(system, "_get_tool_version", AsyncMock(return_value="test"))
    try:
        yield manager, state, binary
    finally:
        await runner.cleanup()


@pytest.mark.asyncio
async def test_rolling_release_updates_once_and_repairs_missing_probe(source):
    manager, state, binary = source
    (binary.parent / "unrelated").mkdir()
    await manager.setup_ffmpeg()
    assert not (await system.install_ffmpeg())["updated"]
    assert state["downloads"] == 1
    state["etag"] = "build2"
    await asyncio.gather(system.install_ffmpeg(), manager.check_and_update_tool("ffmpeg"))
    assert state["downloads"] == 2
    assert (binary / "ffmpeg.exe").read_bytes() == b"MZbuild2"
    (binary / "ffprobe.exe").unlink()
    assert (await system.install_ffmpeg())["updated"]
    assert (binary / "ffprobe.exe").read_bytes() == b"MZbuild2"
    assert (binary.parent / "unrelated").is_dir()


@pytest.mark.asyncio
async def test_unavailable_metadata_never_replaces_installed_tool(source, monkeypatch):
    manager, state, binary = source
    for name in ("ffmpeg.exe", "ffprobe.exe"):
        (binary / name).write_bytes(b"original")
    monkeypatch.setattr(manager, "_get_remote_headers", AsyncMock(return_value={}))
    with pytest.raises(system.HTTPException, match="无法检查"):
        await system.install_ffmpeg()
    assert state["downloads"] == 0
    assert (binary / "ffmpeg.exe").read_bytes() == b"original"


@pytest.mark.asyncio
async def test_bad_ytdlp_payload_preserves_previous_file(source):
    manager, state, binary = source
    target = binary / "yt-dlp.exe"
    target.write_bytes(b"previous")
    with pytest.raises(RuntimeError):
        await manager.download_ytdlp()
    assert target.read_bytes() == b"previous"


@pytest.mark.asyncio
async def test_verification_failure_preserves_previous_file(source, monkeypatch):
    manager, _, binary = source
    target = binary / "yt-dlp.exe"
    target.write_bytes(b"working")

    async def invalid(url, path, *args, **kwargs):
        path.write_bytes(b"MZinvalid")
        return {}

    monkeypatch.setattr(manager, "_download_with_progress", invalid)
    with pytest.raises(RuntimeError, match="验证失败"):
        await manager.download_ytdlp()
    assert target.read_bytes() == b"working"


@pytest.mark.asyncio
async def test_playwright_and_ai_failures_never_signal_success(client, monkeypatch):
    from src.core.websocket_manager import get_ws_manager

    manager = tools.get_tool_manager()
    monkeypatch.setattr(manager, "check_playwright_status", AsyncMock(return_value={"installed": False}))
    broadcast = AsyncMock()
    monkeypatch.setattr(get_ws_manager(), "broadcast", broadcast)
    for method, route in [("install_playwright", "install/playwright"), ("install_ai_tools", "ai/install")]:
        broadcast.reset_mock()
        monkeypatch.setattr(manager, method, AsyncMock(return_value={"success": False, "error": "fixture"}))
        response = await client.post("/api/v1/system/tools/" + route)
        assert response.json()["status"] == "started"
        events = [call.args[0] for call in broadcast.await_args_list]
        assert events[-1]["type"] == "tool_install_error"
        assert not any(event.get("progress") == 100 for event in events)
