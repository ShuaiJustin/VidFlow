import { useState, useEffect, useRef, useCallback } from 'react';
import { invoke } from './TauriIntegration';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Badge } from './ui/badge';
import { ScrollArea } from './ui/scroll-area';
import { Separator } from './ui/separator';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './ui/alert-dialog';
import { toast } from 'sonner';
import {
  FileText,
  RefreshCw,
  Trash2,
  Download,
  Search,
  Pause,
  Play,
  AlertCircle,
  AlertTriangle,
  Info,
  Bug,
  FolderOpen
} from 'lucide-react';

interface LogEntry {
  timestamp: string;
  level: string;
  logger: string;
  message: string;
  line_number: number;
}

interface LogStats {
  total_lines: number;
  error_count: number;
  warning_count: number;
  info_count: number;
  debug_count: number;
  file_size: number;
  last_modified: string;
}

const PAGE_SIZE = 200;

export function LogViewer() {
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [stats, setStats] = useState<LogStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [levelFilter, setLevelFilter] = useState<string>('ALL');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [showClearDialog, setShowClearDialog] = useState(false);
  const [page, setPage] = useState(0);
  const [hasNext, setHasNext] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [clearing, setClearing] = useState(false);
  const requestId = useRef(0);
  const busy = useRef(false);
  const firstLine = useRef<number>();
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout>>();

  // 搜索防抖：输入停止 400ms 后才触发查询
  useEffect(() => {
    debounceTimerRef.current = setTimeout(() => {
      setDebouncedSearch(searchQuery);
      setPage(0);
    }, 400);
    return () => clearTimeout(debounceTimerRef.current);
  }, [searchQuery]);

  // 切换日志级别过滤
  const handleLevelChange = (newLevel: string) => {
    setLevelFilter(newLevel);
    setPage(0);
  };

  const refresh = useCallback(async () => {
    if (clearing) return;
    const id = ++requestId.current;
    busy.current = true;
    setLoading(true);
    try {
      const [items, summary] = await Promise.all([
        invoke('get_logs', {
          limit: PAGE_SIZE + 1, offset: page * PAGE_SIZE,
          through_line: page > 0 ? firstLine.current : undefined,
          level: levelFilter === 'ALL' ? undefined : levelFilter,
          search: debouncedSearch.trim() || undefined,
        }),
        invoke('get_log_stats'),
      ]);
      if (id !== requestId.current) return;
      if (!Array.isArray(items) || !summary) throw new Error('日志响应无效');
      if (!page) firstLine.current = items[0]?.line_number;
      setLogs(items.slice(0, PAGE_SIZE));
      setHasNext(items.length > PAGE_SIZE);
      setStats(summary);
      setLoadError(false);
    } catch {
      if (id === requestId.current) setLoadError(true);
    } finally {
      if (id === requestId.current) {
        busy.current = false;
        setLoading(false);
      }
    }
  }, [levelFilter, debouncedSearch, page, clearing]);

  useEffect(() => {
    setLogs([]);
    setHasNext(false);
    void refresh();
    return () => { requestId.current++; };
  }, [refresh]);

  useEffect(() => {
    if (!autoRefresh || clearing || page !== 0) return;
    const tick = () => {
      if (!document.hidden && !busy.current) void refresh();
    };
    const timer = setInterval(tick, 3000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [autoRefresh, clearing, page, refresh]);

  const toggleRefresh = () => {
    if (!autoRefresh || page > 0) {
      setAutoRefresh(true);
      if (page) setPage(0);
      else void refresh();
    } else {
      setAutoRefresh(false);
    }
  };

  // 打开清空确认对话框
  const handleClearClick = () => {
    setShowClearDialog(true);
  };

  // 确认清空日志
  const handleConfirmClear = async () => {
    setShowClearDialog(false);
    requestId.current++;
    setClearing(true);
    try {
      const result = await invoke('clear_logs');
      if (!result?.success) throw new Error(result?.message || '清空失败');
      toast.success('日志已清空');
      setLogs([]);
      setStats(null);
      setPage(0);
    } catch (error) {
      toast.error('清空失败', {
        description: error instanceof Error ? error.message : '操作失败'
      });
    } finally {
      setClearing(false);
    }
  };

  // 下载日志
  const handleDownloadLogs = async () => {
    try {
      await invoke('download_logs');
      toast.success('已发起日志下载');
    } catch (error) {
      toast.error('下载失败', {
        description: error instanceof Error ? error.message : '下载失败'
      });
    }
  };

  // 打开日志目录
  const handleOpenLogFolder = async () => {
    try {
      const result = await invoke('get_log_path') as { success: boolean; path: string };
      if (!result?.path) throw new Error('无法获取日志目录');
      const opened = await invoke('open_folder', { path: result.path });
      if (!opened?.success) throw new Error('无法打开日志目录');
    } catch (error) {
      toast.error('打开失败', {
        description: error instanceof Error ? error.message : '无法打开日志目录'
      });
    }
  };

  // 获取级别样式
  const getLevelBadge = (level: string) => {
    switch (level) {
      case 'CRITICAL':
      case 'ERROR':
        return (
          <Badge variant="destructive" className="gap-1">
            <AlertCircle className="size-3" />
            {level}
          </Badge>
        );
      case 'WARNING':
        return (
          <Badge className="bg-yellow-500 gap-1">
            <AlertTriangle className="size-3" />
            WARNING
          </Badge>
        );
      case 'INFO':
        return (
          <Badge variant="default" className="gap-1">
            <Info className="size-3" />
            INFO
          </Badge>
        );
      case 'DEBUG':
        return (
          <Badge variant="outline" className="gap-1">
            <Bug className="size-3" />
            DEBUG
          </Badge>
        );
      default:
        return <Badge variant="secondary">{level}</Badge>;
    }
  };

  // 格式化文件大小
  const formatFileSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  return (
    <div className="space-y-6 p-6">
      {/* 页面标题和统计 */}
      <div>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h1 className="text-3xl font-bold flex items-center gap-2">
              <FileText className="size-8" />
              日志中心
            </h1>
            <p className="text-muted-foreground mt-1">
              查看和管理系统运行日志
            </p>
          </div>
        </div>

        {/* 统计卡片 */}
        {stats && (
          <div className="grid grid-cols-5 gap-4">
            <Card>
              <CardContent className="p-4">
                <div className="text-sm text-muted-foreground">总日志数</div>
                <div className="text-2xl font-bold">{stats.total_lines.toLocaleString()}</div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <div className="text-sm text-muted-foreground flex items-center gap-1">
                  <AlertCircle className="size-3" />
                  错误
                </div>
                <div className="text-2xl font-bold text-red-500">{stats.error_count}</div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <div className="text-sm text-muted-foreground flex items-center gap-1">
                  <AlertTriangle className="size-3" />
                  警告
                </div>
                <div className="text-2xl font-bold text-yellow-500">{stats.warning_count}</div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <div className="text-sm text-muted-foreground flex items-center gap-1">
                  <Info className="size-3" />
                  信息
                </div>
                <div className="text-2xl font-bold text-blue-500">{stats.info_count}</div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <div className="text-sm text-muted-foreground flex items-center gap-1">
                  <Bug className="size-3" />
                  调试
                </div>
                <div className="text-2xl font-bold text-gray-500">{stats.debug_count}</div>
              </CardContent>
            </Card>
          </div>
        )}
      </div>

      {/* 日志查看器 */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle>日志记录</CardTitle>
            <CardDescription>
              当前日志文件 · 每页 {PAGE_SIZE} 条 · {autoRefresh && page === 0 ? '自动刷新中' : '已暂停自动刷新'}
              {stats && ` · 文件大小: ${formatFileSize(stats.file_size)}`}
            </CardDescription>
          </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={toggleRefresh}
              >
                {autoRefresh && page === 0 ? (
                  <>
                    <Pause className="size-4 mr-2" />
                    暂停刷新
                  </>
                ) : (
                  <>
                    <Play className="size-4 mr-2" />
                    恢复刷新
                  </>
                )}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={refresh}
                disabled={loading || clearing}
              >
                <RefreshCw className={`size-4 mr-2 ${loading ? 'animate-spin' : ''}`} />
                刷新
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={handleOpenLogFolder}
              >
                <FolderOpen className="size-4 mr-2" />
                打开目录
              </Button>
              <Button
                variant="outline"
                size="sm"
                title="下载当前完整日志，分享前请检查隐私信息"
                onClick={handleDownloadLogs}
              >
                <Download className="size-4 mr-2" />
                下载
              </Button>
              <Button
                variant="destructive"
                size="sm"
                disabled={clearing}
                onClick={handleClearClick}
              >
                <Trash2 className="size-4 mr-2" />
                清空
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* 过滤和搜索 */}
          <div className="flex flex-wrap gap-4">
            <div className="min-w-48 flex-1">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                <Input
                  placeholder="搜索日志内容或模块名..."
                  aria-label="搜索日志"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-10"
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant={levelFilter === 'ALL' ? 'default' : 'outline'}
                size="sm"
                onClick={() => handleLevelChange('ALL')}
              >
                全部
              </Button>
              <Button
                variant={levelFilter === 'ERROR' ? 'destructive' : 'outline'}
                size="sm"
                onClick={() => handleLevelChange('ERROR')}
              >
                <AlertCircle className="size-3 mr-1" />
                错误
              </Button>
              <Button
                variant={levelFilter === 'WARNING' ? 'default' : 'outline'}
                size="sm"
                onClick={() => handleLevelChange('WARNING')}
                className={levelFilter === 'WARNING' ? 'bg-yellow-500 hover:bg-yellow-600' : ''}
              >
                <AlertTriangle className="size-3 mr-1" />
                警告
              </Button>
              <Button
                variant={levelFilter === 'INFO' ? 'default' : 'outline'}
                size="sm"
                onClick={() => handleLevelChange('INFO')}
              >
                <Info className="size-3 mr-1" />
                信息
              </Button>
              <Button
                variant={levelFilter === 'DEBUG' ? 'default' : 'outline'}
                size="sm"
                onClick={() => handleLevelChange('DEBUG')}
              >
                <Bug className="size-3 mr-1" />
                调试
              </Button>
            </div>
          </div>

          <Separator />

          {loadError && <p role="alert" className="text-sm text-destructive">日志刷新失败，请重试。已显示的内容可能不是最新记录。</p>}
          {/* 日志列表 */}
          <ScrollArea className="h-[500px] w-full rounded-md border" key={JSON.stringify([page, levelFilter, debouncedSearch])}>
            <div className="p-4 space-y-2 font-mono text-sm select-text">
              {logs.length === 0 ? (
                <div className="text-center py-12 text-muted-foreground">
                  <FileText className="size-12 mx-auto mb-4 opacity-20" />
                  {loading || clearing ? <p>正在加载日志…</p> : loadError ? <p>无法读取日志</p> : page > 0 ? <p>此页已无记录，请返回上一页</p> : levelFilter !== 'ALL' && !debouncedSearch ? (
                    <>
                      <p className="font-medium">暂无 {levelFilter} 级别的日志</p>
                      <p className="text-xs mt-2">点击"全部"查看所有日志</p>
                    </>
                  ) : searchQuery ? (
                    <>
                      <p className="font-medium">未找到匹配的日志</p>
                      <p className="text-xs mt-2">尝试修改搜索关键词</p>
                    </>
                  ) : (
                  <p>暂无日志记录</p>
                  )}
                </div>
              ) : (
                logs.map((log, index) => (
                  <div
                    key={`${log.line_number}-${index}`}
                    className={`p-2 rounded hover:bg-muted/50 transition-colors cursor-text ${
                      ['ERROR', 'CRITICAL'].includes(log.level) ? 'bg-red-50 dark:bg-red-950/20' :
                      log.level === 'WARNING' ? 'bg-yellow-50 dark:bg-yellow-950/20' :
                      ''
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <span className="text-muted-foreground text-xs mt-0.5 w-32 flex-shrink-0 select-text">
                        {log.timestamp}
                      </span>
                      {getLevelBadge(log.level)}
                      <span className="text-muted-foreground text-xs mt-0.5 w-32 flex-shrink-0 truncate select-text">
                        {log.logger}
                      </span>
                      <span className="min-w-0 flex-1 break-all select-text whitespace-pre-wrap">{log.message}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </ScrollArea>

          {(logs.length > 0 || page > 0) && (
            <div className="flex items-center justify-center gap-3 text-sm text-muted-foreground">
              <Button variant="outline" size="sm" disabled={loading || page === 0} onClick={() => setPage(page - 1)}>上一页</Button>
              第 {page + 1} 页 · 本页 {logs.length} 条
              <Button variant="outline" size="sm" disabled={loading || !hasNext} onClick={() => setPage(page + 1)}>下一页</Button>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 清空确认对话框 */}
      <AlertDialog open={showClearDialog} onOpenChange={setShowClearDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认清空日志</AlertDialogTitle>
            <AlertDialogDescription>
              确定要清空当前日志文件吗？历史归档不受影响，此操作不可撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={handleConfirmClear} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              确定
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
