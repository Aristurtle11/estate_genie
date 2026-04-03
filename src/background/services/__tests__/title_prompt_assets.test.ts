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

  it('requires first-pass titles to have web-native appeal and regenerated titles to push it further', () => {
    const titlePrompt = readAsset('title_prompts.txt');
    const regeneratePrompt = readAsset('title_regenerate_prompts.txt');

    expect(titlePrompt).toContain('第一版标题就要有明确的网感和点开欲');
    expect(titlePrompt).toContain('更像“把这篇最值得点开的那一点转述给朋友”');

    expect(regeneratePrompt).toContain('这次不是简单换个说法');
    expect(regeneratePrompt).toContain('不要只做同义改写');
    expect(regeneratePrompt).toContain('先在心里比较至少 3 个候选标题');
  });

  it('describes low-ambiguity standards and examples for middle-aged readers', () => {
    const titlePrompt = readAsset('title_prompts.txt');
    const regeneratePrompt = readAsset('title_regenerate_prompts.txt');

    expect(titlePrompt).toContain('让读者在3秒内看懂');
    expect(titlePrompt).toContain('对象 + 变化 + 后果');
    expect(titlePrompt).toContain('像熟人提醒');
    expect(titlePrompt).toContain('如果一句话里没有具体对象或具体后果，优先重写');
    expect(titlePrompt).toContain('差：美国多州推进房产税改革观察');
    expect(titlePrompt).toContain('好：13州都在动房产税，真正扛压的是地方房主');

    expect(regeneratePrompt).toContain('比上一版更具体');
    expect(regeneratePrompt).toContain('比上一版更像人话');
    expect(regeneratePrompt).toContain('不允许只换同义词');
    expect(regeneratePrompt).toContain('差：FHFA新规解读');
    expect(regeneratePrompt).toContain('好：FHFA新规要来了，美国房贷成本可能先变');
  });

  it('organizes prompts into clear sections instead of a flat rule list', () => {
    const titlePrompt = readAsset('title_prompts.txt');
    const regeneratePrompt = readAsset('title_regenerate_prompts.txt');

    expect(titlePrompt).toContain('【任务目标】');
    expect(titlePrompt).toContain('【硬约束】');
    expect(titlePrompt).toContain('【优先级】');
    expect(titlePrompt).toContain('【参考句式】');
    expect(titlePrompt).toContain('【正反例】');
    expect(titlePrompt).toContain('【输出要求】');
    expect(titlePrompt.indexOf('【任务目标】')).toBeLessThan(titlePrompt.indexOf('【硬约束】'));
    expect(titlePrompt.indexOf('【硬约束】')).toBeLessThan(titlePrompt.indexOf('【优先级】'));
    expect(titlePrompt.indexOf('【优先级】')).toBeLessThan(titlePrompt.indexOf('【参考句式】'));
    expect(titlePrompt.indexOf('【参考句式】')).toBeLessThan(titlePrompt.indexOf('【正反例】'));

    expect(regeneratePrompt).toContain('【本次目标】');
    expect(regeneratePrompt).toContain('【硬约束】');
    expect(regeneratePrompt).toContain('【强化方向】');
    expect(regeneratePrompt).toContain('【参考句式】');
    expect(regeneratePrompt).toContain('【正反例】');
    expect(regeneratePrompt).toContain('【输出要求】');
    expect(regeneratePrompt.indexOf('【本次目标】')).toBeLessThan(regeneratePrompt.indexOf('【硬约束】'));
    expect(regeneratePrompt.indexOf('【硬约束】')).toBeLessThan(regeneratePrompt.indexOf('【强化方向】'));
    expect(regeneratePrompt.indexOf('【强化方向】')).toBeLessThan(regeneratePrompt.indexOf('【参考句式】'));
  });
});
