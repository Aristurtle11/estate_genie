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

    expect(titlePrompt).toContain('这些信息已经足够传达美国背景');
    expect(titlePrompt).toContain('佛州、奥兰多、得州、纽约、迈阿密');
    expect(titlePrompt).toContain('美联储、美国房产税、美国楼市、美国按揭');

    expect(regeneratePrompt).toContain('这些信息已经足够传达美国背景');
    expect(regeneratePrompt).toContain('佛州、奥兰多、得州、纽约、迈阿密');
    expect(regeneratePrompt).toContain('美联储、美国房产税、美国楼市、美国按揭');
  });

  it('guides titles toward mature-audience-friendly web-native style', () => {
    const titlePrompt = readAsset('title_prompts.txt');
    const regeneratePrompt = readAsset('title_regenerate_prompts.txt');

    expect(titlePrompt).toContain('默认面向35岁以上读者');
    expect(titlePrompt).toContain('像熟人提醒一句要紧事');
    expect(titlePrompt).toContain('你的房子、你的税单、你的月供');
    expect(titlePrompt).toContain('优先用第二人称“你 / 你的”');
    expect(titlePrompt).toContain('要不要继续持有、要不要买房、要不要卖房');
    expect(titlePrompt).not.toContain('买卖判断');

    expect(regeneratePrompt).toContain('默认面向35岁以上读者');
    expect(regeneratePrompt).toContain('新标题要比上一版更像熟人提醒');
    expect(regeneratePrompt).toContain('优先使用“你 / 你的”');
    expect(regeneratePrompt).toContain('上一版标题');
    expect(regeneratePrompt).toContain('你要不要继续持有、你要不要买房、你要不要卖房');
    expect(regeneratePrompt).not.toContain('买卖判断');
  });

  it('requires first-pass titles to have web-native appeal and regenerated titles to push it further', () => {
    const titlePrompt = readAsset('title_prompts.txt');
    const regeneratePrompt = readAsset('title_regenerate_prompts.txt');

    expect(titlePrompt).toContain('第一版标题就要有明确的网感和点开欲');
    expect(titlePrompt).toContain('这件事好像和我有关');
    expect(titlePrompt).toContain('为什么会轮到自己');
    expect(titlePrompt).toContain('优先使用第二人称');
    expect(titlePrompt).toContain('标题像一句提醒，不像一条播报');

    expect(regeneratePrompt).toContain('这次不是重写一遍');
    expect(regeneratePrompt).toContain('比上一版更具网感');
    expect(regeneratePrompt).toContain('比上一版更容易让读者觉得这事和自己有关');
    expect(regeneratePrompt).toContain('不能只是换几个近义词');
    expect(regeneratePrompt).toContain('先在心里比较至少3个候选标题');
  });

  it('describes low-ambiguity standards and examples for middle-aged readers', () => {
    const titlePrompt = readAsset('title_prompts.txt');
    const regeneratePrompt = readAsset('title_regenerate_prompts.txt');

    expect(titlePrompt).toContain('让读者在很短时间里冒出一个念头');
    expect(titlePrompt).toContain('让读者想知道到底发生了什么');
    expect(titlePrompt).toContain('你的房子、你的税单、你的月供、你的持有成本');
    expect(titlePrompt).toContain('你的[房子/税单/月供/持有成本]，可能正被[某个变化]碰到');
    expect(titlePrompt).toContain('[看似在讲某个政策/某个州]，真正会动到的是你的[利益点]');
    expect(titlePrompt).toContain('[]` 只是替换思路标签');
    expect(titlePrompt).toContain('普通：美国多州推进房产税改革观察');
    expect(titlePrompt).toContain('更吸引人：13州都在动房产税，这会不会慢慢传到你的税单上');
    expect(titlePrompt).toContain('不是标题的一部分');
    expect(titlePrompt).toContain('把提示词里的说明词换成文章中的具体信息');
    expect(titlePrompt).not.toContain('*Draft');

    expect(regeneratePrompt).toContain('上一版标题已经在对话 history 里');
    expect(regeneratePrompt).toContain('比上一版更像熟人提醒');
    expect(regeneratePrompt).toContain('优先把变化落到“你的房子、你的税单、你的月供');
    expect(regeneratePrompt).toContain('新标题必须和上一版形成明显差异');
    expect(regeneratePrompt).toContain('先写你的某项利益点，再写正在发生的变化');
    expect(regeneratePrompt).toContain('[]` 只是替换思路标签');
    expect(regeneratePrompt).toContain('差：FHFA新规解读');
    expect(regeneratePrompt).toContain('好：FHFA新规要来了，你的房贷成本会不会先变');
    expect(regeneratePrompt).toContain('不是标题的一部分');
    expect(regeneratePrompt).toContain('把提示词里的说明词换成文章中的具体信息');
  });

  it('requires JSON-only title output so code can extract the title field', () => {
    const titlePrompt = readAsset('title_prompts.txt');
    const regeneratePrompt = readAsset('title_regenerate_prompts.txt');

    expect(titlePrompt).toContain('只输出一个 JSON 对象');
    expect(titlePrompt).toContain('"title"');
    expect(titlePrompt).toContain('不要输出 Markdown 代码块');

    expect(regeneratePrompt).toContain('只输出一个 JSON 对象');
    expect(regeneratePrompt).toContain('"title"');
    expect(regeneratePrompt).toContain('不要输出 Markdown 代码块');
  });

  it('organizes prompts into clear sections instead of a flat rule list', () => {
    const titlePrompt = readAsset('title_prompts.txt');
    const regeneratePrompt = readAsset('title_regenerate_prompts.txt');

    expect(titlePrompt).toContain('【任务目标】');
    expect(titlePrompt).toContain('【硬约束】');
    expect(titlePrompt).toContain('【优先级】');
    expect(titlePrompt).toContain('【参考思路】');
    expect(titlePrompt).toContain('【正向例子】');
    expect(titlePrompt).toContain('【输出要求】');
    expect(titlePrompt.indexOf('【任务目标】')).toBeLessThan(titlePrompt.indexOf('【硬约束】'));
    expect(titlePrompt.indexOf('【硬约束】')).toBeLessThan(titlePrompt.indexOf('【优先级】'));
    expect(titlePrompt.indexOf('【优先级】')).toBeLessThan(titlePrompt.indexOf('【参考思路】'));
    expect(titlePrompt.indexOf('【参考思路】')).toBeLessThan(titlePrompt.indexOf('【正向例子】'));

    expect(regeneratePrompt).toContain('【本次目标】');
    expect(regeneratePrompt).toContain('【硬约束】');
    expect(regeneratePrompt).toContain('【强化方向】');
    expect(regeneratePrompt).toContain('【参考思路】');
    expect(regeneratePrompt).toContain('【正反例】');
    expect(regeneratePrompt).toContain('【输出要求】');
    expect(regeneratePrompt.indexOf('【本次目标】')).toBeLessThan(regeneratePrompt.indexOf('【硬约束】'));
    expect(regeneratePrompt.indexOf('【硬约束】')).toBeLessThan(regeneratePrompt.indexOf('【强化方向】'));
    expect(regeneratePrompt.indexOf('【强化方向】')).toBeLessThan(regeneratePrompt.indexOf('【参考思路】'));
  });
});
