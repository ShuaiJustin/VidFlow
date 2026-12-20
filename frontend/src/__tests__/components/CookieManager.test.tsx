import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../components/TauriIntegration', () => ({
  invoke: vi.fn(),
}));

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

import { invoke } from '../../components/TauriIntegration';
import CookieManager from '../../components/CookieManager';

const mockInvoke = vi.mocked(invoke);

describe('CookieManager managed browser recovery', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
    mockInvoke.mockReset();
    mockInvoke.mockImplementation(async (command: string) => {
      if (command === 'get_cookies_status') {
        return {
          status: 'success',
          platforms: [{
            platform: 'xinpianchang',
            name: '新片场',
            description: '新片场视频',
            configured: false,
            category: 'short_video',
          }],
        };
      }
      if (command === 'check_selenium_status') {
        return {
          status: 'success',
          data: {
            is_running: true,
            platform: 'xinpianchang',
            browser: 'chrome',
          },
        };
      }
      return {};
    });
  });

  function mockBrowserFlow(handlers: Record<string, () => unknown>) {
    mockInvoke.mockImplementation(async (command: string) => {
      if (command === 'get_cookies_status') {
        return { status: 'success', platforms: [{
          platform: 'douyin', name: '抖音', category: 'short_video', configured: false,
        }] };
      }
      if (handlers[command]) return handlers[command]();
      if (command === 'check_selenium_status') return { status: 'success', data: { is_running: false } };
      return { status: 'success', count: 1 };
    });
  }

  it.each(['NO_COOKIES_FOUND', 'BROWSER_DATA_UNAVAILABLE'])('falls back once on %s and keeps the selected browser', async error_code => {
    mockBrowserFlow({
      extract_cookies_from_browser: () => {
        throw Object.assign(new Error('未找到匹配目标平台的有效 Cookie'), { error_code });
      },
    });
    render(<CookieManager />);
    const selector = await screen.findByLabelText('选择浏览器');
    await screen.findByText('手动配置');
    fireEvent.change(selector, { target: { value: 'edge' } });
    fireEvent.click(screen.getByText('从Edge读取 Cookie（推荐）'));
    expect(await screen.findByText('完成登录')).toBeEnabled();
    expect(mockInvoke.mock.calls.filter(([name]) => name === 'start_cookie_browser'))
      .toEqual([['start_cookie_browser', { platform: 'douyin', browser: 'edge', target_url: undefined }]]);
    expect(selector).toBeDisabled();
    expect(screen.getByText('手动配置')).toBeDisabled();
    fireEvent.click(screen.getByText('取消'));
    await waitFor(() => expect(screen.queryByText('完成登录')).toBeNull());
    expect(mockInvoke).toHaveBeenCalledWith('close_cookie_browser', {});
    expect(selector).toBeEnabled();
  });

  it('does not start a login for a save error or a successful direct import', async () => {
    const update = vi.fn();
    mockBrowserFlow({
      extract_cookies_from_browser: vi.fn()
        .mockRejectedValueOnce(Object.assign(new Error('Cookie file not found'), { error_code: 'SAVE_FAILED' }))
        .mockResolvedValueOnce({ status: 'success', count: 1 }),
    });
    render(<CookieManager onCookieUpdate={update} />);
    fireEvent.click(await screen.findByText('从Chrome读取 Cookie（推荐）'));
    fireEvent.click(await screen.findByText('从Chrome读取 Cookie（推荐）'));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(mockInvoke.mock.calls.some(([name]) => name === 'start_cookie_browser')).toBe(false);
  });

  it('allows retry after startup failure and never opens an empty manual editor', async () => {
    mockBrowserFlow({ start_cookie_browser: vi.fn().mockRejectedValueOnce(new Error('启动超时'))
      .mockResolvedValueOnce({ status: 'success' }) });
    render(<CookieManager />);
    const start = '受控浏览器登录（自动获取）';
    fireEvent.click(await screen.findByText(start));
    await waitFor(() => expect(screen.getByText(start)).toBeEnabled());
    expect(document.getElementById('cookie-editor')).toBeNull();
    fireEvent.click(screen.getByText(start));
    expect(await screen.findByText('完成登录')).toBeEnabled();
  });

  it('recovers the running platform after a competing start', async () => {
    mockBrowserFlow({
      check_selenium_status: vi.fn().mockResolvedValueOnce({ data: { is_running: false } })
        .mockResolvedValue({ data: { is_running: true, platform: 'douyin', browser: 'firefox' } }),
      start_cookie_browser: () => { throw Object.assign(new Error('忙'), { error_code: 'BROWSER_ALREADY_RUNNING' }); },
    });
    render(<CookieManager />);
    fireEvent.click(await screen.findByText('受控浏览器登录（自动获取）'));
    expect(await screen.findByText('完成登录')).toBeEnabled();
    expect(screen.getByLabelText('选择浏览器')).toHaveValue('firefox');
  });

  it('keeps a retryable login and resets a dead session without switching to manual mode', async () => {
    mockBrowserFlow({
      extract_cookies: vi.fn()
        .mockRejectedValueOnce(Object.assign(new Error('等待登录'), { should_reset: false }))
        .mockRejectedValueOnce(Object.assign(new Error('窗口不存在'), { should_reset: true })),
    });
    render(<CookieManager />);
    fireEvent.click(await screen.findByText('受控浏览器登录（自动获取）'));
    fireEvent.click(await screen.findByText('完成登录'));
    fireEvent.click(await screen.findByText('完成登录'));
    await waitFor(() => expect(screen.queryByText('提取中...')).toBeNull());
    expect(screen.queryByText('完成登录')).toBeNull();
    expect(document.getElementById('cookie-editor')).toBeNull();
    expect(screen.getByText('受控浏览器登录（自动获取）')).toBeEnabled();
  });

  it('refreshes a saved cookie even if closing fails and lets the user retry closing only', async () => {
    const update = vi.fn();
    mockBrowserFlow({ close_cookie_browser: vi.fn().mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ status: 'success' }) });
    render(<CookieManager onCookieUpdate={update} />);
    fireEvent.click(await screen.findByText('受控浏览器登录（自动获取）'));
    fireEvent.click(await screen.findByText('完成登录'));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('完成登录')).toBeNull();
    fireEvent.click(await screen.findByText('重试关闭浏览器'));
    await waitFor(() => expect(screen.getByText('手动配置')).toBeEnabled());
    expect(mockInvoke.mock.calls.filter(([name]) => name === 'extract_cookies')).toHaveLength(1);
  });

  it('checks a closed window on focus and unlocks the browser controls', async () => {
    mockBrowserFlow({
      check_selenium_status: vi.fn().mockResolvedValueOnce({
        data: { is_running: true, platform: 'douyin', browser: 'edge' },
      }).mockResolvedValue({ data: { is_running: false } }),
    });
    render(<CookieManager />);
    expect(await screen.findByText('完成登录')).toBeEnabled();
    fireEvent.focus(window);
    await waitFor(() => expect(screen.getByLabelText('选择浏览器')).toBeEnabled());
    expect(screen.queryByText('完成登录')).toBeNull();
    expect(document.getElementById('cookie-editor')).toBeNull();
  });

  it('shows progress while a previous launch is pending and while cancelling', async () => {
    let resume!: (value: unknown) => void;
    const pending = new Promise(resolve => { resume = resolve; });
    let closed!: (value: unknown) => void;
    const closing = new Promise(resolve => { closed = resolve; });
    mockBrowserFlow({ check_selenium_status: () => pending, close_cookie_browser: () => closing });
    render(<CookieManager />);
    expect(await screen.findByText('受控浏览器登录（自动获取）')).toBeDisabled();
    expect(screen.getByText('正在检查受控浏览器状态…')).toBeInTheDocument();
    resume({ data: { is_running: true, platform: 'douyin', browser: 'edge' } });
    await screen.findByText('完成登录');
    fireEvent.click(screen.getByText('取消'));
    expect(screen.getByText('正在关闭浏览器…')).toBeInTheDocument();
    expect(screen.queryByText('提取中...')).toBeNull();
    closed({ status: 'success' });
    await waitFor(() => expect(screen.getByLabelText('选择浏览器')).toBeEnabled());
    expect(mockInvoke.mock.calls.some(([name]) => name === 'start_cookie_browser')).toBe(false);
  });

  it('keeps manual import available without offering unsupported browser actions', async () => {
    mockInvoke.mockImplementation(async (command: string) => command === 'get_cookies_status'
      ? { status: 'success', platforms: [{
        platform: 'vimeo', name: 'Vimeo', category: 'video_platform',
        configured: false, browser_supported: false,
      }] }
      : { status: 'success', data: { is_running: false } });

    render(<CookieManager targetPlatform="vimeo" />);
    expect(await screen.findByText('手动配置')).toBeInTheDocument();
    expect(screen.queryByText(/从Chrome读取 Cookie/)).not.toBeInTheDocument();
    expect(screen.queryByText('受控浏览器登录（自动获取）')).not.toBeInTheDocument();
  });

  it('restores an active managed login with its original browser', async () => {
    render(<CookieManager />);

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith('check_selenium_status', {});
    });

    expect(await screen.findByText('完成登录')).toBeInTheDocument();
    expect(screen.getByLabelText('选择浏览器')).toHaveValue('chrome');
    expect(screen.getByText(/登录 新片场/)).toBeInTheDocument();
  });

  it('starts a managed login when the selected browser has no matching cookie', async () => {
    mockInvoke.mockImplementation(async (command: string) => {
      if (command === 'get_cookies_status') {
        return {
          status: 'success',
          platforms: [{
            platform: 'xinpianchang',
            name: '新片场',
            description: '新片场视频',
            configured: false,
            category: 'short_video',
          }],
        };
      }
      if (command === 'check_selenium_status') {
        return { status: 'success', data: { is_running: false } };
      }
      if (command === 'extract_cookies_from_browser') {
        throw new Error('No matching cookie found');
      }
      if (command === 'start_cookie_browser') {
        return { status: 'success', navigation_ok: true };
      }
      return {};
    });

    render(<CookieManager targetUrl="https://www.xinpianchang.com/a13685467" />);

    const browserSelect = await screen.findByLabelText('选择浏览器');
    fireEvent.change(browserSelect, { target: { value: 'edge' } });
    fireEvent.click(await screen.findByText('从Edge读取 Cookie（推荐）'));

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith('start_cookie_browser', {
        platform: 'xinpianchang',
        browser: 'chrome',
        target_url: 'https://www.xinpianchang.com/a13685467',
      });
    });

    expect(await screen.findByText('完成登录')).toBeInTheDocument();
  });
});
