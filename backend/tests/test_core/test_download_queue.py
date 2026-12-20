"""
下载队列：暂停/取消信号与排队行为
"""
import pytest

from src.core.download_queue import DownloadQueue


@pytest.mark.asyncio
async def test_stop_checker_survives_complete_task():
    """取消后即使任务被清理，旧下载线程仍能看到停止信号"""
    queue = DownloadQueue(max_concurrent=1)
    await queue.add_task("a")
    assert await queue.start_next_task() == "a"
    should_stop = queue.stop_checker("a")
    assert should_stop() is False

    await queue.cancel_task("a")
    await queue.complete_task("a")
    assert should_stop() is True


@pytest.mark.asyncio
async def test_resumed_run_gets_fresh_stop_signal():
    """暂停后恢复：旧线程保持停止，新一次运行不受影响"""
    queue = DownloadQueue(max_concurrent=1)
    await queue.add_task("a")
    await queue.start_next_task()
    old_run = queue.stop_checker("a")

    await queue.pause_task("a")
    await queue.complete_task("a")
    await queue.resume_task("a")
    await queue.add_task("a")
    assert await queue.start_next_task() == "a"

    assert old_run() is True
    assert queue.stop_checker("a")() is False


@pytest.mark.asyncio
async def test_task_paused_while_queued_is_not_started():
    queue = DownloadQueue(max_concurrent=1)
    await queue.add_task("a")
    await queue.add_task("b")
    await queue.pause_task("a")

    assert await queue.start_next_task() == "b"
