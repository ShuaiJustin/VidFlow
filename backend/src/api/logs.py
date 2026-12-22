"""
日志管理 API
"""
import os
import re
import asyncio
import threading
from collections import Counter
from functools import lru_cache
from datetime import datetime
from pathlib import Path
from fastapi import APIRouter, HTTPException, Query, Depends, Request, Header, status
from fastapi.responses import Response
from typing import List, NamedTuple, Optional
from pydantic import BaseModel
from src.core.config_manager import DATA_DIR

router = APIRouter(prefix="/api/v1/logs", tags=["logs"])

LOGS_DIR = DATA_DIR / "logs"
LOG_FILE = LOGS_DIR / "app.log"
_HEADER = re.compile(
    r"^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:[,.]\d+)?) - (.+?) - ([A-Z]+) - (.*)$"
)
_file_lock = threading.Lock()


class LogEntry(BaseModel):
    """日志条目"""
    timestamp: str
    level: str
    logger: str
    message: str
    line_number: int


class LogStats(BaseModel):
    """日志统计"""
    total_lines: int
    error_count: int
    warning_count: int
    info_count: int
    debug_count: int
    file_size: int
    last_modified: str


class _Record(NamedTuple):
    timestamp: str
    logger: str
    level: str
    message: str
    line_number: int


@lru_cache(maxsize=1)
def _snapshot(path: Path, inode: int, mtime_ns: int, size: int):
    """按文件标识缓存当前轮转文件，列表、检索和统计共用同一组记录。"""
    entries = []
    counts = Counter()
    with path.open("rb") as stream:
        content = stream.read(size).decode("utf-8", errors="replace")
    start = 0
    header = None
    message = []
    for number, line in enumerate(content.splitlines(), start=1):
        match = _HEADER.match(line)
        if match:
            if header:
                entries.append(_Record(*header, "\n".join(message), start))
            timestamp, name, level, first = match.groups()
            counts[level] += 1
            header = timestamp, name, level
            start = number
            message = [first]
        elif header:
            message.append(line)
    if header:
        entries.append(_Record(*header, "\n".join(message), start))
    stats = LogStats(
        total_lines=len(entries), error_count=counts["ERROR"] + counts["CRITICAL"],
        warning_count=counts["WARNING"], info_count=counts["INFO"], debug_count=counts["DEBUG"],
        file_size=size, last_modified=datetime.fromtimestamp(mtime_ns / 1e9).strftime("%Y-%m-%d %H:%M:%S"),
    )
    return entries, stats


def _read_snapshot():
    with _file_lock:
        try:
            stat = LOG_FILE.stat()
            return _snapshot(LOG_FILE, stat.st_ino, stat.st_mtime_ns, stat.st_size)
        except FileNotFoundError:
            return [], LogStats(total_lines=0, error_count=0, warning_count=0, info_count=0,
                                debug_count=0, file_size=0, last_modified="")


def _query(limit: int, offset: int, level: Optional[str], search: Optional[str], through_line: Optional[int] = None):
    entries, _ = _read_snapshot()
    keyword = (search or "").strip().casefold()
    levels = {"ERROR", "CRITICAL"} if level == "ERROR" else {level}
    result = []
    for entry in reversed(entries):
        if through_line is not None and entry.line_number > through_line:
            continue
        if level and entry.level not in levels:
            continue
        if keyword and keyword not in entry.message.casefold() and keyword not in entry.logger.casefold():
            continue
        if offset:
            offset -= 1
            continue
        result.append(LogEntry(**entry._asdict()))
        if len(result) == limit:
            break
    return result


def _extract_bearer_token(authorization: Optional[str]) -> Optional[str]:
    if not authorization:
        return None
    parts = authorization.split()
    if len(parts) == 2 and parts[0].lower() == "bearer":
        return parts[1]
    return None


async def verify_log_access(
    request: Request,
    api_key: Optional[str] = Query(default=None),
    x_api_key: Optional[str] = Header(default=None, alias="X-API-Key"),
    authorization: Optional[str] = Header(default=None),
):
    client_host = request.client.host if request.client else "127.0.0.1"
    if client_host in ("127.0.0.1", "::1"):
        return True

    expected_key = os.environ.get("VIDFLOW_LOG_API_KEY") or os.environ.get("LOG_API_KEY")
    provided_key = api_key or x_api_key or _extract_bearer_token(authorization)
    if expected_key and provided_key == expected_key:
        return True

    raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Unauthorized")


@router.get("/", response_model=List[LogEntry], dependencies=[Depends(verify_log_access)])
async def get_logs(
    limit: int = Query(default=100, ge=1, le=1000),
    level: Optional[str] = Query(default=None),
    search: Optional[str] = Query(default=None),
    offset: int = Query(default=0, ge=0),
    through_line: Optional[int] = Query(default=None, ge=1, description="翻页时固定首条记录，忽略后续追加"),
):
    """在当前日志文件内检索，按从新到旧的顺序分页。"""
    return await asyncio.to_thread(_query, limit, offset, level, search, through_line)


@router.get("/stats", response_model=LogStats, dependencies=[Depends(verify_log_access)])
async def get_log_stats():
    _, stats = await asyncio.to_thread(_read_snapshot)
    return stats


def _clear_file():
    with _file_lock:
        if LOG_FILE.exists():
            LOG_FILE.write_bytes(b"")
        _snapshot.cache_clear()


@router.delete("/clear", dependencies=[Depends(verify_log_access)])
async def clear_logs():
    await asyncio.to_thread(_clear_file)
    return {"success": True, "message": "当前日志已清空"}


@router.get("/download", dependencies=[Depends(verify_log_access)])
async def download_logs():
    # 导出固定快照，避免写入期间文件长度变化导致下载中断。
    try:
        content = await asyncio.to_thread(LOG_FILE.read_bytes)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="日志文件不存在")
    return Response(content, media_type="text/plain", headers={
        "Content-Disposition": 'attachment; filename="vidflow_logs_app.log"',
        "Cache-Control": "no-store",
    })


@router.get("/path", dependencies=[Depends(verify_log_access)])
async def get_log_path():
    return {"success": True, "path": str(LOGS_DIR), "file": str(LOG_FILE)}


@router.get("/tail", dependencies=[Depends(verify_log_access)])
async def tail_logs(lines: int = Query(default=50, ge=1, le=1000)):
    """保留尾部接口从旧到新的返回顺序。"""
    entries = await asyncio.to_thread(_query, lines, 0, None, None)
    return entries[::-1]
