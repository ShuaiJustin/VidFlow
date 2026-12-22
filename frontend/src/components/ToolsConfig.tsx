import { useState, useEffect, useCallback, useRef } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Button } from './ui/button';
import { Badge } from './ui/badge';
import { Progress } from './ui/progress';
import { toast } from 'sonner';
import {
  AlertCircle,
  Info,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  Zap
} from 'lucide-react';
import { Alert, AlertDescription } from './ui/alert';
import { getApiBaseUrl } from './TauriIntegration';
import { AIToolsCard } from './AIToolsCard';
import { useInstallProgress } from '../contexts/InstallProgressContext';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from './ui/alert-dialog';

interface ToolInfo {
  id: string;
  name: string;
  description: string;
  installed: boolean;
  version: string | null;
  path: string | null;
  required: boolean;
  official_url: string;
  compatible?: boolean;
  incompatible_reason?: string | null;
  can_restore?: boolean;
  engine_version?: string;
  updating?: boolean;
  bundled?: boolean;  // 是否为内置工具
}

interface GPUInstallGuide {
  title: string;
  description: string;
  benefits: string[];
  requirements: string[];
  steps: Array<{
    step: number;
    title: string;
    description: string;
    action: string;
  }>;
  manual_install: {
    title: string;
    command: string;
    note: string;
  };
}

interface GPUInfo {
  gpu_available: boolean;
  gpu_enabled: boolean;
  device_name?: string | null;
  cuda_version?: string | null;
  can_install: boolean;
  install_guide?: GPUInstallGuide | null;
  installing?: boolean;
}

interface ToolsConfigProps {
  active?: boolean;
}

