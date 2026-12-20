"""Offline regression coverage for task persistence, scheduling and cancellation."""
import asyncio
from contextlib import closing
from datetime import datetime
from pathlib import Path
import sqlite3
from unittest.mock import AsyncMock, Mock

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from src.api import channels, downloads, subtitle
from src.core.config_manager import get_config_manager
from src.core.download_queue import DownloadQueue
from src.main import app
from src.models import database
from src.models.download import DownloadTask


@pytest.fixture
async def sessions(tmp_path, monkeypatch):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'tasks.db'}")
    factory = async_sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr(database, 'engine', engine)
    for module in (downloads, channels, database):
        monkeypatch.setattr(module, 'AsyncSessionLocal', factory)
    monkeypatch.setattr(downloads, 'download_queue', DownloadQueue(1))

    async def get_session():
        async with factory() as db:
            yield db

    monkeypatch.setitem(app.dependency_overrides, database.get_session, get_session)
    try:
        await database.init_database()
        yield factory
    finally:
        await engine.dispose()


def task(key, **values):
    return DownloadTask(task_id=key, url='https://example.test/' + key, **values)


async def test_paging_with_equal_timestamps_and_active_task(sessions, client):
    async with sessions() as db:
        db.add_all([task(str(i), created_at=datetime(2025, 1, 1),
                         status='downloading' if i == 0 else 'completed') for i in range(51)])
        await db.commit()
    path = '/api/v1/downloads/tasks'
    first = (await client.get(path)).json()
    last = (await client.get(path, params={'offset': 50})).json()
    active = (await client.get(path, params={'status': 'downloading'})).json()
    assert first['total'] == last['total'] == 51
    assert len(first['tasks']) == 50
    assert last['tasks'] == active['tasks']
    assert active['total'] == 1 and active['tasks'][0]['task_id'] == '0'


async def test_queue_releases_slot_after_read_error(sessions, monkeypatch):
    async with sessions() as db:
        db.add_all([task('first'), task('next')])
        await db.commit()
    queue = downloads.download_queue
    for key in ('first', 'next'):
        await queue.add_task(key)
    execute = AsyncMock()
    monkeypatch.setattr(downloads, '_execute_download', execute)
    monkeypatch.setattr(downloads, 'AsyncSessionLocal',
                        Mock(side_effect=[RuntimeError('read failed'), sessions(), sessions()]))
    await downloads._process_queue()
    await queue.running_tasks['next']
    assert execute.await_args.args[0] == 'next'
    assert queue.active_tasks == {'next'}
    async with sessions() as db:
        assert await db.scalar(select(DownloadTask.status).where(DownloadTask.task_id == 'first')) == 'failed'


async def test_worker_session_failure_cannot_block_next_download(sessions, monkeypatch):
    async with sessions() as db:
        db.add_all([task('first'), task('next')])
        await db.commit()
    queue = downloads.download_queue
    await queue.add_task('first')
    await queue.add_task('next')
    calls = 0

    def factory():
        nonlocal calls
        calls += 1
        if calls == 2:
            raise RuntimeError('worker session failed')
        return sessions()

    monkeypatch.setattr(downloads, 'AsyncSessionLocal', factory)
    monkeypatch.setattr(downloads.downloader, 'download_video', AsyncMock(return_value={'filename': 'ok.mp4'}))
    await downloads._process_queue()
    await asyncio.gather(queue.running_tasks['first'], return_exceptions=True)
    for _ in range(100):
        if not queue.active_tasks and queue.pending_queue.empty():
            break
        await asyncio.sleep(0.01)
    assert not queue.active_tasks and queue.pending_queue.empty()
    async with sessions() as db:
        assert list(await db.scalars(select(DownloadTask.status).order_by(DownloadTask.id))) == ['failed', 'completed']


@pytest.mark.parametrize('action', ['cancel', 'delete', 'channel_cancel'])
async def test_channel_worker_stops_and_late_progress_is_ignored(sessions, client, monkeypatch, action):
    key = 'channels_offline'
    async with sessions() as db:
        db.add(task(key, status='downloading', platform='weixin_channels'))
        await db.commit()
    worker = asyncio.create_task(asyncio.sleep(30))
    monkeypatch.setitem(channels._download_tasks, key, worker)
    monkeypatch.setattr(channels, '_downloader', Mock())
    path = '/api/v1/downloads/tasks/' + key
    try:
        assert (await client.post(path + '/pause')).status_code == 409
        if action == 'delete':
            assert (await client.delete(path)).status_code == 200
        elif action == 'channel_cancel':
            assert (await channels.cancel_download(channels.CancelDownloadRequest(task_id=key)))['success']
        else:
            assert (await client.post(path + '/cancel')).json()['status'] == 'success'
        assert worker.cancelled()
        channels._downloader.cancel_download.assert_called_once_with(key)
        await channels._update_download_task(key, status='downloading', progress=23)
        async with sessions() as db:
            row = await db.scalar(select(DownloadTask))
            if action == 'delete':
                assert row is None
            else:
                assert row.status == 'cancelled' and row.progress == 0
        if action == 'channel_cancel':
            assert (await channels.delete_download_task(key))['success']
    finally:
        worker.cancel()
        await asyncio.gather(worker, return_exceptions=True)


