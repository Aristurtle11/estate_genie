/* eslint-env node */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(__dirname, '../../..');

describe('popup assets wiring', () => {
  it('points the manifest popup entry at the updated popup HTML', () => {
    const manifest = JSON.parse(
      readFileSync(path.join(repoRoot, 'public/manifest.json'), 'utf8')
    ) as { action?: { default_popup?: string } };

    expect(manifest.action?.default_popup).toBe('src/popup/index.html');
  });

  it('the popup HTML used by manifest contains the generated title list UI', () => {
    const popupHtml = readFileSync(path.join(repoRoot, 'src/popup/index.html'), 'utf8');

    expect(popupHtml).toContain('id="title-list"');
    expect(popupHtml).not.toContain('id="title-input"');
    expect(popupHtml).toContain('当前使用最后一次生成的标题');
    expect(popupHtml).toContain('id="step-elapsed"');
    expect(popupHtml).toContain('section-meta');
  });
});
