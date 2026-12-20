"""Regression coverage for the settings screen using disposable data only."""
import sys
import time
from pathlib import Path

import pytest

from src.api import system
from src.core import config_manager, tool_manager
from src.core.downloaders import cache_manager


@pytest.mark.asyncio
async def test_storage_measures_the_cache_it_clears(client, tmp_path, monkeypatch):
    cache = cache_manager.VideoInfoCache(str(tmp_path / "video"))
    monkeypatch.setattr(cache_manager, "_global_cache", cache)
    monkeypatch.setattr(config_manager, "DATA_DIR", tmp_path)
    cache._get_cache_file(cache._get_cache_key("https://example.test/clip")).write_bytes(b"x" * 1024)
    keep = cache.cache_dir / "keep.txt"
    keep.write_text("not a cache entry")
    assert (await client.get("/api/v1/system/storage")).json()["cache_size"] == "1.0 KB"
    assert (await client.post("/api/v1/system/cache/clear")).status_code == 200
    assert (await client.get("/api/v1/system/storage")).json()["cache_size"] == "0 B"
    assert keep.is_file()


@pytest.mark.asyncio
async def test_cache_cleanup_preserves_unrelated_files_and_media(client, tmp_path, monkeypatch):
    cache = cache_manager.VideoInfoCache(str(tmp_path / "video"))
    monkeypatch.setattr(cache_manager, "_global_cache", cache)
    monkeypatch.setattr(config_manager, "DATA_DIR", tmp_path)
    media = tmp_path / "temp" / "downloads" / "saved.mp4"
    media.parent.mkdir(parents=True)
    media.write_bytes(b"media")
    metadata = cache.cache_dir / "project.json"
    metadata.write_text("{}")
    cache.set("https://example.test/clip", {"title": "test"})
    assert (await client.post("/api/v1/system/cache/clear")).status_code == 200
    assert media.is_file() and metadata.is_file()
    assert cache.get("https://example.test/clip") is None
    assert (await client.get("/api/v1/system/storage")).json()["cache_size"] == "0 B"
    cache.cleanup_expired()
    assert metadata.is_file()


@pytest.mark.asyncio
async def test_tool_override_and_restore_use_the_same_paths(tmp_path, monkeypatch):
    user, bundled = tmp_path / "user", tmp_path / "bundle"
    user.mkdir()
    bundled.mkdir()
    exe = "yt-dlp.exe" if sys.platform == "win32" else "yt-dlp"
    for folder in (user, bundled):
        (folder / exe).write_bytes(b"fixture")
    marker = user / ".ytdlp_version"
    marker.write_text("test")
    monkeypatch.setattr(tool_manager, "BIN_DIR", user)
    monkeypatch.setattr(tool_manager, "BUNDLED_BIN_DIR", bundled)
    manager = tool_manager.get_tool_manager()
    monkeypatch.setattr(manager, "ytdlp_path", bundled / exe)
    assert Path(manager.get_ytdlp_path()) == user / exe
    await system.reset_ytdlp_to_bundled()
    assert Path(manager.get_ytdlp_path()) == bundled / exe
    assert (bundled / exe).is_file()
    assert not (user / exe).exists() and not marker.exists()


@pytest.mark.asyncio
async def test_uninstall_failure_is_not_a_success_event(client, monkeypatch):
    from unittest.mock import AsyncMock
    from src.core.websocket_manager import get_ws_manager

    async def partial(progress):
        await progress(100, "subprocess returned")
        return {"success": False, "error": "access denied"}

    monkeypatch.setattr(tool_manager.get_tool_manager(), "uninstall_ai_tools", partial)
    broadcast = AsyncMock()
    monkeypatch.setattr(get_ws_manager(), "broadcast", broadcast)
    await client.post("/api/v1/system/tools/ai/uninstall")
    messages = [call.args[0] for call in broadcast.await_args_list]
    assert messages[-1]["type"] == "tool_install_error"
    assert messages[-1]["error"] == "access denied"
    assert not any(event.get("progress") == 100 for event in messages)


@pytest.mark.asyncio
async def test_interrupted_ytdlp_update_keeps_old_executable(tmp_path, monkeypatch):
    manager = tool_manager.get_tool_manager()
    monkeypatch.setattr(tool_manager, "BIN_DIR", tmp_path)
    target = tmp_path / ("yt-dlp.exe" if manager.system == "Windows" else "yt-dlp")
    target.write_bytes(b"working")

    async def interrupted(url, destination, tool_id, progress_max):
        destination.write_bytes(b"partial")
        raise OSError("interrupted")

    monkeypatch.setattr(manager, "_download_with_progress", interrupted)
    with pytest.raises(OSError):
        await manager.download_ytdlp()
    assert target.read_bytes() == b"working"


