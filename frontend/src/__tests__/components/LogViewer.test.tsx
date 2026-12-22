import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { invoke } from '../../components/TauriIntegration';
import { LogViewer } from '../../components/LogViewer';

vi.mock('../../components/TauriIntegration', () => ({ invoke: vi.fn() }));
const call = vi.mocked(invoke);
const entry = (n: number) => ({
  message: 'record-' + n, line_number: n, timestamp: '12:30', logger: 'test', level: 'INFO',
});
const stats = { total_lines: 201, info_count: 201, debug_count: 0, error_count: 0, warning_count: 0, file_size: 1000 };
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('LogViewer', () => {
  beforeEach(() => {
    call.mockReset().mockImplementation(async (command, args) => {
      if (command === 'get_log_stats') return stats;
      if (command === 'get_logs') return args?.offset ? [entry(201)] : [entry(1)];
      if (command === 'get_log_path') return { success: true, path: 'fixture' };
      return { success: true };
    });
  });

  it('refreshes both list and counts on demand when paused, opens folder and exports', async () => {
    render(<LogViewer />);
    await screen.findByText('record-1');
    click('暂停刷新');
    call.mockClear();
    click('刷新');
    await waitFor(() => expect(call).toHaveBeenCalledWith('get_log_stats'));
    expect(call).toHaveBeenCalledWith('get_logs', expect.objectContaining({ offset: 0 }));
    click('打开目录');
    await waitFor(() => expect(call).toHaveBeenCalledWith('open_folder', { path: 'fixture' }));
    click('下载');
    expect(call).toHaveBeenCalledWith('download_logs');
  });

  it('shows older entries and returns to the first page on filter change', async () => {
    call.mockResolvedValueOnce(Array.from({ length: 201 }, (_, i) => entry(i + 1)));
    render(<LogViewer />);
    await screen.findByText('record-200');
    expect(screen.queryByText('record-201')).toBeNull();
    click('下一页');
    await screen.findByText('record-201');
    expect(call).toHaveBeenCalledWith('get_logs', expect.objectContaining({ offset: 200, through_line: 1 }));
    click('错误');
    await screen.findByText('record-1');
    expect(call).toHaveBeenCalledWith('get_logs', expect.objectContaining({ offset: 0, level: 'ERROR' }));
  });

  it('rejects stale results and reports failed refreshes without an empty-state message', async () => {
    let finish!: (items: unknown[]) => void;
    call.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    render(<LogViewer />);
    click('警告');
    await screen.findByText('record-1');
    await act(async () => finish([entry(2)]));
    expect(screen.queryByText('record-2')).toBeNull();
    call.mockRejectedValueOnce(new Error('offline'));
    click('刷新');
    await screen.findByRole('alert');
    expect(screen.getByText('record-1')).toBeVisible();
  });

  it('debounces keyword searches and resets pagination', async () => {
    render(<LogViewer />);
    await screen.findByText('record-1');
    fireEvent.change(screen.getByRole('textbox', { name: '搜索日志' }), { target: { value: '  failure ' } });
    await waitFor(() => expect(call).toHaveBeenCalledWith('get_logs',
      expect.objectContaining({ offset: 0, search: 'failure' })));
  });

  it('requires confirmation and reloads after clearing', async () => {
    render(<LogViewer />);
    await screen.findByText('record-1');
    click('清空');
    click('取消');
    expect(call).not.toHaveBeenCalledWith('clear_logs');
    click('清空');
    call.mockResolvedValueOnce({ success: true }).mockResolvedValueOnce([]);
    click('确定');
    await screen.findByText('暂无日志记录');
    expect(call).toHaveBeenCalledWith('clear_logs');
  });
});