export function ToolsConfig({ active = true }: ToolsConfigProps) {
  const [tools, setTools] = useState<ToolInfo[]>([]);
  const [gpuInfo, setGpuInfo] = useState<GPUInfo | null>(null);
  const [loading, setLoading] = useState(active);
  const [toolsError, setToolsError] = useState(false);
  const [aiError, setAIError] = useState(false);
  const [gpuError, setGPUError] = useState(false);
  const [installing, setInstalling] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);

  // 使用全局安装进度状态
  const { installProgress, clearToolProgress } = useInstallProgress();

  // AI 工具状态
  const [aiToolsStatus, setAiToolsStatus] = useState<{
    installed: boolean;
    faster_whisper: boolean;
    torch: boolean;
    version: string | null;
    device: string;
  } | null>(null);

  // AI 版本选择 - 从 localStorage 读取用户上次的选择
  const [aiVersion, setAiVersion] = useState<'cpu' | 'cuda'>(() => {
    try {
      const platform = window.electron?.platform;
      if (platform === 'darwin') return 'cpu';
      const saved = localStorage.getItem('vidflow_ai_version');
      return (saved === 'cuda' || saved === 'cpu') ? saved : 'cpu';
    } catch {
      return 'cpu';
    }
  });

  const [installingAI, setInstallingAI] = useState(false);
  const [uninstallingAI, setUninstallingAI] = useState(false);
  const [showUninstallConfirm, setShowUninstallConfirm] = useState(false);

  // 当用户更改 AI 版本时，保存到 localStorage
  const handleAIVersionChange = useCallback((version: 'cpu' | 'cuda') => {
    const platform = window.electron?.platform;
    const resolvedVersion = (platform === 'darwin' && version === 'cuda') ? 'cpu' : version;
    setAiVersion(resolvedVersion);
    try {
      localStorage.setItem('vidflow_ai_version', resolvedVersion);
    } catch (error) {
      console.error('Failed to save AI version to localStorage:', error);
    }
  }, []);

  // 较早的轮询响应不能覆盖安装后的状态。
  const toolsRequest = useRef(0);
  const fetchToolsStatus = useCallback(async (forceRefresh = false) => {
    const controller = new AbortController();
    const requestId = ++toolsRequest.current;
    const timeoutId = setTimeout(() => controller.abort(), 12000);

    try {
      const apiUrl = getApiBaseUrl();

      const response = await fetch(`${apiUrl}/api/v1/system/tools/status${forceRefresh ? '?force_refresh=true' : ''}`, {
        signal: controller.signal
      });

      if (!response.ok) throw new Error('tools status unavailable');
      const data = await response.json();
      if (!Array.isArray(data)) throw new Error('invalid tools status');
      if (requestId !== toolsRequest.current) return;
      setTools(data);
      setToolsError(false);
    } catch {
      if (requestId === toolsRequest.current) setToolsError(true);
    } finally {
      clearTimeout(timeoutId);
    }
  }, []);

  // 获取 GPU 状态
  const fetchGPUStatus = useCallback(async () => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);

    try {
      const apiUrl = getApiBaseUrl();
      const response = await fetch(`${apiUrl}/api/v1/system/gpu/status`, {
        signal: controller.signal
      });
      if (!response.ok) throw new Error('GPU status unavailable');
      const data = await response.json();
      setGpuInfo(data?.data ?? data);
      setGPUError(false);
    } catch {
      setGPUError(true);
    } finally {
      clearTimeout(timeoutId);
    }
  }, []);

  // 获取 AI 工具状态
  const fetchAIToolsStatus = useCallback(async (forceRefresh = false) => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 20000);

    try {
      const apiUrl = getApiBaseUrl();

      const response = await fetch(`${apiUrl}/api/v1/system/tools/ai/status${forceRefresh ? '?force_refresh=true' : ''}`, {
        signal: controller.signal
      });

      if (!response.ok) throw new Error('AI status unavailable');
      const data = await response.json();
      if (typeof data?.installed !== 'boolean') throw new Error('invalid AI status');
      setAiToolsStatus(data);
      setAIError(false);
    } catch {
      setAIError(true);
    } finally {
      clearTimeout(timeoutId);
    }
  }, []);

  const refreshAll = useCallback(async (forceRefresh = false) => {
    if (!active) return;
    setLoading(true);
    try {
      await Promise.all([fetchToolsStatus(forceRefresh), fetchGPUStatus(), fetchAIToolsStatus(forceRefresh)]);
    } finally {
      setLoading(false);
    }
  }, [active, fetchAIToolsStatus, fetchGPUStatus, fetchToolsStatus]);

  useEffect(() => {
    if (!active) return;
    void refreshAll();
    const refreshVisible = () => { if (!document.hidden) void refreshAll(); };
    const timer = setInterval(refreshVisible, 30000);
    document.addEventListener('visibilitychange', refreshVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshVisible);
    };
  }, [active, refreshAll]);

  // 后台任务的最终结果由服务端事件决定。不能根据错误文字猜测成功与否。
  const completed = useRef(new Set<string>());
  useEffect(() => {
    for (const id of ['ai-tools', 'ai-tools-uninstall', 'playwright']) {
      const result = installProgress[id];
      if (!result || result.installing) {
        completed.current.delete(id);
        continue;
      }
      if (completed.current.has(id)) continue;
      completed.current.add(id);
      if (id === 'ai-tools') setInstallingAI(false);
      if (id === 'ai-tools-uninstall') setUninstallingAI(false);
      if (id === 'playwright') setInstalling(current => current === id ? null : current);
      if (!result.replayed || installingAI || uninstallingAI || installing === id) {
        if (result.failed) toast.error(result.message || '工具操作失败');
        else toast.success(result.message || '工具操作完成');
      }
      void refreshAll();
    }
  }, [installProgress, refreshAll, installingAI, uninstallingAI, installing]);

  useEffect(() => {
    if (!uninstallingAI) return;
    const timer = setTimeout(() => toast.warning('卸载时间较长，请刷新状态查看进度'), 120000);
    return () => clearTimeout(timer);
  }, [uninstallingAI]);

  // 安装工具
  const handleInstall = async (toolId: string, toolName: string) => {
    clearToolProgress(toolId);
    setInstalling(toolId);
    try {
      const apiUrl = getApiBaseUrl();
      const endpoint = toolId === 'faster-whisper' ? 'whisper' : toolId;
      const response = await fetch(
        `${apiUrl}/api/v1/system/tools/install/${endpoint}`,
        { method: 'POST' }
      );

      const data = await response.json();
      if (!response.ok || data?.success !== true) throw new Error(data?.detail || data?.message || '安装失败');
      if (data.status === 'started') return;
      clearToolProgress(toolId);
      toast.success(data.message || `${toolName} 已就绪`);
      await fetchToolsStatus();
    } catch (error) {
      clearToolProgress(toolId);
      void fetchToolsStatus();
      toast.error(`${toolName} 操作失败`, {
        description: error instanceof Error ? error.message : '未知错误'
      });
    }
    setInstalling(null);
  };

  // 打开官网
  const handleOpenUrl = (url: string) => {
    if (window.electron?.openExternal) {
      void window.electron.openExternal(url).catch(() => toast.error('无法打开官网'));
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  // 恢复 yt-dlp 到内置版本
  const handleReset = async (toolId: string) => {
    if (toolId !== 'ytdlp') {
      toast.error('仅支持恢复 yt-dlp');
      return;
    }

    setRestoring(true);
    try {
      const apiUrl = getApiBaseUrl();
      const response = await fetch(
        `${apiUrl}/api/v1/system/tools/ytdlp/downloaded`,
        { method: 'DELETE' }
      );

      if (response.ok) {
        const result = await response.json();
        toast.success(result.message || '恢复成功');
        await fetchToolsStatus(); // 刷新状态
      } else {
        const error = await response.json();
        toast.error('恢复失败', {
          description: error.detail || '未知错误'
        });
      }
    } catch (error) {
      console.error('Reset failed:', error);
      toast.error('恢复失败', {
        description: error instanceof Error ? error.message : '未知错误'
      });
    } finally {
      setRestoring(false);
    }
  };

  // 安装 AI 工具
  const handleInstallAI = async () => {
    clearToolProgress('ai-tools');
    setInstallingAI(true);
    try {
      const apiUrl = getApiBaseUrl();
      const response = await fetch(
        `${apiUrl}/api/v1/system/tools/ai/install?version=${aiVersion}`,
        { method: 'POST' }
      );

      const data = await response.json();
      if (response.ok && data?.success === true) {
        toast.info('AI 工具安装已启动', {
          description: '安装将在后台进行，请耐心等待（约5-10分钟）'
        });
        // 不立即设置 setInstallingAI(false)，等待 WebSocket 进度更新
      } else {
        const error = data;
        setInstallingAI(false);
        toast.error('AI 工具安装失败', {
          description: error.detail || '请检查网络连接和 Python 版本'
        });
      }
    } catch (error) {
      console.error('Install AI tools failed:', error);
      setInstallingAI(false);
      toast.error('安装失败', {
        description: error instanceof Error ? error.message : '未知错误'
      });
    }
  };

  // 卸载 AI 工具
  const handleUninstallAI = () => {
    setShowUninstallConfirm(true);
  };

  const confirmUninstallAI = async () => {
    setShowUninstallConfirm(false);
    clearToolProgress('ai-tools-uninstall');
    setUninstallingAI(true);
    toast.info('正在卸载 AI 工具...', {
      description: '这可能需要 10-30 秒，请耐心等待',
      duration: 30000
    });
    try {
      const apiUrl = getApiBaseUrl();
      const response = await fetch(
        `${apiUrl}/api/v1/system/tools/ai/uninstall`,
        { method: 'POST' }
      );

      const result = await response.json();
      if (response.ok && result?.success === true) {
        toast.info('卸载已开始', {
          description: '请稍等，进度将实时更新'
        });
      } else {
        const error = result;
        toast.error('卸载失败', {
          description: error.detail
        });
        setUninstallingAI(false);
      }
    } catch (error) {
      console.error('Uninstall AI tools failed:', error);
      toast.error('卸载失败');
      setUninstallingAI(false);
    }
  };

  // 分组工具
  const externalTools = tools.filter(t => t.id === 'ffmpeg' || t.id === 'ytdlp' || t.id === 'playwright');

  // Loading 状态
  if (loading && !tools.length && !toolsError && !aiToolsStatus) {
    return (
      <div className="flex items-center justify-center p-8">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* 标题 */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold">工具配置</h2>
          <p className="text-muted-foreground mt-1">
            管理 VidFlow 依赖的外部工具
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void refreshAll(true);
            }}
            disabled={loading}
          >
            <RefreshCw className="w-4 h-4 mr-2" />
            刷新状态
          </Button>
        </div>
      </div>

      {toolsError && <p role="alert" className="text-sm text-destructive">外部工具状态读取失败，请刷新状态重试。</p>}
      {gpuError && <p role="alert" className="text-sm text-destructive">GPU 状态读取失败，请刷新状态重试。</p>}
      {/* AI 功能 */}
      <div className="space-y-4">
        <h3 className="text-lg font-semibold">AI 功能</h3>

        {/* AI 工具卡片（新的独立组件） */}
        {aiError ? <p role="alert" className="text-sm text-destructive">AI 工具状态读取失败，请刷新状态重试。</p>
          : !aiToolsStatus ? <p>正在检测 AI 工具…</p> : <AIToolsCard
          status={aiToolsStatus}
          version={aiVersion}
          installing={installingAI || !!installProgress['ai-tools']?.installing}
          uninstalling={uninstallingAI || !!installProgress['ai-tools-uninstall']?.installing}
          progress={installProgress['ai-tools']}
          uninstallProgress={installProgress['ai-tools-uninstall']}
          onVersionChange={handleAIVersionChange}
          onInstall={handleInstallAI}
          onUninstall={handleUninstallAI}
        />}

        {/* GPU 加速状态 */}
        {!gpuError && !aiError && gpuInfo && aiToolsStatus?.installed && (
          <GPUStatusCard gpuInfo={gpuInfo} onRefresh={fetchGPUStatus} />
        )}
      </div>

      {/* 外部工具 */}
      <div className="space-y-4">
        <h3 className="text-lg font-semibold">外部工具</h3>
        {!toolsError && externalTools.map((tool) => (
          <ToolCard
            key={tool.id}
            tool={tool}
            installing={installing === tool.id || !!tool.updating || !!installProgress[tool.id]?.installing}
            busy={!!installing || restoring}
            progress={installProgress[tool.id]}
            onInstall={() => handleInstall(tool.id, tool.name)}
            onReset={() => handleReset(tool.id)}
            onOpenUrl={() => handleOpenUrl(tool.official_url)}
          />
        ))}
      </div>

      {/* 卸载确认对话框 */}
      <AlertDialog open={showUninstallConfirm} onOpenChange={setShowUninstallConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认卸载 AI 工具</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>将删除以下组件：</p>
                <ul className="list-disc list-inside space-y-1">
                  <li>faster-whisper</li>
                  <li>PyTorch（torch、torchvision、torchaudio）</li>
                  <li>ctranslate2</li>
                  <li>onnxruntime</li>
                </ul>
                <p className="text-destructive">
                  此操作不可撤销，卸载后需要重新安装才能使用 AI 字幕功能。
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={uninstallingAI}>取消</AlertDialogCancel>
            <AlertDialogAction onClick={confirmUninstallAI} className="bg-destructive" disabled={uninstallingAI}>
              确认卸载
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// 工具卡片组件
function ToolCard({
  tool,
  installing,
  busy,
  progress,
  onInstall,
  onReset,
  onOpenUrl
}: {
  tool: ToolInfo;
  installing: boolean;
  busy: boolean;
  progress?: { progress: number; message: string };
  onInstall: () => void;
  onReset?: () => void;
  onOpenUrl: () => void;
}) {
  const getStatusIcon = () => {
    if (tool.bundled) {
      return <CheckCircle2 className="w-5 h-5 text-blue-500" />;
    }
    if (tool.installed) {
      return <CheckCircle2 className="w-5 h-5 text-green-500" />;
    }
    if (tool.required) {
      return <AlertCircle className="w-5 h-5 text-red-500" />;
    }
    return <Info className="w-5 h-5 text-blue-500" />;
  };

  const getStatusText = () => {
    if (tool.bundled) return '应用内置';
    if (tool.installed) return '已安装';
    return '未安装';
  };

  const getStatusBadge = () => {
    if (tool.bundled) {
      return <Badge variant="secondary" className="text-xs bg-blue-500/10 text-blue-600 border-blue-200">内置</Badge>;
    }
    if (tool.required) {
      return <Badge variant="destructive" className="text-xs">必需</Badge>;
    }
    return <Badge variant="secondary" className="text-xs">可选</Badge>;
  };

  const showInstallButton = !tool.installed && (tool.compatible !== false);
  const showIncompatibleWarning = tool.compatible === false;

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between">
          <div className="flex items-start gap-3 flex-1">
            {getStatusIcon()}
            <div className="flex-1">
              <div className="flex items-center gap-2">
                <CardTitle className="text-lg">{tool.name}</CardTitle>
                {getStatusBadge()}
              </div>
              <CardDescription className="mt-1">
                {tool.description}
              </CardDescription>
            </div>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={onOpenUrl}
            className="ml-2"
          >
            <ExternalLink className="w-4 h-4" />
            <span className="ml-1 text-xs">官网</span>
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {/* 状态信息 */}
        <div className="grid grid-cols-2 gap-4 text-sm">
          <div>
            <span className="text-muted-foreground">状态</span>
            <div className="font-medium mt-1">{getStatusText()}</div>
          </div>
          <div>
            <span className="text-muted-foreground">版本</span>
            <div className="font-medium mt-1">
              {tool.version || 'N/A'}
            </div>
          </div>
        </div>

        {/* 路径信息 */}
        {tool.path && (
          <div className="text-sm">
            <span className="text-muted-foreground">路径</span>
            <div className="font-mono text-xs mt-1 p-2 bg-muted rounded">
              {tool.path}
            </div>
          </div>
        )}

        {tool.id === 'ytdlp' && (
          <p className="text-sm text-muted-foreground">
            下载引擎版本 {tool.engine_version || '未知'}，检查更新仅更新命令行工具。
          </p>
        )}
        {tool.id === 'playwright' && (
          <p className="text-sm text-muted-foreground">用于浏览器自动化与部分平台的视频解析。</p>
        )}

        {/* 不兼容警告 */}
        {showIncompatibleWarning && tool.incompatible_reason && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>
              <span className="font-medium">兼容性问题</span>
              <br />
              {tool.incompatible_reason}
            </AlertDescription>
          </Alert>
        )}

        {/* 安装进度 */}
        {progress && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">{progress.message}</span>
              <span className="font-medium">{progress.progress.toFixed(1)}%</span>
            </div>
            <Progress value={progress.progress} className="h-2" />
          </div>
        )}

        {/* 操作按钮 */}
        <div className="flex flex-wrap gap-2">
          {/* FFmpeg 内置工具：不显示操作按钮 */}
          {tool.bundled && tool.id === 'ffmpeg' && (
            <p className="text-sm text-muted-foreground py-2">
              内置工具版本随应用更新而更新
            </p>
          )}

          {tool.id === 'ffmpeg' && tool.installed && !tool.bundled && (
            <Button
              onClick={onInstall}
              disabled={busy || installing}
              variant="outline"
              className="flex-1"
            >
              {installing ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  更新中...
                </>
              ) : (
                <>
                  <RefreshCw className="w-4 h-4 mr-2" />
                  检查更新
                </>
              )}
            </Button>
          )}

          {/* yt-dlp：无论是否内置，都提供检查更新；内置额外提供恢复默认 */}
          {tool.id === 'ytdlp' && tool.installed && (
            <>
              <Button
                onClick={onInstall}
                disabled={busy || installing}
                variant="outline"
                className="flex-1"
              >
                {installing ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    更新中...
                  </>
                ) : (
                  <>
                    <RefreshCw className="w-4 h-4 mr-2" />
                    检查更新
                  </>
                )}
              </Button>
              {tool.can_restore && (
                <Button
                  onClick={onReset}
                  disabled={busy || installing}
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground hover:text-foreground"
                >
                  恢复默认
                </Button>
              )}
            </>
          )}

          {/* 未安装工具：显示安装按钮 */}
          {!tool.bundled && !tool.installed && showInstallButton && (
            <Button
              onClick={onInstall}
              disabled={busy || installing}
              className="flex-1"
            >
              {installing ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  安装中...
                </>
              ) : (
                <>
                  <Download className="w-4 h-4 mr-2" />
                  自动安装
                </>
              )}
            </Button>
          )}

          {/* 查看说明按钮（所有非内置工具） */}
          {!tool.bundled && (
            <Button
              variant="outline"
              onClick={onOpenUrl}
              disabled={busy || installing}
            >
              查看说明
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

// GPU 加速状态卡片
function GPUStatusCard({ gpuInfo, onRefresh }: { gpuInfo: GPUInfo; onRefresh: () => void }) {
  const { installProgress, clearToolProgress } = useInstallProgress();
  const gpuProgress = installProgress['gpu'];

  const [showInstallConfirm, setShowInstallConfirm] = useState(false);
  const [startingInstall, setStartingInstall] = useState(false);
  const handledCompletionRef = useRef(false);

  const statusText = gpuInfo.gpu_enabled
    ? '已启用'
    : gpuInfo.gpu_available
      ? '未启用'
      : '未检测到 GPU';

  const isInstalling = Boolean(gpuProgress?.installing) || Boolean(gpuInfo.installing) || startingInstall;
  const canInstall = gpuInfo.can_install && !gpuInfo.gpu_enabled;

  useEffect(() => {
    if (!gpuProgress) return;

    if (gpuProgress.progress < 100) {
      handledCompletionRef.current = false;
      return;
    }

    if (handledCompletionRef.current) return;
    handledCompletionRef.current = true;
    setStartingInstall(false);

    const message = gpuProgress.message || 'GPU 加速包安装完成';
    if (gpuProgress.replayed && !startingInstall) return;
    if (gpuProgress.failed) {
      toast.error('GPU 加速包安装失败', { description: message });
    } else {
      toast.success(message);
    }

    setTimeout(() => {
      onRefresh();
    }, 1500);
  }, [gpuProgress, onRefresh, startingInstall]);

  const startInstall = async () => {
    clearToolProgress('gpu');
    handledCompletionRef.current = false;
    setShowInstallConfirm(false);
    setStartingInstall(true);

    try {
      const apiUrl = getApiBaseUrl();
      const response = await fetch(`${apiUrl}/api/v1/system/gpu/install`, { method: 'POST' });

      if (response.ok) {
        toast.info('GPU 加速包安装已启动', {
          description: '安装将在后台进行，请耐心等待（约5-10分钟，完成后需重启软件）'
        });

        setTimeout(() => {
          onRefresh();
        }, 800);
        return;
      }

      const error = await response.json();
      setStartingInstall(false);
      toast.error('启动 GPU 安装失败', {
        description: error?.detail || '请检查网络连接'
      });
    } catch (error) {
      setStartingInstall(false);
      toast.error('启动 GPU 安装失败', {
        description: error instanceof Error ? error.message : '未知错误'
      });
    }
  };

  const getStatusIcon = () => {
    if (gpuInfo.gpu_enabled) {
      return <Zap className="w-5 h-5 text-green-500" />;
    }
    if (gpuInfo.gpu_available) {
      return <AlertCircle className="w-5 h-5 text-yellow-500" />;
    }
    return <Info className="w-5 h-5 text-gray-500" />;
  };

  const getStatusBadge = () => {
    if (gpuInfo.gpu_enabled) {
      return <Badge className="text-xs bg-green-500/10 text-green-600 border-green-200">已启用</Badge>;
    }
    if (gpuInfo.gpu_available) {
      return <Badge variant="secondary" className="text-xs bg-yellow-500/10 text-yellow-600 border-yellow-200">未启用</Badge>;
    }
    return <Badge variant="secondary" className="text-xs">未启用</Badge>;
  };

  const shouldShowProgress = Boolean(gpuProgress) || isInstalling;
  const effectiveProgress =
    gpuProgress || (isInstalling ? { progress: 0, message: '正在安装 GPU 加速包...' } : null);

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between">
          <div className="flex items-start gap-3 flex-1">
            {getStatusIcon()}
            <div className="flex-1">
              <div className="flex items-center gap-2">
                <CardTitle className="text-lg">GPU 加速</CardTitle>
                {getStatusBadge()}
              </div>
              <CardDescription className="mt-1">
                AI 字幕处理加速
              </CardDescription>
            </div>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-4 text-sm">
          <div>
            <span className="text-muted-foreground">状态</span>
            <div className="font-medium mt-1">{statusText}</div>
          </div>
          <div>
            <span className="text-muted-foreground">GPU</span>
            <div className="font-medium mt-1">{gpuInfo.device_name || 'N/A'}</div>
          </div>
          {gpuInfo.cuda_version && (
            <div>
              <span className="text-muted-foreground">CUDA 版本</span>
              <div className="font-medium mt-1">{gpuInfo.cuda_version}</div>
            </div>
          )}
        </div>

        {shouldShowProgress && effectiveProgress && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">{effectiveProgress.message}</span>
              <span className="font-medium">{effectiveProgress.progress.toFixed(1)}%</span>
            </div>
            <Progress value={effectiveProgress.progress} className="h-2" />
          </div>
        )}

        {gpuInfo.gpu_enabled ? (
          <Alert className="border-green-200 bg-green-50/50">
            <CheckCircle2 className="h-4 w-4 text-green-600" />
            <AlertDescription className="text-green-900">
              GPU 加速已启用
            </AlertDescription>
          </Alert>
        ) : canInstall ? (
          <Alert className="border-yellow-200 bg-yellow-50/50">
            <AlertCircle className="h-4 w-4 text-yellow-600" />
            <AlertDescription className="text-yellow-900">
              {gpuInfo.install_guide?.description || '检测到 NVIDIA GPU，可安装 GPU 加速包提升速度'}
            </AlertDescription>
          </Alert>
        ) : (
          <Alert>
            <Info className="h-4 w-4" />
            <AlertDescription>
              未检测到可用的 GPU 加速环境
            </AlertDescription>
          </Alert>
        )}

        {canInstall && (
          <div className="flex gap-2">
            <Button
              onClick={() => setShowInstallConfirm(true)}
              disabled={isInstalling}
              className="flex-1"
            >
              {isInstalling ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  安装中...
                </>
              ) : (
                <>
                  <Download className="w-4 h-4 mr-2" />
                  安装 GPU 加速包
                </>
              )}
            </Button>
          </div>
        )}

        <AlertDialog open={showInstallConfirm} onOpenChange={setShowInstallConfirm}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>确认安装 GPU 加速包</AlertDialogTitle>
              <AlertDialogDescription>
                安装需要下载约 3GB 数据，耗时 5-10 分钟。安装完成后需要重启软件。
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={isInstalling}>取消</AlertDialogCancel>
              <AlertDialogAction onClick={startInstall} disabled={isInstalling}>
                确认安装
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </CardContent>
    </Card>
  );
}
