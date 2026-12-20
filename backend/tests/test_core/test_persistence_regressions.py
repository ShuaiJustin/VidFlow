"""Isolated SQLite and settings regression tests."""
import asyncio
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import sys
from unittest.mock import AsyncMock

import pytest
from sqlalchemy.ext.asyncio import create_async_engine

from src import main, models
from src.core.backup_manager import BackupManager
from src.core.config_manager import ConfigManager, get_config_manager
from src.models import database


def test_wal_snapshot_restore_and_emergency_backup(tmp_path):
    source = tmp_path / 'live.db'
    manager = BackupManager(source, tmp_path / 'snapshots')
    with closing(sqlite3.connect(source)) as live:
        live.execute('PRAGMA journal_mode=WAL')
        live.execute('CREATE TABLE download_tasks(id INTEGER, status TEXT, save_history INTEGER)')
        live.execute('PRAGMA wal_checkpoint(TRUNCATE)')
        rows = [(i, 'completed', 1) for i in range(51)]
        live.executemany('INSERT INTO download_tasks VALUES (?, ?, ?)', rows + [(99, 'pending', 0)])
        live.commit()
        snapshot = manager.create_backup()
        assert live.execute('SELECT count(*) FROM download_tasks').fetchone() == (52,)

    destination = tmp_path / 'restore.db'
    restore = BackupManager(destination, manager.backup_dir)
    with closing(sqlite3.connect(destination)) as db:
        db.execute('PRAGMA journal_mode=WAL')
        db.execute('CREATE TABLE original(id INTEGER)')
        db.execute('INSERT INTO original VALUES (123)')
        db.commit()
        assert restore.restore_backup(snapshot.name)
        assert db.execute('PRAGMA integrity_check').fetchone() == ('ok',)
        assert db.execute('SELECT * FROM download_tasks ORDER BY id').fetchall() == rows
    with closing(sqlite3.connect(next(tmp_path.glob('database_emergency_*.db')))) as backup:
        assert backup.execute('SELECT id FROM original').fetchone() == (123,)
    (manager.backup_dir / 'empty.db').touch()
    assert not restore.restore_backup('empty.db')
    with closing(sqlite3.connect(destination)) as db:
        assert db.execute('SELECT * FROM download_tasks ORDER BY id').fetchall() == rows


async def test_old_schema_migrates_and_health_recovers(tmp_path, client, monkeypatch):
    path = tmp_path / 'old.db'
    engine = create_async_engine(f'sqlite+aiosqlite:///{path}')
    monkeypatch.setattr(database, 'engine', engine)
    try:
        with closing(sqlite3.connect(path)) as db:
            db.execute('CREATE TABLE download_tasks(id INTEGER PRIMARY KEY, status TEXT)')
            db.execute("INSERT INTO download_tasks VALUES (1, 'completed')")
            db.commit()
        assert (await client.get('/health')).status_code == 503
        await database.init_database()
        await database.init_database()
        assert (await client.get('/health')).json()['backend'] == 'ready'
        with closing(sqlite3.connect(path)) as db:
            for key, status in enumerate(('completed', 'failed', 'cancelled', 'encrypted'), start=2):
                db.execute("INSERT INTO download_tasks VALUES (?, 'pending', 0)", (key,))
                db.execute("UPDATE download_tasks SET status = ? WHERE id = ?", (status, key))
            db.commit()
            assert db.execute('SELECT * FROM download_tasks').fetchall() == [(1, 'completed', 1)]
    finally:
        await engine.dispose()


async def test_startup_waits_for_database_and_propagates_failure(monkeypatch):
    started = asyncio.Event()
    finish = asyncio.Event()

    async def init():
        started.set()
        await finish.wait()
        raise RuntimeError('could not open database')

    monkeypatch.setattr(models, 'init_database', init)
    cleanup = AsyncMock()
    monkeypatch.setattr(main, 'cleanup_stale_tasks', cleanup)
    opening = asyncio.create_task(main.lifespan(main.app).__aenter__())
    await asyncio.wait_for(started.wait(), 5)
    assert not opening.done()
    finish.set()
    with pytest.raises(RuntimeError, match='could not open database'):
        await opening
    cleanup.assert_not_awaited()


async def test_config_replace_failure_never_commits_in_memory(client, monkeypatch, tmp_path):
    manager = ConfigManager(tmp_path / 'config.json')
    before = manager.get_all()
    monkeypatch.setattr('src.api.config.get_config_manager', lambda: manager)

    def reject(*args):
        raise PermissionError('read only')

    monkeypatch.setattr('src.core.config_manager.os.replace', reject)
    response = await client.post('/api/v1/config/update', json={'updates': {'advanced': {'notifications': False}}})
    assert response.status_code == 500
    assert manager.get_all() == before == ConfigManager(manager.config_file).get_all()
    assert list(tmp_path.iterdir()) == [manager.config_file]


def test_read_only_legacy_config_keeps_disabled_preferences(tmp_path, monkeypatch):
    config = tmp_path / 'legacy.json'
    config.write_text('{"advanced":{"notifications":false,"save_history":false}}', encoding='utf-8')

    def reject(*args):
        raise PermissionError('read only')

    monkeypatch.setattr('src.core.config_manager.os.replace', reject)
    manager = ConfigManager(config)
    assert manager.get('advanced.notifications') is False
    assert manager.get('advanced.save_history') is False


def test_config_and_database_are_outside_development_data():
    from src.core.downloaders.cookie_manager import get_cookie_base_dir
    from src.core.tool_manager import AI_PACKAGES_DIR

    assert get_cookie_base_dir().parent == database.DATA_DIR
    assert AI_PACKAGES_DIR.parent == database.DATA_DIR
    assert get_config_manager().config_file.parent == database.DATA_DIR
    assert not database.DATA_DIR.is_relative_to(Path(__file__).resolve().parents[2] / 'data')


def test_bundled_version_uses_packaged_metadata(monkeypatch, tmp_path):
    (tmp_path / 'package.json').write_text(json.dumps({'version': '9.8.7'}), encoding='utf-8')
    monkeypatch.setattr(sys, 'frozen', True, raising=False)
    monkeypatch.setattr(sys, '_MEIPASS', str(tmp_path), raising=False)
    assert main._app_version() == '9.8.7'
