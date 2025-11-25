import { describe, expect, it } from 'vitest';

import { FormatterService } from '../formatter_service';

import type { ImageAsset } from '@/types/models';

describe('FormatterService', () => {
  const svc = new FormatterService();

  it('replaces image urls with uploaded urls', () => {
    const translated = '<p>hello</p><img src="http://orig.com/a.jpg" />';
    const images = new Map<string, ImageAsset>([
      [
        'http://orig.com/a.jpg',
        { sequence: 1, url: 'http://orig.com/a.jpg', remoteUrl: 'https://cdn.com/a.jpg' },
      ],
    ]);
    const res = svc.format(translated, images);
    expect(res.html).toContain('https://cdn.com/a.jpg');
    expect(res.html).not.toContain('http://orig.com/a.jpg');
  });

  it('appends business card block when business card image exists', () => {
    const translated = '<p>content</p>';
    const images = new Map<string, ImageAsset>([
      ['card', { sequence: 1, url: 'card', isBusinessCard: true }],
    ]);
    const res = svc.format(translated, images);
    expect(res.html).toContain('刘云飞 注册房地产经纪人');
  });

  it('wraps optional styles', () => {
    const translated = '<p>styled</p>';
    const images = new Map<string, ImageAsset>();
    const res = svc.format(translated, images, '.p{color:red;}');
    expect(res.html).toContain('<p>styled</p>');
    expect(res.html).not.toContain('<style>');
  });
});
