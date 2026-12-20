import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TaskManager } from '../components/TaskManager';
import BurnSubtitle from '../components/BurnSubtitle';
import { BackendProvider, useBackend } from '../contexts/BackendContext';

const stub = vi.hoisted(() => ({
  invoke: vi.fn(),
  refresh: vi.fn(),
  downloads: ['Alpha', 'Beta', 'Gamma'].map((title, i) => ({
    task_id: title, title, url: 'https://example.test/' + title,
    created_at: '2026-12-0' + (5 - i) + 'T12:00:00', platform: 'example',
    status: 'completed', quality: 'best', filename: title + '.mp4', progress: 100,
  })),
}));
vi.mock('../components/TauriIntegration', () => ({ invoke: stub.invoke }));
vi.mock('../contexts/TaskProgressContext', () => ({
  useTaskProgress: () => ({
    downloads: stub.downloads, subtitleTasks: [], burnTasks: [],
    refreshBurns: stub.refresh, refreshAll: stub.refresh, refreshDownloads: stub.refresh,
  }),
}));
vi.mock('../components/TaskThumbnail', () => ({ TaskThumbnail: () => null }));

beforeEach(() => {
  stub.invoke.mockReset().mockResolvedValue({ file_deleted: true });
  stub.refresh.mockClear();
});
afterEach(() => { vi.useRealTimers(); });

it('only deletes the visible selection and names the target in the dialog', async () => {
  render(<TaskManager />);
  fireEvent.click(screen.getAllByRole('checkbox')[0]);
  fireEvent.change(screen.getByPlaceholderText(/搜索任务/), { target: { value: 'Beta' } });
  expect(screen.queryByText('批量删除')).not.toBeInTheDocument();
  expect(screen.getByRole('checkbox')).not.toBeChecked();
  fireEvent.click(screen.getByText('全选'));
  fireEvent.click(screen.getByText('批量删除'));
  const dialog = within(screen.getByRole('alertdialog'));
  expect(dialog.getByText('Beta')).toBeInTheDocument();
  expect(dialog.queryByText('Alpha')).not.toBeInTheDocument();
  fireEvent.click(dialog.getByRole('checkbox'));
  fireEvent.click(dialog.getByRole('button', { name: '删除' }));
  await waitFor(() => expect(stub.invoke).toHaveBeenCalledOnce());
  expect(stub.invoke).toHaveBeenCalledWith('delete_download_task', { task_id: 'Beta', delete_file: true });
});

it('continues a batch after one failure and keeps only the failed task selected', async () => {
  stub.invoke.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('busy'));
  render(<TaskManager />);
  fireEvent.click(screen.getByText('全选'));
  fireEvent.click(screen.getByText('批量删除'));
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '删除' }));
  await screen.findByText('已选择 1 项');
  expect(stub.invoke).toHaveBeenCalledTimes(3);
  expect(stub.refresh).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByText('批量删除'));
  expect(within(screen.getByRole('alertdialog')).getByText('Beta')).toBeInTheDocument();
});

it('replaces the automatic burn path when a different video is selected', async () => {
  stub.invoke.mockResolvedValueOnce('D:/videos/Alpha.mp4')
    .mockResolvedValueOnce('D:/videos/Beta.mp4').mockResolvedValueOnce('D:/videos/Beta.srt');
  render(<BurnSubtitle />);
  for (const title of ['Alpha', 'Beta']) {
    fireEvent.click(screen.getByRole('button', { name: '选择视频' }));
    await screen.findByText('D:/videos/' + title + '.mp4');
  }
  fireEvent.click(screen.getByRole('button', { name: '选择字幕' }));
  await screen.findByText('D:/videos/Beta.srt');
  fireEvent.click(screen.getByRole('button', { name: '开始烧录' }));
  expect(stub.invoke).toHaveBeenCalledWith('create_burn_subtitle_task', expect.objectContaining({
    video_path: 'D:/videos/Beta.mp4', output_path: 'D:/videos/Beta_subtitled.mp4',
  }));
});

it('checks health at mount and can recover from failed startup', async () => {
  vi.useFakeTimers();
  stub.invoke.mockResolvedValue({ status: 'unhealthy', backend: 'unavailable' });
  function Status() {
    const { state, retry } = useBackend();
    return <button onClick={retry}>{state.status}</button>;
  }
  render(<BackendProvider><Status /></BackendProvider>);
  expect(stub.invoke).toHaveBeenCalledWith('check_backend_health');
  await act(async () => { await vi.advanceTimersByTimeAsync(20000); });
  stub.invoke.mockResolvedValue({ status: 'healthy', backend: 'ready' });
  await act(async () => { fireEvent.click(screen.getByText('failed')); });
  expect(screen.getByText('ready')).toBeInTheDocument();
});
