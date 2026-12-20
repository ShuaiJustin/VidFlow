import { describe, expect, it, vi } from 'vitest';
const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('axios', () => ({
  default: { create: () => ({
    get, post, defaults: {}, interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } },
  }) },
}));

import { invoke, CONTROLLED_BROWSER_START_TIMEOUT_MS } from '../../components/TauriIntegration';


it('fetches older tasks and propagates a failed page instead of returning an empty history', async () => {
  const first = Array.from({ length: 200 }, (_, i) => ({ task_id: String(i) }));
  const last = { task_id: 'oldest', status: 'downloading' };
  get.mockResolvedValueOnce({ data: { total: 201, tasks: first } })
    .mockResolvedValueOnce({ data: { total: 201, tasks: [last] } });
  expect(await invoke('get_download_tasks')).toEqual([...first, last]);
  expect(get).toHaveBeenLastCalledWith('/api/v1/downloads/tasks', { params: { offset: 200, limit: 200 } });
  get.mockResolvedValueOnce({ data: { total: 201, tasks: first } })
    .mockRejectedValueOnce(new Error('offline'));
  await expect(invoke('get_download_tasks')).rejects.toThrow('offline');
});

it('reports an already-finished task rather than claiming cancellation succeeded', async () => {
  get.mockRejectedValueOnce(new Error('offline'));
  await expect(invoke('channels_get_download_tasks')).rejects.toThrow('获取下载任务失败');
  post.mockResolvedValueOnce({ data: { status: 'warning', message: '任务已结束' } });
  await expect(invoke('cancel_download_task', { task_id: 'done' })).rejects.toThrow('任务已结束');
});

describe('controlled browser startup', () => {
  it.each(['extract_cookies_from_browser', 'start_cookie_browser', 'extract_cookies'])(
    'preserves the recovery fields from %s', async command => {
      post.mockResolvedValueOnce({ data: {
        status: 'error', error: '请重试', error_code: 'NO_COOKIES_FOUND', should_reset: false,
      } });
      await expect(invoke(command, { platform: 'douyin', browser: 'edge' })).rejects.toMatchObject({
        message: '请重试', error_code: 'NO_COOKIES_FOUND', should_reset: false,
      });
    },
  );

  it('waits longer than the backend WebDriver startup budget', () => {
    expect(CONTROLLED_BROWSER_START_TIMEOUT_MS).toBeGreaterThanOrEqual(210_000);
  });
});
