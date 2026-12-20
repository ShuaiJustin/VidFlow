import { describe, expect, it } from 'vitest';
import {
  detectPlatform,
  getPlatformConfig,
  isXinpianchangSecurityError,
  isPlatformCookieConfigured,
  PLATFORMS_REQUIRING_COOKIE,
} from '../../components/DownloadManager';
import * as DownloadManagerModule from '../../components/DownloadManager';


describe('DownloadManager platform handling', () => {
  it.each([
    ['www.youtube.com/watch?v=1', 'youtube'],
    ['youtu.be/abc', 'youtube'],
    ['www.bilibili.com/video/BV1', 'bilibili'],
    ['b23.tv/abc', 'bilibili'],
    ['v.douyin.com/abc', 'douyin'],
    ['www.tiktok.com/@demo/video/1', 'tiktok'],
    ['www.xiaohongshu.com/explore/1', 'xiaohongshu'],
    ['xhslink.com/a/abc', 'xiaohongshu'],
    ['www.xinpianchang.com/a1', 'xinpianchang'],
    ['www.iqiyi.com/v_1.html', 'iqiyi'],
    ['v.qq.com/x/cover/demo.html', 'tencent'],
    ['v.youku.com/v_show/id_abc.html', 'youku'],
    ['player.vimeo.com/video/1', 'vimeo'],
    ['x.com/demo/status/1', 'twitter'],
    ['www.instagram.com/p/1', 'instagram'],
    ['www.facebook.com/watch?v=1', 'facebook'],
    ['channels.weixin.qq.com/1', 'weixin'],
    ['example.org/?next=https://www.youtube.com', 'generic'],
    ['box.com/example', 'generic'],
    ['notdouyin.com/video/1', 'generic'],
    ['example.org/weixin', 'generic'],
    ['youtube.com.example.org/a', 'generic'],
    ['x.com/demo/status/1?url=https://youtu.be/a', 'twitter'],
  ])('recognizes the hostname in %s', (link, platform) => {
    expect(detectPlatform('https://' + link)).toBe(platform);
    if (platform !== 'generic') expect(getPlatformConfig(platform).name).not.toBe('通用下载');
  });

  it('retains the settings panel 360p default for ordinary videos', () => {
    const options = DownloadManagerModule.getAvailableVideoQualityOptions('youtube', []);
    expect(DownloadManagerModule.resolveVideoQualitySelection('360p', options)).toBe('360p');
  });

  it('recognizes Xinpianchang and requires its configured cookie', () => {
    const platform = 'xinpianchang';

    expect(detectPlatform('https://www.xinpianchang.com/a13685467')).toBe(platform);
    expect(PLATFORMS_REQUIRING_COOKIE).toContain(platform);
    expect(getPlatformConfig(platform).name).toBe('新片场');
    expect(isPlatformCookieConfigured({
      status: 'success',
      platforms: [{ platform, configured: true }],
    }, platform)).toBe(true);
  });

  it('recognizes a Xinpianchang detail-page security challenge', () => {
    expect(isXinpianchangSecurityError(
      'xinpianchang',
      new Error('ERROR: [Xinpianchang] HTTP Error 403: Forbidden'),
    )).toBe(true);
    expect(isXinpianchangSecurityError('douyin', new Error('403 Forbidden'))).toBe(false);
  });

  it('limits Xinpianchang quality choices to formats returned by the backend', () => {
    const getOptions = (DownloadManagerModule as any).getAvailableVideoQualityOptions;
    const resolveSelection = (DownloadManagerModule as any).resolveVideoQualitySelection;

    expect(getOptions).toBeTypeOf('function');
    expect(resolveSelection).toBeTypeOf('function');

    const options = getOptions('xinpianchang', [
      { height: 720, quality: '720p', ext: 'mp4' },
      { height: 540, quality: '540p', ext: 'mp4' },
    ]);

    expect(options.map((option: { value: string }) => option.value)).toEqual([
      'best',
      '720p',
      '540p',
      'audio',
    ]);
    expect(resolveSelection('1080p', options)).toBe('720p');
    expect(resolveSelection('480p', options)).toBe('540p');
  });
});
