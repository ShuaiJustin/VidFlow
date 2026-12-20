import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SettingsProvider } from '../../contexts/SettingsContext';
import { SettingsPanel } from '../../components/SettingsPanel';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('../../contexts/BackendContext', () => ({ useBackend: () => ({ state: { status: 'ready' } }) }));
vi.mock('../../components/TauriIntegration', () => ({ invoke }));
vi.mock('../../components/ToolsConfig', () => ({ ToolsConfig: () => null }));
vi.mock('../../components/CookieManager', () => ({ CookieManager: () => null }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));

const response = {
  status: 'success',
  config: {
    download: { default_path: '/media', max_concurrent: 4 },
    app: { theme: 'dark', language: 'zh-CN' },
    advanced: { notifications: false },
  },
};

function panel(show = true) {
  return <SettingsProvider>{show && <SettingsPanel appVersion="1.2.3" />}</SettingsProvider>;
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  invoke.mockReset().mockResolvedValue(response);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('settings lifecycle', () => {
  it('keeps online translation opt-in and clears it when automatic subtitles are turned off', async () => {
    render(panel());
    await screen.findByDisplayValue('/media');
    const subtitles = screen.getByLabelText('下载完成后自动生成字幕');
    const translate = screen.getByLabelText('自动翻译字幕');
    expect(translate).toBeDisabled();
    fireEvent.click(subtitles);
    expect(translate).not.toBeChecked();
    fireEvent.click(translate);
    expect(translate).toBeChecked();
    fireEvent.click(subtitles);
    expect(translate).toBeDisabled();
    expect(translate).not.toBeChecked();
  });
  it('allows retry after a failed read and never saves placeholder defaults', async () => {
    invoke.mockRejectedValueOnce(new Error('offline'));
    render(panel());
    const retry = await screen.findByText('重新加载设置');
    expect(screen.getByText('重置').closest('button')).toBeDisabled();
    fireEvent.click(retry);
    expect(await screen.findByDisplayValue('/media')).toBeInTheDocument();
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('keeps the draft across navigation and failed saves, then uses the server result', async () => {
    const view = render(panel());
    const input = await screen.findByDisplayValue('/media');
    expect(input).not.toHaveAttribute('readonly');
    fireEvent.change(input, { target: { value: '/draft' } });
    view.rerender(panel(false));
    view.rerender(panel());
    expect(screen.getByDisplayValue('/draft')).toBeInTheDocument();
    const save = screen.getByText('保存设置').closest('button')!;
    invoke.mockResolvedValueOnce({ status: 'error', message: 'write failed' });
    fireEvent.click(save);
    await waitFor(() => expect(save).toBeEnabled());
    expect(screen.getByDisplayValue('/draft')).toBeInTheDocument();
    invoke.mockResolvedValueOnce({ ...response, config: {
      ...response.config, download: { default_path: '/normalized' }, app: { theme: 'light', language: 'en' },
    } });
    fireEvent.click(save);
    expect(await screen.findByDisplayValue('/normalized')).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('en');
    expect(screen.getByText('Save settings').closest('button')).toBeDisabled();
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });
});
