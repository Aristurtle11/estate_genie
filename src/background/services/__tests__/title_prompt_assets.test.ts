/* eslint-env node */
import { readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import { describe, expect, it } from 'vitest';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.join(__dirname, '../../../../');

const readAsset = (name: string) =>
  readFileSync(path.join(repoRoot, 'public/asset', name), { encoding: 'utf-8' });

describe('title prompt assets', () => {
  it('guides titles to signal US context naturally instead of forcing 美国', () => {
    const titlePrompt = readAsset('title_prompts.txt');
    const regeneratePrompt = readAsset('title_regenerate_prompts.txt');

    expect(titlePrompt).toContain('不要为了强调“美国”而生硬重复');
    expect(titlePrompt).toContain('如果标题中已经出现佛州、奥兰多');
    expect(titlePrompt).toContain('就不要再额外补“美国”');

    expect(regeneratePrompt).toContain('让中文读者自然感知这是美国相关报道');
    expect(regeneratePrompt).toContain('不要为了强调“美国”而生硬重复');
    expect(regeneratePrompt).toContain('如果标题中已经出现佛州、奥兰多');
  });

  it('guides titles toward mature-audience-friendly web-native style', () => {
    const titlePrompt = readAsset('title_prompts.txt');
    const regeneratePrompt = readAsset('title_regenerate_prompts.txt');

    expect(titlePrompt).toContain('默认面向35岁以上读者');
    expect(titlePrompt).toContain('优先突出利益、风险、变化、影响');
    expect(titlePrompt).toContain('少用传统媒体腔');
    expect(titlePrompt).toContain('不要使用过度年轻化的网络黑话');

    expect(regeneratePrompt).toContain('默认面向35岁以上读者');
    expect(regeneratePrompt).toContain('优先突出利益、风险、变化、影响');
    expect(regeneratePrompt).toContain('少用传统媒体腔');
    expect(regeneratePrompt).toContain('不要使用过度年轻化的网络黑话');
  });
});
