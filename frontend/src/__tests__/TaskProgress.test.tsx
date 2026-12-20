import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DownloadManager } from '../components/DownloadManager';
import { TaskProgressProvider, useTaskProgress } from '../contexts/TaskProgressContext';

const state = vi.hoisted(() => ({
  status: 'downloading', notifications: false, notify: vi.fn(), invoke: vi.fn(),
  onEvent: (_data: unknown) => {},
}));
vi.mock('../components/TauriIntegration', () => ({ invoke: state.invoke }));
vi.mock('../contexts/SettingsContext', () => ({
  useSettings: () => ({
    settings: { notifications: state.notifications, defaultQuality: 'best', defaultFormat: 'mp4' },
    loading: false,
  }),
}));
vi.mock('../contexts/SharedWebSocket', () => ({
  subscribeSharedWebSocket: (callback: typeof state.onEvent) => {
    state.onEvent = callback;
    return () => {};
  }, isSharedWebSocketConnected: () => false,
}));
vi.mock('../components/DownloadTaskCard', () => ({ DownloadTaskCard: () => null }));

const originalElectron = window.electron;
beforeEach(() => {
  state.notifications = false;
  state.status = 'downloading';
  state.notify.mockReset();
  state.invoke.mockReset().mockImplementation(async (cmd: string) => {
    if (cmd === 'get_video_info') return { title: 'Alpha video', platform: 'generic', formats: [], duration: 20 };
    if (cmd === 'get_download_tasks') return ['a', 'b'].map(id => ({
      task_id: id, title: id, status: state.status, progress: 25, downloaded_bytes: 250, total_bytes: 1000,
    }));
    return [];
  });
});
afterEach(() => {
  window.electron = originalElectron;
  vi.useRealTimers();
});

function Probe() {
  const { downloads, downloadError, refreshDownloads } = useTaskProgress();
  return <button onClick={refreshDownloads}>
    {downloads[0]?.downloaded}/{downloads[0]?.total} {downloadError ? 'error' : downloads[0]?.status}
  </button>;
}

it('discards the old preview and download action after editing the URL', async () => {
  render(<TaskProgressProvider><DownloadManager /></TaskProgressProvider>);
  const input = screen.getByPlaceholderText(/输入视频链接/);
  fireEvent.change(input, { target: { value: 'https://example.test/A' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  await screen.findByText('Alpha video');
  fireEvent.change(input, { target: { value: 'https://example.test/B' } });
  expect(screen.queryByText('Alpha video')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '开始下载' })).not.toBeInTheDocument();
});

it('keeps byte counts and the last successful list when a refresh fails', async () => {
  render(<TaskProgressProvider><Probe /></TaskProgressProvider>);
  const button = await screen.findByText('250/1000 downloading');
  state.invoke.mockRejectedValueOnce(new Error('offline'));
  fireEvent.click(button);
  await screen.findByText('250/1000 error');
  state.status = 'paused';
  fireEvent.click(button);
  await screen.findByText('250/1000 paused');
});

it.each([false, true])('honors notification preferences, initially enabled = %s', async enabled => {
  vi.useFakeTimers();
  window.electron = { isElectron: true, showNotification: state.notify } as unknown as Window['electron'];
  state.notifications = enabled;
  const view = render(<TaskProgressProvider><Probe /></TaskProgressProvider>);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  state.status = 'completed';
  await act(async () => { fireEvent.click(screen.getByText('250/1000 downloading')); });
  await act(async () => { await vi.advanceTimersByTimeAsync(10); });
  expect(state.notify).toHaveBeenCalledTimes(enabled ? 1 : 0);
  state.notifications = false;
  view.rerender(<TaskProgressProvider><Probe /></TaskProgressProvider>);
  await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
  expect(state.notify).toHaveBeenCalledTimes(enabled ? 1 : 0);
});

it.each([false, true])('notifies once even if private tasks disappear before polling, enabled = %s', async enabled => {
  vi.useFakeTimers();
  window.electron = { isElectron: true, showNotification: state.notify } as unknown as Window['electron'];
  state.notifications = enabled;
  render(<TaskProgressProvider><Probe /></TaskProgressProvider>);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  state.invoke.mockResolvedValue([]);
  await act(async () => {
    const message = { type: 'download_progress', task_id: 'a', title: 'a', status: 'completed' };
    state.onEvent(message);
    state.onEvent(message);
    fireEvent.click(screen.getByText('250/1000 downloading'));
    await vi.advanceTimersByTimeAsync(6000);
  });
  expect(state.notify).toHaveBeenCalledTimes(enabled ? 1 : 0);
});
