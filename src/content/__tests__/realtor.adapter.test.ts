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
    const dom = loadFixture('President Trump Instructs Government To Buy $200 Billion in Mortgage Bonds.html');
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
    expect(hero.url).toMatch(/\.jpg$/);
    expect(imgs.some((i) => (i as any).isSponsor)).toBe(false);
    expect(imgs.some((i) => (i as any).isBusinessCard)).toBe(true);
  });

  it('converts fed article cover image from webp source to jpg cover', () => {
    const dom = loadFixture('Fed Interest Rate Decision_ No Change as Oil Shock Raises Inflation Risk.html');
    const items = extract(dom.window.document, dom.window.location.href);
    const imgs = items.filter((i) => i.kind === 'image');
    const paras = items.filter((i) => i.kind === 'paragraph');

    expect(imgs.length).toBeGreaterThan(0);
    expect(paras.length).toBeGreaterThan(2);

    const hero = imgs[0];
    expect(hero.sequence).toBe(1);
    expect(hero.uploadStrategy).toBe('permanent');
    expect(hero.url).toContain('cf09192c71f1b79ae238f12efba6bce6');
    expect(hero.url).toBe('https://na.rdcpix.com/cf09192c71f1b79ae238f12efba6bce6w-c2609158470srd-w925_q80.jpg');
    expect(hero.url).not.toMatch(/\.webp(\?|#|$)/);
  });

  it('prefers metadata hero image over sponsor logo-like images', () => {
    const dom = loadFixture('Home_loan.html');
    const items = extract(dom.window.document, dom.window.location.href);
    const imgs = items.filter((i) => i.kind === 'image');

    expect(imgs.length).toBeGreaterThan(0);

    const hero = imgs[0];
    expect(hero.sequence).toBe(1);
    expect(hero.uploadStrategy).toBe('permanent');
    expect(hero.alt).toBe('For sale sign');
    expect(hero.url).toBe('https://na.rdcpix.com/a262e7d2571c6aa8307661ca29b592dbw-c1513432472srd-w925_q80.jpg');
    expect(hero.url).not.toContain('aa0e1e014bb9d69aa38b74ff81fecca5');
    expect(imgs.some((img) => img.url.includes('aa0e1e014bb9d69aa38b74ff81fecca5'))).toBe(false);
  });
});
