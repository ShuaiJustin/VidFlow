import { afterEach, describe, expect, it, vi } from 'vitest';
import { subscribeSharedWebSocket } from '../contexts/SharedWebSocket';
import { getApiBaseUrl } from '../components/TauriIntegration';

vi.mock('../components/TauriIntegration', () => ({ getApiBaseUrl: vi.fn(() => '') }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('shared progress socket', () => {
  it('uses the same origin for web installs when the API is relative', () => {
    const socket = vi.fn(() => ({ close: vi.fn() }));
    vi.stubGlobal('WebSocket', socket);
    const unsubscribe = subscribeSharedWebSocket(vi.fn());
    try {
      expect(socket).toHaveBeenCalledWith(window.location.origin.replace(/^http/, 'ws') + '/api/v1/system/ws');
    } finally {
      unsubscribe();
    }
  });

  it('waits for the desktop port without connecting to the frontend server', () => {
    vi.useFakeTimers();
    vi.stubGlobal('electron', { isElectron: true });
    const socket = vi.fn(() => ({ close: vi.fn() }));
    vi.stubGlobal('WebSocket', socket);
    const unsubscribe = subscribeSharedWebSocket(vi.fn());
    try {
      expect(socket).not.toHaveBeenCalled();
      vi.mocked(getApiBaseUrl).mockReturnValueOnce('http://127.0.0.1:34123');
      vi.advanceTimersByTime(1500);
      expect(socket).toHaveBeenCalledWith('ws://127.0.0.1:34123/api/v1/system/ws');
    } finally {
      unsubscribe();
    }
  });
});
