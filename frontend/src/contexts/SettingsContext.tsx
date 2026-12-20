/**
 * 全局设置上下文 - 与后端配置同步
 */
import { createContext, useCallback, useContext, useState, useEffect, useRef, ReactNode } from 'react';
import { invoke } from '../components/TauriIntegration';
import { useBackend } from './BackendContext';

export interface Settings {
  downloadPath: string;
  defaultQuality: string;
  defaultFormat: string;
  maxConcurrentDownloads: number;
  autoSubtitle: boolean;
  autoTranslate: boolean;
  theme: string;
  language: string;
  notifications: boolean;
  autoUpdate: boolean;
  saveHistory: boolean;
}

const defaultSettings: Settings = {
  downloadPath: '',
  defaultQuality: '1080p',
  defaultFormat: 'mp4',
  maxConcurrentDownloads: 3,
  autoSubtitle: false,
  autoTranslate: false,
  theme: 'light',
  language: 'zh-CN',
  notifications: true,
  autoUpdate: true,
  saveHistory: true
};

interface SettingsContextType {
  settings: Settings;
  updateSettings: (newSettings: Partial<Settings>) => Promise<void>;
  resetSettings: () => Promise<void>;
  loading: boolean;
  writing: boolean;
  error: string | null;
  reload: () => Promise<void>;
  draft: Partial<Settings>;
  setDraft: React.Dispatch<React.SetStateAction<Partial<Settings>>>;
}

const SettingsContext = createContext<SettingsContextType>({
  settings: defaultSettings,
  updateSettings: async () => {},
  resetSettings: async () => {},
  loading: true,
  writing: false,
  error: null,
  reload: async () => {},
  draft: {},
  setDraft: () => {},
});

function readSettings(response: any): Settings {
  const config = response?.config;
  if (response?.status !== 'success' || !config?.download?.default_path || !config.app || !config.advanced) {
    throw new Error(response?.message || '配置响应不完整，请重新加载');
  }
  const { download, app, advanced } = config;
  return {
    downloadPath: download.default_path,
    defaultQuality: download.default_quality === '4k' ? '2160p' : download.default_quality || '1080p',
    defaultFormat: download.default_format || 'mp4',
    maxConcurrentDownloads: download.max_concurrent ?? 3,
    autoSubtitle: download.auto_subtitle ?? false,
    autoTranslate: download.auto_subtitle === true && download.auto_translate === true &&
      download.online_translation_confirmed === true,
    theme: app.theme || 'light',
    language: app.language || 'zh-CN',
    notifications: advanced.notifications !== false,
    autoUpdate: advanced.auto_update !== false,
    saveHistory: advanced.save_history !== false,
  };
}

export function SettingsProvider({ children }: { children: ReactNode }) {
  const { state: backend } = useBackend();
  const [settings, setSettings] = useState<Settings>({ ...defaultSettings, notifications: false });
  const [loading, setLoading] = useState(true);
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Partial<Settings>>({});
  const requestId = useRef(0);

  const reload = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    try {
      const loaded = readSettings(await invoke('get_config'));
      if (id !== requestId.current) return;
      setSettings(loaded);
      setError(null);
    } catch (err) {
      if (id === requestId.current) setError(err instanceof Error ? err.message : '读取设置失败');
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (backend.status === 'ready') void reload();
    else {
      setLoading(backend.status === 'initializing');
      setError('正在等待后端连接');
    }
    return () => { requestId.current++; };
  }, [backend.status, reload]);

  useEffect(() => {
    document.documentElement.lang = settings.language;
  }, [settings.language]);

  // 应用主题设置
  useEffect(() => {
    const root = document.documentElement;
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    let transitionTimeout: number | undefined;

    const withThemeTransition = (fn: () => void) => {
      root.classList.add('theme-transition');

      if (transitionTimeout !== undefined) {
        window.clearTimeout(transitionTimeout);
      }

      transitionTimeout = window.setTimeout(() => {
        root.classList.remove('theme-transition');
        transitionTimeout = undefined;
      }, 250);

      fn();
    };

    const applyTheme = () => {
      if (settings.theme === 'dark') {
        root.classList.add('dark');
        return;
      }
      if (settings.theme === 'light') {
        root.classList.remove('dark');
        return;
      }

      // auto 模式根据系统
      if (mediaQuery.matches) {
        root.classList.add('dark');
      } else {
        root.classList.remove('dark');
      }
    };

    const handleSystemThemeChange = () => {
      if (settings.theme === 'auto') {
        withThemeTransition(applyTheme);
      }
    };

    withThemeTransition(applyTheme);
    mediaQuery.addEventListener('change', handleSystemThemeChange);
    return () => {
      mediaQuery.removeEventListener('change', handleSystemThemeChange);
      if (transitionTimeout !== undefined) {
        window.clearTimeout(transitionTimeout);
      }
      root.classList.remove('theme-transition');
    };
  }, [settings.theme]);

  const save = async (command: 'update_config' | 'reset_config', updates?: object) => {
    const id = ++requestId.current;
    setWriting(true);
    try {
      const response = await invoke(command, updates ? { updates } : undefined);
      if (id !== requestId.current) throw new Error('连接状态已改变，请重新检查设置');
      setSettings(readSettings(response));
      setDraft({});
      setError(null);
    } finally {
      setWriting(false);
    }
  };

  // 仅发送实际修改过的字段，避免把旧值写回其他模块刚更新的配置。
  const updateSettings = async (changes: Partial<Settings>) => {
    const updates = {
      download: {
        default_path: changes.downloadPath?.trim(),
        default_quality: changes.defaultQuality,
        default_format: changes.defaultFormat,
        max_concurrent: changes.maxConcurrentDownloads,
        auto_subtitle: changes.autoSubtitle,
        auto_translate: changes.autoTranslate,
        online_translation_confirmed: changes.autoTranslate,
      },
      app: { theme: changes.theme, language: changes.language },
      advanced: {
        notifications: changes.notifications,
        auto_update: changes.autoUpdate,
        save_history: changes.saveHistory,
      },
    };
    await save('update_config', updates);
  };

  const resetSettings = () => save('reset_config');

  return (
    <SettingsContext.Provider value={{ settings, updateSettings, resetSettings, loading, writing, error, reload, draft, setDraft }}>
      {children}
    </SettingsContext.Provider>
  );
}

export function useSettings() {
  const context = useContext(SettingsContext);
  if (!context) {
    throw new Error('useSettings must be used within SettingsProvider');
  }
  return context;
}
