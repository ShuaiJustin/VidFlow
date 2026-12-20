import { createContext, useContext, useState, useEffect, useRef, ReactNode } from 'react';
import { subscribeSharedWebSocket } from './SharedWebSocket';

interface InstallProgress {
  [toolId: string]: {
    progress: number;
    message: string;
    installing: boolean;
    failed?: boolean;
    replayed?: boolean;
  };
}

interface InstallProgressContextType {
  installProgress: InstallProgress;
  setToolProgress: (toolId: string, progress: number, message: string) => void;
  setToolInstalling: (toolId: string, installing: boolean) => void;
  clearToolProgress: (toolId: string) => void;
}

const InstallProgressContext = createContext<InstallProgressContextType | undefined>(undefined);

export function InstallProgressProvider({ children }: { children: ReactNode }) {
  const [installProgress, setInstallProgress] = useState<InstallProgress>({});
  const isMountedRef = useRef(true);

  // WebSocket 连接（共享通道）
  useEffect(() => {
    isMountedRef.current = true;

    const unsubscribe = subscribeSharedWebSocket((data) => {
      if (!isMountedRef.current) return;

      const failed = data?.type === 'tool_install_error';
      if (!failed && data?.type !== 'tool_install_progress') return;
      const toolId = data.tool_id;
      const progress = failed ? 100 : data.progress;
      const entry = {
        progress,
        failed,
        replayed: Boolean(data.replayed),
        message: failed ? (data.error || '安装失败') : data.message,
        installing: progress < 100,
      };
      setInstallProgress(prev => ({ ...prev, [toolId]: entry }));
      if (!entry.installing) {
        setTimeout(() => {
          if (!isMountedRef.current) return;
          setInstallProgress(prev => {
            // 新一次操作已经开始时，旧的清理定时器不应抹掉新进度。
            if (prev[toolId] !== entry) return prev;
            const next = { ...prev };
            delete next[toolId];
            return next;
          });
        }, 3000);
      }
    });

    return () => {
      isMountedRef.current = false;
      unsubscribe();
    };
  }, []);

  const setToolProgress = (toolId: string, progress: number, message: string) => {
    setInstallProgress(prev => ({
      ...prev,
      [toolId]: {
        progress,
        message,
        installing: progress < 100
      }
    }));
  };

  const setToolInstalling = (toolId: string, installing: boolean) => {
    setInstallProgress(prev => ({
      ...prev,
      [toolId]: {
        ...prev[toolId],
        installing
      }
    }));
  };

  const clearToolProgress = (toolId: string) => {
    setInstallProgress(prev => {
      const newProgress = { ...prev };
      delete newProgress[toolId];
      return newProgress;
    });
  };

  return (
    <InstallProgressContext.Provider
      value={{
        installProgress,
        setToolProgress,
        setToolInstalling,
        clearToolProgress
      }}
    >
      {children}
    </InstallProgressContext.Provider>
  );
}

export function useInstallProgress() {
  const context = useContext(InstallProgressContext);
  if (context === undefined) {
    throw new Error('useInstallProgress must be used within an InstallProgressProvider');
  }
  return context;
}
