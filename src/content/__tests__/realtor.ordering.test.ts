/* eslint-env node */
import { readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';

import { extract } from '../adapters/realtor.com';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const loadFixture = (name: string) => {
  const html = readFileSync(path.join(__dirname, 'fixtures', name), { encoding: 'utf-8' });
  return new JSDOM(html, { url: 'https://www.realtor.com/advice/finance/states-eliminate-property-tax/' });
};

describe('realtor.com adapter ordering', () => {
  it('marks only the cover image as permanent for Test.html', () => {
    const dom = loadFixture('Test.html');
    const items = extract(dom.window.document, dom.window.location.href);
    const images = items.filter((item) => item.kind === 'image');
    const permanentImages = images.filter((item) => item.uploadStrategy === 'permanent');

    expect(images.length).toBeGreaterThan(1);
    expect(permanentImages).toHaveLength(1);
    expect(images[0]).toMatchObject({
      kind: 'image',
      uploadStrategy: 'permanent',
    });
    expect(images.slice(1).every((item) => item.uploadStrategy === 'buffer')).toBe(true);
  });

  it('keeps the Test.html intro paragraphs before the first section heading', () => {
    const dom = loadFixture('Test.html');
    const items = extract(dom.window.document, dom.window.location.href);
    const nonImageItems = items.filter((item) => item.kind !== 'image');

    expect(nonImageItems.slice(0, 4).map((item) => item.kind)).toEqual([
      'paragraph',
      'paragraph',
      'paragraph',
      'heading',
    ]);

    expect(nonImageItems[3]).toMatchObject({
      kind: 'heading',
      text: 'Florida’s property tax repeal push is the biggest test',
    });
  });

  it('keeps headings interleaved with paragraphs when NEXT data is unavailable', () => {
    const dom = loadFixture('Test.html');
    dom.window.document.querySelectorAll('script').forEach((script) => {
      script.textContent = '';
    });

    const items = extract(dom.window.document, dom.window.location.href);
    const nonImageItems = items.filter((item) => item.kind !== 'image');

    expect(nonImageItems.slice(0, 8).map((item) => item.kind)).toEqual([
      'paragraph',
      'paragraph',
      'paragraph',
      'heading',
      'paragraph',
      'paragraph',
      'paragraph',
      'paragraph',
    ]);

    expect(nonImageItems[3]).toMatchObject({
      kind: 'heading',
      text: 'Florida’s property tax repeal push is the biggest test',
    });
  });
});
