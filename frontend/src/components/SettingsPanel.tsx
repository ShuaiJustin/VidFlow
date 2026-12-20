import { useState, useEffect, useCallback, useRef } from 'react';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from './ui/alert-dialog';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Switch } from './ui/switch';
import { Slider } from './ui/slider';
import { Separator } from './ui/separator';
import { Badge } from './ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';
import { Progress } from './ui/progress';
import { toast } from 'sonner';
import { useSettings, Settings } from '../contexts/SettingsContext';
import { invoke } from './TauriIntegration';
import { ToolsConfig } from './ToolsConfig';
import { CookieManager } from './CookieManager';
import {
  FolderOpen,
  Save,
  RotateCcw,
  Download,
  Palette,
  Bell,
  Shield,
  Loader2,
  Settings as SettingsIcon,
  Sliders,
  Wrench,
  Cookie
} from 'lucide-react';

interface SettingsPanelProps {
  appVersion: string;
  targetCookiePlatform?: string | null;
  targetCookieUrl?: string | null;
  onCookiePlatformHandled?: () => void;
  onShowAbout?: () => void;
}

export function SettingsPanel({ appVersion, targetCookiePlatform, targetCookieUrl, onCookiePlatformHandled, onShowAbout }: SettingsPanelProps) {
  const { settings, updateSettings, resetSettings, loading, error, reload, draft, setDraft, writing } = useSettings();
  const localSettings = { ...settings, ...draft };
  const hasChanges = Object.keys(draft).length > 0;
  const disabled = loading || !!error || writing;
  const t = (zh: string, en: string) => settings.language === 'en' ? en : zh;
  const [confirmReset, setConfirmReset] = useState(false);
  const [storageInfo, setStorageInfo] = useState<any>(null);
  const [storageError, setStorageError] = useState(false);
  const storageRequest = useRef(0);
  const [clearingCache, setClearingCache] = useState(false);
  const [checkingAppUpdates, setCheckingAppUpdates] = useState(false);
  const [activeSettingsTab, setActiveSettingsTab] = useState('download');

  // 当有目标 Cookie 平台时，自动切换到 cookies 标签页
  useEffect(() => {
    if (targetCookiePlatform) {
      setActiveSettingsTab('cookies');
    }
  }, [targetCookiePlatform]);

  const validateLocalSettings = (value: Settings) => {
    if (!value.downloadPath || !value.downloadPath.trim()) {
      toast.error(t('下载保存路径不能为空', 'Enter a download folder'));
      return false;
    }

    if (!/^(?:[a-z]:[\\/]|\\\\|\/)/i.test(value.downloadPath.trim())) {
      toast.error(t('请输入下载文件夹的绝对路径', 'Enter an absolute folder path'));
      return false;
    }

    if (value.maxConcurrentDownloads < 1 || value.maxConcurrentDownloads > 10) {
      toast.error('最大并发下载数必须在 1-10 之间');
      return false;
    }

    return true;
  };

  // 显示关于信息
  const handleShowAbout = () => {
    if (onShowAbout) return onShowAbout();
    toast.info('关于 VidFlow', {
      description: `VidFlow v${appVersion}\nElectron + Python FastAPI`,
      duration: 5000
    });
  };

  const parseSizeToBytes = (value: string | undefined) => {
    if (!value) return 0;
    const trimmed = value.trim();
    const match = trimmed.match(/^([\d.]+)\s*([a-zA-Z]+)$/);
    if (!match) return 0;

    const num = Number.parseFloat(match[1]);
    if (Number.isNaN(num)) return 0;

    const unit = match[2].toUpperCase();
    const multipliers: Record<string, number> = {
      B: 1,
      KB: 1024,
      MB: 1024 ** 2,
      GB: 1024 ** 3,
      TB: 1024 ** 4,
    };

    return Math.round(num * (multipliers[unit] ?? 1));
  };

  const getStorageMetrics = () => {
    const databaseBytes = parseSizeToBytes(storageInfo?.database_size);
    const cacheBytes = parseSizeToBytes(storageInfo?.cache_size);
    const logsBytes = parseSizeToBytes(storageInfo?.logs_size);

    const computedTotalBytes = databaseBytes + cacheBytes + logsBytes;
    const totalBytes = Math.max(parseSizeToBytes(storageInfo?.total_size), computedTotalBytes);

    const pct = (bytes: number) => {
      if (totalBytes <= 0) return 0;
      return Math.min(100, Math.max(0, Math.round((bytes / totalBytes) * 100)));
    };

    return {
      totalBytes,
      databaseBytes,
      cacheBytes,
      logsBytes,
      databasePct: pct(databaseBytes),
      cachePct: pct(cacheBytes),
      logsPct: pct(logsBytes),
    };
  };

  // 获取存储信息
  const fetchStorageInfo = useCallback(async () => {
    const id = ++storageRequest.current;
    setStorageError(false);
    try {
      const info = await invoke('get_storage_info');
      if (id === storageRequest.current) setStorageInfo(info);
    } catch {
      if (id === storageRequest.current) {
        setStorageError(true);
        setStorageInfo(null);
      }
    }
  }, []);

  // 清理缓存
  const handleClearCache = async () => {
    setClearingCache(true);
    try {
      await invoke('clear_cache');
      toast.success('缓存已清理');
      await fetchStorageInfo(); // 刷新数据
    } catch (error) {
      toast.error('清理失败', {
        description: error instanceof Error ? error.message : '操作失败'
      });
    } finally {
      setClearingCache(false);
    }
  };

  const handleCheckForAppUpdates = async () => {
    if (!window.electron?.checkForUpdates) {
      toast.info('当前环境不支持应用更新检查', {
        description: '请使用 Electron 客户端以检查并准备桌面应用更新'
      });
      return;
    }

    setCheckingAppUpdates(true);
    toast.info('正在检查新版本...', {
      description: '正在检查 GitHub Releases，发现新版本后可选择下载'
    });

    try {
      const result = await window.electron.checkForUpdates();
      if (!result.success) {
        toast.error('检查新版本失败', {
          description: result.error || '未知错误'
        });
        return;
      }

      const updateInfo = result.data;
      if (!updateInfo) {
        toast.error('检查新版本失败', {
          description: '更新服务没有返回有效结果'
        });
        return;
      }

      if (updateInfo.unavailable) {
        toast.warning('更新服务暂时不可用', {
          description: '稍后会自动重试，你也可以晚点再检查'
        });
        return;
      }

      if (!updateInfo.has_update) {
        if (!updateInfo.status || updateInfo.status === 'up_to_date') toast.success('当前已是最新版本');
        else toast.info('暂无可用更新', { description: updateInfo.rollout_message || '当前发布尚未对本设备开放' });
      }
    } catch (error) {
      toast.error('检查新版本失败', {
        description: error instanceof Error ? error.message : '未知错误'
      });
    } finally {
      setCheckingAppUpdates(false);
    }
  };

  // 加载存储信息
  useEffect(() => {
    if (activeSettingsTab === 'advanced' && !loading) void fetchStorageInfo();
  }, [activeSettingsTab, loading, fetchStorageInfo]);

  // 更新本地设置
  const updateSetting = <K extends keyof Settings>(key: K, value: Settings[K]) => {
    if (disabled) return;
    setDraft(prev => {
      const next = { ...prev, [key]: value };
      if (key === 'autoSubtitle' && !value) next.autoTranslate = false;
      const audio = (format: string) => format === 'mp3' || format === 'm4a';
      if (key === 'defaultFormat') {
        if (audio(String(value))) next.defaultQuality = 'audio';
        else if (localSettings.defaultQuality === 'audio') next.defaultQuality = 'best';
      }
      if (key === 'defaultQuality') {
        if (value === 'audio' && !audio(localSettings.defaultFormat)) next.defaultFormat = 'mp3';
        if (value !== 'audio' && audio(localSettings.defaultFormat)) next.defaultFormat = 'mp4';
      }
      for (const field of Object.keys(next) as (keyof Settings)[]) {
        if (next[field] === settings[field]) delete next[field];
      }
      return next;
    });
  };

  // 保存设置
  const handleSave = async () => {
    try {
      if (!validateLocalSettings(localSettings)) {
        return;
      }

      const autoUpdateChanged = localSettings.autoUpdate !== settings.autoUpdate;

      await updateSettings(draft);
      toast.success(t('设置已保存', 'Settings saved'), {
        description: autoUpdateChanged
          ? '配置已保存。自动更新偏好会在下次启动应用时生效'
          : '您的配置已成功保存到后端并生效'
      });
    } catch (error) {
      toast.error('保存设置失败', {
        description: error instanceof Error ? error.message : '请检查后端连接'
      });
    }
  };

  // 重置设置
  const handleReset = async () => {
    try {
      await resetSettings();
      toast.info('设置已重置', {
        description: t('已恢复默认值，自动更新偏好下次启动生效', 'Defaults restored. Update preferences apply on next launch.')
      });
    } catch (error) {
      toast.error('重置设置失败', {
        description: error instanceof Error ? error.message : '请检查后端连接'
      });
    }
  };

  // 选择文件夹
  const handleSelectFolder = async () => {
    try {
      // 检查是否在 Electron 环境
      if (window.electron && window.electron.isElectron) {
        const folderPath = await window.electron.selectDirectory();
        if (folderPath) {
          updateSetting('downloadPath', folderPath);
          toast.success('文件夹已选择', {
            description: '请点击“保存设置”使其生效'
          });
        }
      } else {
        // 浏览器环境降级
        toast.info('选择文件夹', {
          description: '浏览器环境不支持文件夹选择，请使用 Electron 版本'
        });
      }
    } catch (error) {
      toast.error('选择文件夹失败', {
        description: error instanceof Error ? error.message : '未知错误'
      });
    }
  };

  return (
    <div className="h-full flex flex-col">
      {/* Header */}
      <div className="border-b px-6 py-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <SettingsIcon className="size-5" />
            <h2 className="text-xl font-semibold">{t('系统设置', 'Settings')}</h2>
          </div>
          <div className="flex items-center gap-3">
            {hasChanges && (
              <span className="text-sm text-muted-foreground flex items-center gap-2">
                <Bell className="size-4" />
                {t('有未保存的更改', 'Unsaved changes')}
              </span>
            )}
            <Button variant="outline" size="sm" onClick={() => setConfirmReset(true)} disabled={disabled}>
              <RotateCcw className="size-4 mr-2" />
              {t('重置', 'Reset')}
            </Button>
            <Button size="sm" onClick={handleSave} disabled={!hasChanges || disabled}>
              {writing ? (
                <>
                  <Loader2 className="size-4 mr-2 animate-spin" />
                  {t('保存中...', 'Saving…')}
                </>
              ) : (
                <>
                  <Save className="size-4 mr-2" />
                  {t('保存设置', 'Save settings')}
                </>
              )}
            </Button>
          </div>
        </div>
      </div>

      <AlertDialog open={confirmReset} onOpenChange={setConfirmReset}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('恢复默认设置？', 'Reset settings?')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('将重置应用配置并丢弃未保存的修改。已下载的文件、历史记录、工具和 Cookie 会保留。',
                'This resets preferences and discards edits. Files, history, tools and cookies will be kept.')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('取消', 'Cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={handleReset} disabled={disabled}>{t('确认重置', 'Confirm reset')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {loading ? <p className="px-6 py-2" role="status">{t('正在加载设置…', 'Loading settings…')}</p> : error && (
        <div role="alert" className="px-6 py-2 text-destructive">
          {error} <Button variant="outline" size="sm" onClick={reload}>{t('重新加载设置', 'Reload settings')}</Button>
        </div>
      )}

      {/* Tabs */}
      <Tabs value={activeSettingsTab} onValueChange={setActiveSettingsTab} className="min-h-0 flex-1 flex flex-col">
        <TabsList className="w-full overflow-x-auto justify-start rounded-none border-b bg-transparent px-6 h-auto p-0">
          <TabsTrigger
            value="download"
            className="rounded-none border-b-2 border-transparent data-[state=active]:border-primary data-[state=active]:bg-transparent"
          >
            {t('下载设置', 'Downloads')}
          </TabsTrigger>
          <TabsTrigger
            value="appearance"
            className="rounded-none border-b-2 border-transparent data-[state=active]:border-primary data-[state=active]:bg-transparent"
          >
            {t('外观设置', 'Appearance')}
          </TabsTrigger>
          <TabsTrigger
            value="advanced"
            className="rounded-none border-b-2 border-transparent data-[state=active]:border-primary data-[state=active]:bg-transparent"
          >
            {t('高级设置', 'Advanced')}
          </TabsTrigger>
          <TabsTrigger
            value="tools"
            className="rounded-none border-b-2 border-transparent data-[state=active]:border-primary data-[state=active]:bg-transparent"
          >
            <Wrench className="size-4 mr-2" />
            {t('工具管理', 'Tools')}
          </TabsTrigger>
          <TabsTrigger
            value="cookies"
            className="rounded-none border-b-2 border-transparent data-[state=active]:border-primary data-[state=active]:bg-transparent"
          >
            <Cookie className="size-4 mr-2" />
            {t('Cookie 管理', 'Cookies')}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="download" className="flex-1 overflow-auto">
          <div className="p-6 space-y-6 max-w-4xl">
            {/* 下载设置 */}
            <Card>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <Download className="size-5 text-primary" />
                  <CardTitle>{t('下载设置', 'Downloads')}</CardTitle>
                </div>
                <CardDescription>{t('配置下载相关的默认参数', 'Defaults for new downloads')}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                {/* 下载路径 */}
                <div className="space-y-2">
                  <Label htmlFor="downloadPath">{t('下载保存路径', 'Download folder')}</Label>
                  <div className="flex gap-2">
                    <div className="flex-1 relative">
                      <Input
                        id="downloadPath"
                        value={localSettings.downloadPath}
                        onChange={(e) => updateSetting('downloadPath', e.target.value)}
                        placeholder="选择下载文件夹"
                        className="w-full pr-8"
                        disabled={disabled}
                        title={localSettings.downloadPath || '未设置下载路径'}
                      />
                    </div>
                    <Button variant="outline" onClick={handleSelectFolder} disabled={disabled}>
                      <FolderOpen className="size-4 mr-2" />
                      {t('浏览', 'Browse')}
                    </Button>
                  </div>
                  {!localSettings.downloadPath && (
                    <p className="text-xs text-amber-600 dark:text-amber-400">
                      {t('请输入下载文件夹的绝对路径', 'Enter an absolute folder path')}
                    </p>
                  )}
                </div>

                <Separator />

                {/* 默认质量 */}
                <div className="space-y-2">
                  <Label htmlFor="defaultQuality">{t('默认视频质量', 'Default quality')}</Label>
                  <Select
                    disabled={disabled}
                    value={localSettings.defaultQuality}
                    onValueChange={(value) => updateSetting('defaultQuality', value)}
                  >
                    <SelectTrigger id="defaultQuality">
                      <SelectValue placeholder="选择默认画质" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="best">{t('最佳质量', 'Best available')}</SelectItem>
                      {localSettings.defaultQuality === '8k' && <SelectItem value="8k">8K</SelectItem>}
                      <SelectItem value="2160p">4K (2160p)</SelectItem>
                      <SelectItem value="1440p">2K (1440p)</SelectItem>
                      <SelectItem value="1080p">Full HD (1080p)</SelectItem>
                      <SelectItem value="720p">HD (720p)</SelectItem>
                      <SelectItem value="480p">SD (480p)</SelectItem>
                      <SelectItem value="360p">{t('低质量 (360p)', 'Low (360p)')}</SelectItem>
                      <SelectItem value="audio">{t('仅音频', 'Audio only')}</SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    {t('新建下载任务时的默认质量选项', 'Quality for new downloads')}
                  </p>
                </div>

                {/* 默认格式 */}
                <div className="space-y-2">
                  <Label htmlFor="defaultFormat">{t('默认文件格式', 'Default file format')}</Label>
                  <Select
                    disabled={disabled}
                    value={localSettings.defaultFormat}
                    onValueChange={(value) => updateSetting('defaultFormat', value)}
                  >
                    <SelectTrigger id="defaultFormat">
                      <SelectValue placeholder="选择默认格式" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="mp4">{t('MP4 (推荐)', 'MP4 (recommended)')}</SelectItem>
                      <SelectItem value="mkv">MKV</SelectItem>
                      <SelectItem value="webm">WebM</SelectItem>
                      <SelectItem value="mp3">{t('MP3 (音频)', 'MP3 (audio)')}</SelectItem>
                      <SelectItem value="m4a">{t('M4A (音频)', 'M4A (audio)')}</SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    {t('下载视频时使用的默认容器格式', 'Default container for downloads')}
                  </p>
                </div>

                <Separator />

                {/* 并发下载数 */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="maxConcurrent">{t('最大并发下载数', 'Concurrent downloads')}</Label>
                    <Badge variant="secondary">{localSettings.maxConcurrentDownloads}</Badge>
                  </div>
                  <Slider
                    id="maxConcurrent"
                    disabled={disabled}
                    aria-label={t('最大并发下载数', 'Concurrent downloads')}
                    min={1}
                    max={10}
                    step={1}
                    value={[localSettings.maxConcurrentDownloads]}
                    onValueChange={(value) => updateSetting('maxConcurrentDownloads', value[0])}
                    className="w-full"
                  />
                  <p className="text-xs text-muted-foreground">
                    {t('同时进行的下载任务数量 (1-10)', 'Number of simultaneous downloads (1–10)')}
                  </p>
                </div>
                <Separator />
                <div className="flex items-center justify-between gap-4">
                  <div className="space-y-1">
                    <Label htmlFor="autoSubtitle">{t('下载完成后自动生成字幕', 'Generate subtitles after download')}</Label>
                    <p className="text-xs text-muted-foreground">
                      {t('需要安装 AI 工具。字幕任务单独记录，SRT 文件保存到媒体旁的 subtitles 文件夹。',
                        'Requires AI tools. Subtitle tasks have their own history. SRT files go in the subtitles folder next to the media.')}
                    </p>
                  </div>
                  <Switch id="autoSubtitle" disabled={disabled} checked={localSettings.autoSubtitle}
                    onCheckedChange={checked => updateSetting('autoSubtitle', checked)} />
                </div>
                <div className="flex items-center justify-between gap-4">
                  <div className="space-y-1">
                    <Label htmlFor="autoTranslate">{t('自动翻译字幕', 'Translate subtitles automatically')}</Label>
                    <p className="text-xs text-muted-foreground">
                      {t('开启后将字幕文本发送到 Google 翻译或 MyMemory，默认译为中文。',
                        'Sends subtitle text to Google Translate or MyMemory. The default target is Chinese.')}
                    </p>
                  </div>
                  <Switch id="autoTranslate" disabled={disabled || !localSettings.autoSubtitle}
                    checked={localSettings.autoSubtitle && localSettings.autoTranslate}
                    onCheckedChange={checked => updateSetting('autoTranslate', checked)} />
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="appearance" className="flex-1 overflow-auto">
          <div className="p-6 space-y-6 max-w-4xl">
            <Card>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <Palette className="size-5 text-primary" />
                  <CardTitle>{t('外观设置', 'Appearance')}</CardTitle>
                </div>
                <CardDescription>{t('自定义应用外观和主题', 'Customize the application theme')}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="space-y-2">
                  <Label htmlFor="theme">{t('主题', 'Theme')}</Label>
                  <Select disabled={disabled} value={localSettings.theme} onValueChange={(value) => updateSetting('theme', value)}>
                    <SelectTrigger id="theme">
                      <SelectValue placeholder="选择主题" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="light">{t('浅色', 'Light')}</SelectItem>
                      <SelectItem value="dark">{t('深色', 'Dark')}</SelectItem>
                      <SelectItem value="auto">{t('跟随系统', 'System')}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <Separator />

                <div className="space-y-2">
                  <Label htmlFor="language">{t('语言', 'Language')}</Label>
                  <Select disabled={disabled} value={localSettings.language} onValueChange={(value) => updateSetting('language', value)}>
                    <SelectTrigger id="language">
                      <SelectValue placeholder="选择语言" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="zh-CN">简体中文</SelectItem>
                      <SelectItem value="en">English</SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    {t('英文适用于侧栏导航和基础设置，其他页面仍使用中文。', 'English covers navigation and basic settings. Other pages remain in Chinese.')}
                  </p>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* 高级设置 */}
        <TabsContent value="advanced" className="flex-1 overflow-auto">
          <div className="p-6 space-y-6 max-w-4xl">
            <Card>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <Sliders className="size-5 text-primary" />
                  <CardTitle>{t('高级设置', 'Advanced')}</CardTitle>
                </div>
                <CardDescription>{t('高级功能和系统选项', 'Application preferences and storage')}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label htmlFor="notifications">{t('桌面通知', 'Desktop notifications')}</Label>
                    <p className="text-sm text-muted-foreground">
                      {t('任务完成时显示系统通知', 'Show a desktop notification when a task finishes')}
                    </p>
                  </div>
                  <Switch
                    disabled={disabled}
                    id="notifications"
                    checked={localSettings.notifications}
                    onCheckedChange={(checked) => updateSetting('notifications', checked)}
                  />
                </div>

                <Separator />

                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label htmlFor="autoUpdate">{t('自动更新', 'Automatic update checks')}</Label>
                    <p className="text-sm text-muted-foreground">
                      {t('启动后自动检查 GitHub Releases，发现新版本后提示下载；修改后下次启动生效', 'Check GitHub Releases on startup and offer downloads. Changes apply on next launch.')}
                    </p>
                  </div>
                  <Switch
                    disabled={disabled}
                    id="autoUpdate"
                    checked={localSettings.autoUpdate}
                    onCheckedChange={(checked) => updateSetting('autoUpdate', checked)}
                  />
                </div>

                <Separator />

                <div className="rounded-lg border p-4 bg-muted/30">
                  <div className="flex items-center justify-between gap-4">
                    <div className="space-y-1">
                      <Label>{t('应用更新', 'Application updates')}</Label>
                      <p className="text-sm text-muted-foreground">
                        {t('当前版本', 'Current version')} v{appVersion}{t('。发现更新后可选择下载，完成后提示重启。', '. Choose whether to download and restart.')}
                      </p>
                    </div>
                    <Button
                      variant="outline"
                      onClick={handleCheckForAppUpdates}
                      disabled={checkingAppUpdates}
                    >
                      {checkingAppUpdates ? (
                        <>
                          <Loader2 className="size-4 mr-2 animate-spin" />
                          {t('检查中...', 'Checking…')}
                        </>
                      ) : (
                        <>
                          <Download className="size-4 mr-2" />
                          {t('检查新版本', 'Check for updates')}
                        </>
                      )}
                    </Button>
                  </div>
                </div>

                <Separator />

                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label htmlFor="saveHistory">{t('保存下载历史', 'Save download history')}</Label>
                    <p className="text-sm text-muted-foreground">
                      {t('关闭后新建的任务结束时会移除记录，已有历史不变。', 'When off, new tasks are removed when they finish. Existing history is kept.')}
                    </p>
                  </div>
                  <Switch
                    disabled={disabled}
                    id="saveHistory"
                    checked={localSettings.saveHistory}
                    onCheckedChange={(checked) => updateSetting('saveHistory', checked)}
                  />
                </div>

                <Separator />

                {/* 存储信息 */}
                <div className="space-y-3">
                  <Label>{t('存储管理', 'Storage')}</Label>
                  {storageInfo ? (
                    <>
                      {(() => {
                        const m = getStorageMetrics();
                        return (
                          <div className="rounded-lg border p-3 space-y-3 bg-muted/30">
                            <div className="flex justify-between text-sm">
                              <span className="text-muted-foreground">{t('总占用', 'Total')}</span>
                              <span className="font-medium">{storageInfo.total_size || '0 B'}</span>
                            </div>

                            <div className="space-y-2">
                              <div className="space-y-1">
                                <div className="flex justify-between text-xs">
                                  <span className="text-muted-foreground">{t('数据库', 'Database')}</span>
                                  <span className="font-medium">{storageInfo.database_size || '0 B'}</span>
                                </div>
                                <Progress value={m.databasePct} className="h-2" />
                              </div>

                              <div className="space-y-1">
                                <div className="flex justify-between text-xs">
                                  <span className="text-muted-foreground">{t('缓存', 'Cache')}</span>
                                  <span className="font-medium">{storageInfo.cache_size || '0 B'}</span>
                                </div>
                                <Progress value={m.cachePct} className="h-2" />
                              </div>

                              <div className="space-y-1">
                                <div className="flex justify-between text-xs">
                                  <span className="text-muted-foreground">{t('日志', 'Logs')}</span>
                                  <span className="font-medium">{storageInfo.logs_size || '0 B'}</span>
                                </div>
                                <Progress value={m.logsPct} className="h-2" />
                              </div>
                            </div>

                            <div className="flex justify-between text-sm">
                              <span className="text-muted-foreground">{t('下载历史', 'Download history')}</span>
                              <span className="font-medium">{storageInfo.download_history_count || 0} {t('条记录', 'records')}</span>
                            </div>
                          </div>
                        );
                      })()}
                    </>
                  ) : storageError ? (
                    <div role="alert" className="flex items-center justify-between text-sm">
                      {t('存储信息读取失败', 'Storage information unavailable')}
                      <Button variant="outline" size="sm" onClick={fetchStorageInfo}>{t('重试', 'Retry')}</Button>
                    </div>
                  ) : (
                    <div className="flex justify-between text-sm">
                      <span className="text-muted-foreground">{t('加载中...', 'Loading…')}</span>
                    </div>
                  )}
                  <Button
                    variant="outline"
                    className="w-full"
                    onClick={handleClearCache}
                    disabled={clearingCache}
                  >
                    {clearingCache ? (
                      <>
                        <Loader2 className="size-4 mr-2 animate-spin" />
                        {t('清理中...', 'Clearing…')}
                      </>
                    ) : (
                      <>
                        <Shield className="size-4 mr-2" />
                        {t('清理缓存', 'Clear cache')}
                      </>
                    )}
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* 工具管理 */}
        <TabsContent value="tools" className="flex-1 overflow-auto data-[state=inactive]:hidden" forceMount>
          <div className="p-6" data-tab="tools">
            <ToolsConfig active={activeSettingsTab === 'tools'} />
          </div>
        </TabsContent>

        {/* Cookie 管理 */}
        <TabsContent value="cookies" className="flex-1 overflow-auto data-[state=inactive]:hidden" forceMount>
          <div className="p-6 max-w-6xl" data-tab="cookies">
            <CookieManager
              active={activeSettingsTab === 'cookies'}
              onCookieUpdate={fetchStorageInfo}
              targetPlatform={targetCookiePlatform}
              targetUrl={targetCookieUrl}
              onTargetPlatformHandled={onCookiePlatformHandled}
            />
          </div>
        </TabsContent>
      </Tabs>

      {/* Footer */}
      <div className="border-t px-6 py-3">
        <div className="flex items-center justify-between">
          <p className="text-xs text-muted-foreground">
            VidFlow v{appVersion} • Electron + Python FastAPI
          </p>
          <div className="flex gap-2">
            <Button variant="ghost" size="sm" onClick={handleShowAbout}>{t('关于', 'About')}</Button>
          </div>
        </div>
      </div>
    </div>
  );
}
