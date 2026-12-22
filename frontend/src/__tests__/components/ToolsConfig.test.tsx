import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ToolsConfig } from '../../components/ToolsConfig';

vi.mock('../../components/TauriIntegration', () => ({ getApiBaseUrl: () => 'http://localhost' }));
vi.mock('../../contexts/InstallProgressContext', () => ({
  useInstallProgress: () => ({ installProgress: {}, clearToolProgress: vi.fn() }),
}));

let fail = false;
beforeEach(() => {
  fail = false;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (fail) return new Response('{}', { status: 503 });
    const data = new URL(url).pathname.endsWith('/tools/status') ? [
      { id: 'ytdlp', name: 'yt-dlp', installed: true, bundled: false, can_restore: true, version: '1' },
      { id: 'playwright', name: 'Playwright', installed: false },
    ] : new URL(url).pathname.endsWith('/ai/status') ? { installed: false } : url.endsWith('/install/ytdlp')
      ? { success: true, updated: true } : { success: true, already_installed: true };
    return new Response(JSON.stringify(data));
  }));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('tools panel', () => {
  it('finishes synchronous tool updates and already installed responses without waiting for a websocket', async () => {
    render(<ToolsConfig />);
    fireEvent.click(await screen.findByText('检查更新'));
    await waitFor(() => expect(screen.getByText('检查更新').closest('button')).toBeEnabled());
    expect(screen.getByText('恢复默认').closest('button')).toBeEnabled();
    fireEvent.click(screen.getByText('自动安装'));
    await waitFor(() => expect(screen.getByText('自动安装').closest('button')).toBeEnabled());
  });

  it('keeps fresh status when an earlier poll finishes late', async () => {
    let resolveOld!: (value: Response) => void;
    vi.mocked(fetch).mockImplementationOnce(() => new Promise<Response>(resolve => { resolveOld = resolve; }));
    render(<ToolsConfig />);
    fireEvent(document, new Event('visibilitychange'));
    expect(await screen.findByText('yt-dlp')).toBeVisible();
    await act(async () => { resolveOld(new Response('[]')); });
    expect(screen.getByText('yt-dlp')).toBeVisible();
  });

  it('distinguishes unavailable status from a missing installation and allows a refresh', async () => {
    fail = true;
    render(<ToolsConfig />);
    expect(await screen.findByText(/外部工具状态读取失败/)).toBeVisible();
    expect(screen.queryByText('未安装')).toBeNull();
    fail = false;
    fireEvent.click(screen.getByText('刷新状态'));
    expect(await screen.findByText('yt-dlp')).toBeInTheDocument();
    for (const path of ['tools/status', 'tools/ai/status']) {
      expect(fetch).toHaveBeenCalledWith(expect.stringContaining(`/${path}?force_refresh=true`), expect.anything());
    }
  });
});