@pytest.mark.asyncio
async def test_reconnect_recovers_background_tool_status():
    from unittest.mock import AsyncMock
    from src.core.websocket_manager import WebSocketManager

    manager = WebSocketManager()
    await manager.send_tool_progress("ai-tools", 35, "running")
    socket = AsyncMock()
    await manager.connect(socket)
    assert socket.send_json.await_args.args[0]["progress"] == 35
    await manager.disconnect(socket)
    await manager.send_tool_error("ai-tools", "access denied")
    await manager.connect(socket)
    assert socket.send_json.await_args.args[0]["type"] == "tool_install_error"


@pytest.mark.asyncio
@pytest.mark.parametrize("offline", [True, False])
async def test_subtitle_outputs_preserve_previous_work(tmp_path, offline):
    from unittest.mock import AsyncMock
    from src.core.subtitle_processor import SubtitleProcessor

    video = tmp_path / "demo.mp4"
    audio = tmp_path / "demo_audio.wav"
    original = tmp_path / "demo.en.srt"
    translated = tmp_path / "demo.zh.srt"
    for path in (audio, original, translated):
        path.write_bytes(b"keep")
    processor = SubtitleProcessor()
    processor.model = object()
    processor.model_name = "base"
    processor.extract_audio = AsyncMock(return_value=True)
    processor.transcribe = AsyncMock(return_value={
        "language": "en", "segments": [{"start": 0, "end": 1, "text": "hello"}],
    })
    processor._translate_srt_file = AsyncMock(return_value="translated", side_effect=OSError() if offline else None)
    result = await processor.process_video(str(video), str(tmp_path), target_languages=["zh"])
    assert result["success"] is not offline
    assert len(result["output_files"]) == (1 if offline else 2)
    assert "hello" in Path(result["output_files"][0]).read_text(encoding="utf-8")
    for path in (audio, original, translated):
        assert path.read_bytes() == b"keep"


@pytest.mark.asyncio
async def test_failed_audio_extraction_does_not_start_model_or_remove_existing_files(tmp_path):
    from unittest.mock import AsyncMock
    from src.core.subtitle_processor import SubtitleProcessor

    processor = SubtitleProcessor()
    processor.extract_audio = AsyncMock(return_value=False)
    processor.initialize_model = AsyncMock(side_effect=AssertionError("must not initialize"))
    with pytest.raises(RuntimeError, match="FFmpeg"):
        await processor.process_video(str(tmp_path / "failed.mp4"), str(tmp_path))
    processor.initialize_model.assert_not_awaited()
    assert not list(tmp_path.iterdir())


@pytest.mark.asyncio
async def test_cancelled_audio_extraction_stops_ffmpeg(tmp_path, monkeypatch):
    import asyncio
    from unittest.mock import AsyncMock, Mock
    from src.core.subtitle_processor import SubtitleProcessor

    child = Mock(returncode=None, communicate=AsyncMock(side_effect=asyncio.CancelledError), wait=AsyncMock())
    monkeypatch.setattr(asyncio, "create_subprocess_exec", AsyncMock(return_value=child))
    monkeypatch.setattr(tool_manager.get_tool_manager(), "get_ffmpeg_path", lambda: "ffmpeg")
    with pytest.raises(asyncio.CancelledError):
        await SubtitleProcessor().process_video(str(tmp_path / "video.mp4"), str(tmp_path))
    child.kill.assert_called_once()
    child.wait.assert_awaited_once()
    assert not list(tmp_path.iterdir())


@pytest.mark.asyncio
async def test_manual_refresh_rechecks_cached_tools(client, monkeypatch):
    from datetime import datetime
    from unittest.mock import AsyncMock

    manager = tool_manager.get_tool_manager()
    monkeypatch.setattr(system, "_ai_status_cache", {"installed": False})
    monkeypatch.setattr(system, "_ai_status_cache_time", datetime.now())
    monkeypatch.setattr(manager, "check_ai_tools_status", AsyncMock(return_value={"installed": True}))
    monkeypatch.setattr(manager, "_playwright_status_cache", {"installed": False})
    monkeypatch.setattr(manager, "_playwright_status_cache_time", time.monotonic())
    monkeypatch.setattr(manager, "_check_playwright_status_uncached", AsyncMock(return_value={"installed": True}))
    monkeypatch.setattr(system, "_get_tool_version", AsyncMock(return_value="test"))
    assert (await client.get("/api/v1/system/tools/ai/status")).json()["installed"] is False
    tools = (await client.get("/api/v1/system/tools/status?force_refresh=true")).json()
    ai = (await client.get("/api/v1/system/tools/ai/status?force_refresh=true")).json()
    assert next(item for item in tools if item["id"] == "playwright")["installed"] is True
    assert ai["installed"] is True
    assert (await client.get("/api/v1/system/tools/ai/status")).json()["installed"] is True
    manager.check_ai_tools_status.assert_awaited_once()
