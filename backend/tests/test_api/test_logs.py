"""
测试日志API
"""
import pytest
from httpx import AsyncClient

@pytest.mark.asyncio
async def test_get_logs(client: AsyncClient):
    """测试获取日志列表"""
    response = await client.get("/api/v1/logs/")
    assert response.status_code == 200
    data = response.json()
    assert isinstance(data, list)

@pytest.mark.asyncio
async def test_get_logs_with_filter(client: AsyncClient):
    """测试带过滤的日志获取"""
    response = await client.get("/api/v1/logs/?level=ERROR&limit=10")
    assert response.status_code == 200
    data = response.json()
    assert isinstance(data, list)

@pytest.mark.asyncio
async def test_get_log_stats(client: AsyncClient):
    """测试获取日志统计"""
    response = await client.get("/api/v1/logs/stats")
    assert response.status_code == 200
    data = response.json()
    assert "total_lines" in data
    assert "error_count" in data
    assert "warning_count" in data
    assert "info_count" in data
    assert "file_size" in data

@pytest.mark.asyncio
async def test_tail_logs(client: AsyncClient):
    """测试获取最新日志"""
    response = await client.get("/api/v1/logs/tail?lines=20")
    assert response.status_code == 200
    data = response.json()
    assert isinstance(data, list)

@pytest.mark.asyncio
async def test_clear_logs(client: AsyncClient):
    """测试清空日志"""
    response = await client.delete("/api/v1/logs/clear")
    assert response.status_code == 200
    data = response.json()
    assert data["success"] is True

@pytest.fixture(autouse=True)
def isolated_log(tmp_path, monkeypatch):
    from src.api import logs
    monkeypatch.setattr(logs, "LOGS_DIR", tmp_path)
    monkeypatch.setattr(logs, "LOG_FILE", tmp_path / "app.log")
    return logs.LOG_FILE


def record(level, message):
    return f"2026-12-21 12:00:00,123 - example - {level} - {message}\n"


@pytest.mark.asyncio
async def test_counts_match_filters_and_multiline(client, isolated_log):
    isolated_log.write_text(record("INFO", "text - ERROR - sample") +
                            record("CRITICAL", "failure\n  traceback\n2026-12-21 12:00:00 detail") +
                            record("WARNING", "warning"), encoding="utf-8")
    stats = (await client.get("/api/v1/logs/stats")).json()
    assert (stats["total_lines"], stats["error_count"], stats["info_count"], stats["warning_count"]) == (3, 1, 1, 1)
    errors = (await client.get("/api/v1/logs/?level=ERROR")).json()
    assert len(errors) == 1 and errors[0]["level"] == "CRITICAL"
    assert errors[0]["message"].endswith("12:00:00 detail")
    assert (await client.get("/api/v1/logs/tail?lines=2")).json()[0] == errors[0]


@pytest.mark.asyncio
async def test_large_file_search_and_pagination(client, isolated_log):
    isolated_log.write_text(record("ERROR", "early\n  查找目标") + record("INFO", "x" * 1100) * 1100, encoding="utf-8")
    found = (await client.get("/api/v1/logs/", params={"search": "查找目标"})).json()
    assert len(found) == 1 and found[0]["line_number"] == 1
    assert (await client.get("/api/v1/logs/?offset=1100&limit=1")).json() == found
    assert (await client.get("/api/v1/logs/?offset=-1")).status_code == 422
    assert (await client.get("/api/v1/logs/tail?lines=0")).status_code == 422


@pytest.mark.asyncio
async def test_download_clear_and_new_writes(client, isolated_log):
    assert (await client.get("/api/v1/logs/download")).status_code == 404
    isolated_log.write_text(record("ERROR", "old"), encoding="utf-8")
    assert (await client.get("/api/v1/logs/download")).content == isolated_log.read_bytes()
    assert (await client.get("/api/v1/logs/stats")).json()["error_count"] == 1
    await client.delete("/api/v1/logs/clear")
    assert isolated_log.read_bytes() == b""
    assert (await client.get("/api/v1/logs/stats")).json()["total_lines"] == 0
    isolated_log.write_text(record("INFO", "new"), encoding="utf-8")
    assert (await client.get("/api/v1/logs/")).json()[0]["message"] == "new"


@pytest.mark.asyncio
async def test_pagination_ignores_records_appended_after_page_one(client, isolated_log):
    isolated_log.write_text(record("INFO", "older") + record("INFO", "newer"), encoding="utf-8")
    first = (await client.get("/api/v1/logs/?limit=1")).json()[0]
    with isolated_log.open("a", encoding="utf-8") as stream:
        stream.write(record("INFO", "latest"))
    second = await client.get("/api/v1/logs/", params={
        "limit": 1, "offset": 1, "through_line": first["line_number"],
    })
    assert second.json()[0]["message"] == "older"
    assert (await client.get("/api/v1/logs/?limit=1")).json()[0]["message"] == "latest"
