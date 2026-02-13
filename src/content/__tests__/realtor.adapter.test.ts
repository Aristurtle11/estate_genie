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
  return new JSDOM(html, { url: 'https://www.realtor.com/news/' });
};

describe('realtor.com adapter', () => {
  it('extracts hero image, headings, paragraphs, inline images', () => {
    const dom = loadFixture('As Fed Weighs Rate Cut, Layoffs Mount at Amazon, UPS, Target.html');
    const items = extract(dom.window.document, dom.window.location.href);

    const imgs = items.filter((i) => i.kind === 'image');
    const paras = items.filter((i) => i.kind === 'paragraph');
    const headings = items.filter((i) => i.kind === 'heading');

    expect(imgs.length).toBeGreaterThanOrEqual(1);
    expect(paras.length).toBeGreaterThan(3);
    expect(headings.length).toBeGreaterThan(0);

    const hero = imgs[0];
    expect(hero.sequence).toBe(1);
    expect(hero.uploadStrategy).toBe('permanent');
    expect(hero.url).toContain('rdcpix.com');
    expect(imgs.some((i) => (i as any).isSponsor)).toBe(false);
    expect(imgs.some((i) => (i as any).isBusinessCard)).toBe(true);
  });

  it('handles another article sample', () => {
    const dom = loadFixture('New-Construction Homes Make a Comeback—and Prices Drop in 2 Hot Regions.html');
    const items = extract(dom.window.document, dom.window.location.href);
    const imgs = items.filter((i) => i.kind === 'image');
    const paras = items.filter((i) => i.kind === 'paragraph');
    expect(imgs.length).toBeGreaterThan(0);
    expect(paras.length).toBeGreaterThan(2);
  });
});