@pytest.mark.parametrize("enabled,translate,confirmed,available,targets", [
    (False, False, False, True, None),
    (True, False, False, True, []),
    (True, True, False, True, []),
    (True, True, True, True, ["zh"]),
    (True, True, True, False, None),
])
async def test_download_auto_subtitle_settings(
        sessions, tmp_path, monkeypatch, enabled, translate, confirmed, available, targets):
    from src.core.tool_manager import get_tool_manager
    from src.models.subtitle import SubtitleTask

    settings = get_config_manager().config["download"]
    monkeypatch.setitem(settings, "auto_subtitle", enabled)
    monkeypatch.setitem(settings, "auto_translate", translate)
    monkeypatch.setitem(settings, "online_translation_confirmed", confirmed)
    monkeypatch.setattr(subtitle, "AsyncSessionLocal", sessions)
    monkeypatch.setattr(get_tool_manager(), "check_ai_tools_status", AsyncMock(return_value={"installed": available}))
    worker = AsyncMock()
    monkeypatch.setattr(subtitle, "process_subtitle_task", worker)
    media = tmp_path / "clip.mp4"
    media.write_bytes(b"test")
    monkeypatch.setattr(downloads.downloader, "download_video", AsyncMock(return_value={"filename": media.name}))
    async with sessions() as db:
        db.add(task("auto", status="pending", title="sample", output_path=str(tmp_path)))
        await db.commit()
    await downloads._download_with_session("auto", downloads.DownloadRequest(url="https://example.test/clip"))
    async with sessions() as db:
        assert (await db.scalar(select(DownloadTask))).status == "completed"
        rows = (await db.scalars(select(SubtitleTask))).all()
        if targets is None:
            assert not rows
        else:
            assert len(rows) == 1
            assert rows[0].video_path == str(media)
            assert rows[0].target_languages == targets
            assert rows[0].formats == ["srt"]
            worker.assert_awaited_once()


async def test_disabled_history_survives_reopen_without_removing_older_tasks(
        sessions, client, tmp_path, monkeypatch):
    async with sessions() as db:
        db.add(task('old', status='completed'))
        await db.commit()
    monkeypatch.setitem(get_config_manager().config['advanced'], 'save_history', False)
    monkeypatch.setattr(downloads.downloader, 'get_video_info', AsyncMock(return_value={'title': 'private'}))
    started = asyncio.Event()
    finish = asyncio.Event()

    async def download(**kwargs):
        started.set()
        await finish.wait()
        return {'filename': 'test.mp4', 'filesize': 8}

    monkeypatch.setattr(downloads.downloader, 'download_video', download)
    result = await client.post('/api/v1/downloads/start', json={'url': 'https://example.test/private'})
    key = result.json()['task_id']
    await asyncio.wait_for(started.wait(), 5)
    worker = downloads.download_queue.running_tasks[key]
    finish.set()
    await asyncio.wait_for(worker, 5)
    with closing(sqlite3.connect(tmp_path / 'tasks.db')) as db:
        assert db.execute('SELECT task_id FROM download_tasks').fetchall() == [('old',)]


async def test_burn_uses_new_path_and_refuses_overwrite(tmp_path, monkeypatch):
    video = tmp_path / 'clip.mp4'
    sub = tmp_path / 'clip.srt'
    previous = tmp_path / 'clip_subtitled.mp4'
    previous.write_bytes(b'original')
    video.touch()
    sub.touch()
    process = Mock(returncode=0, communicate=AsyncMock(return_value=(b'', b'')))
    run = AsyncMock(return_value=process)
    monkeypatch.setattr(asyncio, 'create_subprocess_exec', run)
    monkeypatch.setattr('src.core.tool_manager.get_tool_manager',
                        Mock(return_value=Mock(get_ffmpeg_path=lambda: 'ffmpeg')))
    result = await subtitle.burn_subtitle_to_video(subtitle.BurnSubtitleRequest(
        video_path=str(video), subtitle_path=str(sub)))
    assert Path(result['output_path']) == tmp_path / 'clip_subtitled (1).mp4'
    assert run.await_args.args[-2:] == ('-n', result['output_path'])
    assert run.await_args.kwargs['cwd'] == str(sub.parent)
    assert str(sub) not in run.await_args.args[run.await_args.args.index('-filter_complex') + 1]
    assert '-y' not in run.await_args.args
    assert previous.read_bytes() == b'original'
