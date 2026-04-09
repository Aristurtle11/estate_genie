import { AppSettings, ChatHistory, GenerationConfig } from '@/types/models';
import {
  BLOCK_PROTOCOL_INSTRUCTIONS,
  BLOCK_PROTOCOL_REPAIR_INSTRUCTIONS,
  TranslationBlock,
  markdownToTranslationBlocks,
  rebuildMarkdownFromTranslatedBlocks,
  serializeTranslationBlocks,
} from './translation_blocks';
import {
  PreparedTermReplacement,
  PreparedTranslationTerms,
  TranslationTermsConfig,
  prepareTranslationTerms,
  restoreTranslationTerms,
} from './translation_terms';

export interface ITranslatorService {
  translateArticle(params: {
    markdownContent: string;
    sourceUrl?: string;
    fallbackTitle?: string;
    config?: GenerationConfig;
  }): Promise<{ text: string; conversation: ChatHistory[] }>;
  startTitleGeneration(params: {
    articleText: string;
    sourceUrl?: string;
    fallbackTitle?: string;
    config?: GenerationConfig;
  }): Promise<{ title: string; history: ChatHistory[] }>;
  regenerateTitle(
    currentHistory: ChatHistory[],
    meta?: {
      sourceUrl?: string;
      fallbackTitle?: string;
      config?: GenerationConfig;
    }
  ): Promise<{ title: string; history: ChatHistory[] }>;
}

export interface GeminiClient {
  generateContent(args: {
    model: string;
    contents: string | unknown;
    config?: Record<string, unknown>;
  }): Promise<{ text?: string; finishReason?: string | null }>;
  createChat(args: { model: string; history?: ChatHistory[] }): {
    sendMessage(input: { message: string; config?: Record<string, unknown> }): Promise<{
      text?: string;
      finishReason?: string | null;
      history: ChatHistory[];
    }>;
  };
}

const DEFAULT_TRANSLATE_CONFIG: GenerationConfig = {
  // Gemini 3 建议使用默认 temperature=1.0，不显式设置
  maxOutputTokens: 65536,
  // Gemini 3 使用 thinkingLevel 替代 thinkingBudget
  thinkingLevel: 'high',
};

const DEFAULT_TITLE_CONFIG: GenerationConfig = {
  maxOutputTokens: 2048,
  // Gemini 3 使用 thinkingLevel 替代 thinkingBudget
  thinkingLevel: 'high',
};

const TRANSLATE_PROMPT_PATH = 'asset/translate_prompts.txt';
const TRANSLATION_TERMS_PATH = 'asset/translation_terms.json';
const TITLE_PROMPT_PATH = 'asset/title_prompts.txt';
const REGENERATE_TITLE_PROMPT_PATH = 'asset/title_regenerate_prompts.txt';
const cachedPrompts = new Map<string, string>();
const loadingPrompts = new Map<string, Promise<string>>();
const DEFAULT_GEMINI_MODEL = 'gemini-3.1-flash-lite-preview';
const DEFAULT_TITLE_GEMINI_MODEL = 'gemini-3.1-pro-preview';
const TERM_PLACEHOLDER_RE = /\[\[\[EG_TERM_\d{4}\]\]\]/g;
const TITLE_HISTORY_ARTICLE_SAMPLE_CHARS = 2000;
const TITLE_OUTPUT_REPAIR_PROMPT = [
  '上一条输出还混入了提示词里的说明词、草稿标签或英文释义，不是最终标题。',
  '请继续基于同一篇文章，只输出 1 条自然、完整、可以直接发布的中文标题。',
  '把说明词替换成文章里的具体对象和具体变化，例如把“某个变化”换成真实变化，把“利益点”换成税单、月供、持有成本等具体对象。',
  '只输出一个 JSON 对象，不要输出 Markdown 代码块、Draft、候选编号、引号、括号释义、方括号或其他说明文字。',
  'JSON 格式固定为：{"title":"这里放最终标题"}。',
].join('\n');
const LEGACY_MODEL_MAP: Record<string, string> = {
  // Gemini 3 Pro Preview is retired; transparently upgrade to 3.1.
  'gemini-3-pro-preview': 'gemini-3.1-pro-preview',
  // Migrate removed preview option to the current low-cost translation default.
  'gemini-3-flash-preview': DEFAULT_GEMINI_MODEL,
};

export function __resetTranslatorAssetCacheForTests() {
  cachedPrompts.clear();
  loadingPrompts.clear();
}

function buildTranslationPrompt(
  template: string,
  blockPayload: string,
  meta: { sourceUrl?: string; fallbackTitle?: string }
) {
  const parts = [template.trim()];
  parts.push(BLOCK_PROTOCOL_INSTRUCTIONS);
  if (meta.fallbackTitle) parts.push(`原文标题：${meta.fallbackTitle}`);
  if (meta.sourceUrl) parts.push(`原文链接：${meta.sourceUrl}`);
  parts.push('');
  parts.push('待翻译正文（请严格按 BLOCK 协议返回）：');
  parts.push(blockPayload);
  return parts.join('\n');
}

function buildPromptFromTemplate(
  template: string,
  meta: { fallbackTitle?: string; sourceUrl?: string },
  fallbackTitleLabel: string
) {
  const lines = [template.trim()];
  if (meta.fallbackTitle) lines.push(`${fallbackTitleLabel}${meta.fallbackTitle}`);
  if (meta.sourceUrl) lines.push(`原文链接：${meta.sourceUrl}`);
  return lines.join('\n');
}

function buildTitleGenerationPrompt(
  template: string,
  articleText: string,
  meta: { fallbackTitle?: string; sourceUrl?: string }
) {
  const lines = [buildPromptFromTemplate(template, meta, '原文标题（仅供参考）：')];
  lines.push('');
  lines.push('已翻译中文全文（请基于全文信息生成标题）：');
  lines.push(articleText.trim());
  return lines.join('\n');
}

function buildTitleHistorySeedPrompt(
  articleText: string,
  meta: { fallbackTitle?: string; sourceUrl?: string }
) {
  const sample = articleText.trim().slice(0, TITLE_HISTORY_ARTICLE_SAMPLE_CHARS).trim();
  const lines: string[] = [];
  if (meta.fallbackTitle) lines.push(`原文标题（仅供参考）：${meta.fallbackTitle}`);
  if (meta.sourceUrl) lines.push(`原文链接：${meta.sourceUrl}`);
  lines.push('已翻译中文正文摘录（供标题再生参考）：');
  lines.push(sample);
  return lines.join('\n');
}

function stripTitleLineDecorations(line: string): string {
  return line
    .trim()
    .replace(/^\s*(?:[-*•]+|\d+[.)])\s*/u, '')
    .replace(/^\s*(?:draft|草稿|候选|标题|版本)\s*[A-Z0-9-]*\s*(?:[：:]|\s[-—])\*?\s*/iu, '')
    .replace(/\s*[\(（]\s*\d+\s*(?:chars?|characters?|字|字符)\s*[\)）]\s*$/iu, '')
    .replace(/\s*[\(（][A-Za-z][A-Za-z0-9/&'",.:;!?‘’\-\s]{2,}[\)）]\.?\s*$/u, '')
    .replace(/[“”‘’"]/gu, '')
    .replace(/^[`'*]+/u, '')
    .replace(/[`'*]+$/u, '')
    .trim();
}

function extractTitleFromJson(rawText: string): string | null {
  const normalized = rawText
    .trim()
    .replace(/^```(?:json)?\s*/iu, '')
    .replace(/\s*```$/u, '')
    .trim();
  const candidates = [normalized];
  const objectMatch = normalized.match(/\{[\s\S]*\}/u);
  if (objectMatch && objectMatch[0] !== normalized) {
    candidates.push(objectMatch[0]);
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as { title?: unknown };
      if (typeof parsed?.title === 'string' && parsed.title.trim()) {
        return parsed.title.trim();
      }
    } catch {
      // Ignore invalid JSON fragments and fall back to plain-text sanitation.
    }
  }
  return null;
}

function isMetaTitleLine(line: string): boolean {
  return /^(?:普通|更吸引人|输出要求|任务目标|本次目标|硬约束|优先级|强化方向|参考句式|参考思路|正向例子|正反例)[：:]/u.test(line);
}

function isPlaceholderTitleLine(line: string): boolean {
  return /[\[\]]/.test(line) || /(某个变化|某个政策|某个州|利益点)/u.test(line);
}

function isPromptEchoTitleLine(line: string): boolean {
  return /(买卖判断|买房或卖房的判断|替换思路标签|不是标题的一部分|已翻译中文全文|原文标题|参考思路)/u.test(line);
}

function isLikelyIncompleteTitle(rawText: string, title: string): boolean {
  const trimmed = title.trim();
  if (!trimmed) return true;
  if (/[，、：:（\(【\["“‘]$/u.test(trimmed)) return true;
  if (/(?:接下来的|你的|他们的|我们的|这次的|现在的|正在|如果你|会不会|为什么会|怎么会)$/u.test(trimmed)) {
    return true;
  }
  const normalizedRaw = rawText.trim();
  if ((normalizedRaw.includes('{') || /"title"\s*:/u.test(normalizedRaw)) && !extractTitleFromJson(normalizedRaw)) {
    return true;
  }
  return false;
}

function shouldRepairTitle(rawText: string, title: string): boolean {
  const trimmed = title.trim();
  if (!trimmed) return true;
  if (isMetaTitleLine(trimmed) || isPlaceholderTitleLine(trimmed) || isPromptEchoTitleLine(trimmed)) return true;
  if (isLikelyIncompleteTitle(rawText, trimmed)) return true;
  if (/[\(（][A-Za-z][A-Za-z0-9/&'",.:;!?‘’\-\s]{2,}[\)）]\.?\s*$/u.test(rawText)) return true;
  return false;
}

function sanitizeGeneratedTitle(rawText: string): string {
  const normalized = rawText
    .replace(/\r/g, '\n')
    .replace(/\*+\s*Draft\s*\d+\s*:\s*\*+/giu, '\n')
    .replace(/\bDraft\s*\d+\s*:\s*/giu, '\n')
    .trim();

  const lines = normalized
    .split('\n')
    .map(stripTitleLineDecorations)
    .filter(Boolean);

  const scored = lines
    .map((line, index) => {
      let score = 0;
      if (/[\u4e00-\u9fff]/u.test(line)) score += 3;
      if (line.length >= 8 && line.length <= 50) score += 4;
      else if (line.length <= 80) score += 1;
      if (/(你|你的)/u.test(line)) score += 1;
      if (/[，、？]/u.test(line)) score += 1;
      if (isMetaTitleLine(line)) score -= 6;
      if (isPlaceholderTitleLine(line)) score -= 6;
      if (isPromptEchoTitleLine(line)) score -= 6;
      return { line, score, index };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => (b.score - a.score) || (b.index - a.index));

  if (scored.length > 0) {
    return scored[0].line;
  }

  return stripTitleLineDecorations(normalized.split('\n').find(Boolean) ?? normalized);
}

function extractTitleFromModelResponse(rawText: string): string {
  const jsonTitle = extractTitleFromJson(rawText);
  return sanitizeGeneratedTitle(jsonTitle ?? rawText);
}

function cloneHistoryEntry(entry: ChatHistory): ChatHistory {
  return {
    role: entry.role,
    parts: entry.parts.map((part) => ({ text: part.text })),
  };
}

function compactTitleHistory(
  history: ChatHistory[],
  latestTitleText?: string,
  seedOverrideText?: string
): ChatHistory[] {
  if (!history.length && !latestTitleText) return [];

  const seedMessage = history.find((entry) => entry.role === 'user');
  const resolvedSeedMessage = seedOverrideText?.trim()
    ? { role: 'user' as const, parts: [{ text: seedOverrideText.trim() }] }
    : seedMessage;
  const resolvedTitle =
    latestTitleText?.trim()
      ? { role: 'model' as const, parts: [{ text: latestTitleText.trim() }] }
      : [...history].reverse().find((entry) => entry.role === 'model' && entry.parts.some((part) => part.text.trim()));

  if (resolvedSeedMessage && resolvedTitle) {
    return [cloneHistoryEntry(resolvedSeedMessage), cloneHistoryEntry(resolvedTitle)];
  }
  if (resolvedSeedMessage) {
    return [cloneHistoryEntry(resolvedSeedMessage)];
  }
  if (resolvedTitle) {
    return [cloneHistoryEntry(resolvedTitle)];
  }
  return [];
}

interface TermRestoreFailure {
  sourceBlock: TranslationBlock;
  translatedText: string;
  errors: string[];
  missingPlaceholders: string[];
}

interface HeadingTranslationFailure {
  sourceBlock: TranslationBlock;
  translatedText: string;
}

interface FinalizedBlockTranslationResult {
  ok: boolean;
  text?: string;
  rebuildErrors: string[];
  restoreErrors: string[];
  termFailures: TermRestoreFailure[];
  headingFailures: HeadingTranslationFailure[];
}

export class TranslatorService implements ITranslatorService {
  constructor(
    private readonly client: GeminiClient,
    private readonly settings: () => Promise<AppSettings>
  ) { }

  private logModelUsage(stage: string, model: string, config: Record<string, unknown>) {
    if (typeof console === 'undefined') return;
    const thinkingLevel =
      (config.thinkingConfig as { thinkingLevel?: string } | undefined)?.thinkingLevel ?? 'unknown';
    console.log(`[translator] ${stage} model=${model} thinkingLevel=${thinkingLevel}`);
  }

  private async requestTitleWithRepair(
    chat: ReturnType<GeminiClient['createChat']>,
    message: string,
    config: Record<string, unknown>
  ): Promise<{ title: string; history: ChatHistory[] }> {
    let result = await chat.sendMessage({ message, config });
    if (!result.text) throw new Error(result.finishReason ?? 'empty_response');

    let title = extractTitleFromModelResponse(result.text);
    if (!shouldRepairTitle(result.text, title)) {
      return { title, history: result.history };
    }

    result = await chat.sendMessage({ message: TITLE_OUTPUT_REPAIR_PROMPT, config });
    if (!result.text) throw new Error(result.finishReason ?? 'empty_response');
    title = extractTitleFromModelResponse(result.text);
    return { title, history: result.history };
  }

  private normalizeRealtorAttributions(sourceBlocks: TranslationBlock[], translatedMarkdown: string): string {
    const translatedBlocks = markdownToTranslationBlocks(translatedMarkdown);
    if (translatedBlocks.length !== sourceBlocks.length) {
      return translatedMarkdown;
    }

    const normalizedBlocks = translatedBlocks.map((block, index) => {
      const source = sourceBlocks[index];
      if (!source || source.kind !== block.kind) return block;
      if (block.kind !== 'paragraph') return block;

      const text = this.normalizeRealtorAttributionText(source.text, block.text);
      if (text === block.text) return block;
      return { ...block, text };
    });

    return normalizedBlocks
      .map((block) => {
        if (block.kind === 'heading') {
          return `${'#'.repeat(block.level ?? 2)} ${block.text}`;
        }
        if (block.kind === 'image') {
          return block.sourceMarkdown;
        }
        return block.text;
      })
      .join('\n\n');
  }

  private normalizeRealtorAttributionText(sourceText: string, translatedText: string): string {
    const normalizedSource = sourceText.replace(/®/g, '');
    const realtorSource = 'Realtor\\.com(?:®)?';
    const reportingVerb = '(表示|称|说道|说|讲道|指出|解释道|补充道|补充说|写道)';
    let text = translatedText;

    const hasSimpleRealtorAttribution = new RegExp(
      `\\b(?:tells|told|said\\s+to)\\s+${realtorSource}\\b`,
      'i'
    ).test(normalizedSource);
    const hasInterviewRealtorAttribution = new RegExp(
      `\\b(?:speaking\\s+to|in\\s+an\\s+interview\\s+with)\\s+${realtorSource}\\b`,
      'i'
    ).test(normalizedSource);

    if (hasSimpleRealtorAttribution) {
      text = text
        .replace(new RegExp(`(?:对|向)\\s*${realtorSource}\\s*${reportingVerb}`, 'g'), '$1')
        .replace(new RegExp(`(?:在)?接受\\s*${realtorSource}\\s*采访时\\s*${reportingVerb}`, 'g'), '$1')
        .replace(new RegExp(`告诉\\s*${realtorSource}`, 'g'), '表示');
    }

    if (hasInterviewRealtorAttribution) {
      text = text
        .replace(
          new RegExp(`(?:对|向)\\s*${realtorSource}\\s*${reportingVerb}`, 'g'),
          '在接受 Realtor.com 采访时$1'
        )
        .replace(new RegExp(`告诉\\s*${realtorSource}`, 'g'), '在接受 Realtor.com 采访时表示');
    }

    return text
      .replace(/\s{2,}/g, ' ')
      .replace(/，\s*(表示|称|说道|说|讲道|指出|解释道|补充道|补充说|写道)/g, '，$1')
      .trim();
  }

  private async getModel(): Promise<string> {
    const s = await this.settings();
    const configuredModel = s.geminiModel?.trim();
    if (!configuredModel) return DEFAULT_GEMINI_MODEL;
    return LEGACY_MODEL_MAP[configuredModel] ?? configuredModel;
  }

  private async getTitleModel(): Promise<string> {
    return LEGACY_MODEL_MAP[DEFAULT_TITLE_GEMINI_MODEL] ?? DEFAULT_TITLE_GEMINI_MODEL;
  }

  /**
   * 根据模型类型获取合适的 thinkingLevel
   * - gemini-3.1-flash-lite-preview: 'minimal' (最低推理成本)
   * - gemini-3.1-pro-preview: 'high' (深度推理)
   * - other flash models: 'low' (快速响应)
   */
  private getThinkingLevelForModel(model: string): 'high' | 'low' | 'minimal' {
    if (model.includes('flash-lite')) {
      return 'minimal';
    }
    if (model.includes('flash')) {
      return 'low'; // flash 模型使用低思考
    }
    return 'high'; // pro 模型使用高思考
  }

  private mergeConfig(defaults: GenerationConfig, overrides?: GenerationConfig, model?: string) {
    // 如果提供了模型名称，根据模型动态设置 thinkingLevel
    const thinkingLevel = model
      ? this.getThinkingLevelForModel(model)
      : (overrides?.thinkingLevel ?? defaults.thinkingLevel ?? 'high');

    return {
      temperature: overrides?.temperature ?? defaults.temperature,
      topP: overrides?.topP ?? defaults.topP,
      topK: overrides?.topK ?? defaults.topK,
      maxOutputTokens: overrides?.maxOutputTokens ?? defaults.maxOutputTokens,
      thinkingConfig: {
        thinkingLevel,
      },
      systemInstruction: overrides?.systemInstruction,
    };
  }

  private async loadPrompt(promptPath: string): Promise<string> {
    const cached = cachedPrompts.get(promptPath);
    if (cached) return cached;
    const loading = loadingPrompts.get(promptPath);
    if (loading) return loading;
    const pending = (async () => {
      const url = chrome.runtime.getURL(promptPath);
      const resp = await fetch(url);
      if (!resp.ok) throw new Error(`unable_to_load_prompt_${resp.status}`);
      const text = await resp.text();
      cachedPrompts.set(promptPath, text);
      return text;
    })().finally(() => {
      loadingPrompts.delete(promptPath);
    });
    loadingPrompts.set(promptPath, pending);
    return pending;
  }

  private async ensureApiKey() {
    const s = await this.settings();
    if (!s.geminiApiKey) throw new Error('gemini_api_key_missing');
  }

  private async loadTranslationTerms(): Promise<TranslationTermsConfig> {
    const text = await this.loadPrompt(TRANSLATION_TERMS_PATH);
    if (!text.trim()) return {};
    const parsed = JSON.parse(text) as TranslationTermsConfig;
    return {
      glossary: parsed.glossary ?? [],
      doNotTranslate: parsed.doNotTranslate ?? [],
    };
  }

  private async translateWithBlockProtocol(args: {
    model: string;
    mergedConfig: Record<string, unknown>;
    promptTemplate: string;
    sourceBlocks: TranslationBlock[];
    termProtection: PreparedTranslationTerms;
    meta: { sourceUrl?: string; fallbackTitle?: string };
  }): Promise<string> {
    const serializedBlocks = serializeTranslationBlocks(args.sourceBlocks);
    const prompt = buildTranslationPrompt(args.promptTemplate, serializedBlocks, args.meta);
    const initial = await this.client.generateContent({
      model: args.model,
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      config: args.mergedConfig,
    });
    if (!initial.text) throw new Error(initial.finishReason ?? 'empty_response');

    const initialFinalized = this.finalizeTranslatedBlocks({
      translatedBlockOutput: initial.text,
      sourceBlocks: args.sourceBlocks,
      replacements: args.termProtection.replacements,
    });
    if (initialFinalized.ok) {
      return initialFinalized.text ?? '';
    }
    if (initialFinalized.headingFailures.length) {
      return this.repairHeadingFailures({
        model: args.model,
        mergedConfig: args.mergedConfig,
        promptTemplate: args.promptTemplate,
        serializedBlocks,
        brokenOutput: initial.text,
        meta: args.meta,
        headingFailures: initialFinalized.headingFailures,
        sourceBlocks: args.sourceBlocks,
        replacements: args.termProtection.replacements,
      });
    }
    const restoreError = initialFinalized.restoreErrors[0];

    const repaired = await this.repairTranslatedBlocks({
      model: args.model,
      mergedConfig: args.mergedConfig,
      promptTemplate: args.promptTemplate,
      serializedBlocks,
      brokenOutput: initial.text,
      meta: args.meta,
    });
    const repairedFinalized = this.finalizeTranslatedBlocks({
      translatedBlockOutput: repaired,
      sourceBlocks: args.sourceBlocks,
      replacements: args.termProtection.replacements,
    });
    if (repairedFinalized.ok) {
      return repairedFinalized.text ?? '';
    }

    const repairableFailures = repairedFinalized.termFailures.filter(
      (failure) => failure.missingPlaceholders.length > 0
    );
    if (repairableFailures.length) {
      const termRepaired = await this.repairDroppedTermBlocks({
        model: args.model,
        mergedConfig: args.mergedConfig,
        promptTemplate: args.promptTemplate,
        serializedBlocks,
        brokenOutput: repaired,
        meta: args.meta,
        termFailures: repairableFailures,
        termProtection: args.termProtection,
      });
      const termRepairedFinalized = this.finalizeTranslatedBlocks({
        translatedBlockOutput: termRepaired,
        sourceBlocks: args.sourceBlocks,
        replacements: args.termProtection.replacements,
      });
      if (termRepairedFinalized.ok) {
        return termRepairedFinalized.text ?? '';
      }
      if (termRepairedFinalized.headingFailures.length) {
        return this.repairHeadingFailures({
          model: args.model,
          mergedConfig: args.mergedConfig,
          promptTemplate: args.promptTemplate,
          serializedBlocks,
          brokenOutput: termRepaired,
          meta: args.meta,
          headingFailures: termRepairedFinalized.headingFailures,
          sourceBlocks: args.sourceBlocks,
          replacements: args.termProtection.replacements,
        });
      }
      throw new Error(
        termRepairedFinalized.restoreErrors[0]
          ?? termRepairedFinalized.rebuildErrors[0]
          ?? 'translation_term_restore_invalid'
      );
    }

    if (repairedFinalized.headingFailures.length) {
      return this.repairHeadingFailures({
        model: args.model,
        mergedConfig: args.mergedConfig,
        promptTemplate: args.promptTemplate,
        serializedBlocks,
        brokenOutput: repaired,
        meta: args.meta,
        headingFailures: repairedFinalized.headingFailures,
        sourceBlocks: args.sourceBlocks,
        replacements: args.termProtection.replacements,
      });
    }

    throw new Error(
      repairedFinalized.rebuildErrors[0]
        ?? repairedFinalized.restoreErrors[0]
        ?? restoreError
        ?? 'translation_block_protocol_invalid'
    );
  }

  private async repairTranslatedBlocks(args: {
    model: string;
    mergedConfig: Record<string, unknown>;
    promptTemplate: string;
    serializedBlocks: string;
    brokenOutput: string;
    meta: { sourceUrl?: string; fallbackTitle?: string };
  }): Promise<string> {
    const parts = [args.promptTemplate.trim(), BLOCK_PROTOCOL_REPAIR_INSTRUCTIONS];
    if (args.meta.fallbackTitle) parts.push(`原文标题：${args.meta.fallbackTitle}`);
    if (args.meta.sourceUrl) parts.push(`原文链接：${args.meta.sourceUrl}`);
    parts.push('');
    parts.push('原始待翻译正文（BLOCK 协议）：');
    parts.push(args.serializedBlocks);
    parts.push('');
    parts.push('你上一次错误的输出（仅供参考，不要沿用其错误格式）：');
    parts.push(args.brokenOutput);
    const repaired = await this.client.generateContent({
      model: args.model,
      contents: [{ role: 'user', parts: [{ text: parts.join('\n') }] }],
      config: args.mergedConfig,
    });
    if (!repaired.text) throw new Error(repaired.finishReason ?? 'empty_response');
    return repaired.text;
  }

  private finalizeTranslatedBlocks(args: {
    translatedBlockOutput: string;
    sourceBlocks: TranslationBlock[];
    replacements: Map<string, PreparedTermReplacement>;
  }): FinalizedBlockTranslationResult {
    const rebuilt = rebuildMarkdownFromTranslatedBlocks(args.sourceBlocks, args.translatedBlockOutput);
    if (!rebuilt.ok) {
      return {
        ok: false,
        rebuildErrors: rebuilt.errors,
        restoreErrors: [],
        termFailures: [],
        headingFailures: [],
      };
    }

    const restored = this.restoreTermsByBlock(rebuilt.markdown ?? '', args.sourceBlocks, args.replacements);
    if (!restored.ok) {
      return {
        ok: false,
        rebuildErrors: [],
        restoreErrors: restored.errors,
        termFailures: restored.failures,
        headingFailures: [],
      };
    }

    const headingFailures = this.findUntranslatedHeadingBlocks(restored.text ?? '', args.sourceBlocks);
    if (headingFailures.length) {
      return {
        ok: false,
        text: restored.text,
        rebuildErrors: [],
        restoreErrors: [],
        termFailures: [],
        headingFailures,
      };
    }

    return {
      ok: true,
      text: restored.text ?? '',
      rebuildErrors: [],
      restoreErrors: [],
      termFailures: [],
      headingFailures: [],
    };
  }

  private findUntranslatedHeadingBlocks(
    translatedMarkdown: string,
    sourceBlocks: TranslationBlock[]
  ): HeadingTranslationFailure[] {
    const translatedBlocks = markdownToTranslationBlocks(translatedMarkdown);
    if (translatedBlocks.length !== sourceBlocks.length) {
      return [];
    }

    const failures: HeadingTranslationFailure[] = [];
    sourceBlocks.forEach((sourceBlock, index) => {
      if (sourceBlock.kind !== 'heading') return;
      const translatedBlock = translatedBlocks[index];
      if (!translatedBlock || translatedBlock.kind !== 'heading') return;
      if (!this.isHeadingEffectivelyUntranslated(sourceBlock.text, translatedBlock.text)) return;
      failures.push({
        sourceBlock,
        translatedText: translatedBlock.text,
      });
    });
    return failures;
  }

  private isHeadingEffectivelyUntranslated(sourceText: string, translatedText: string): boolean {
    if (!/[A-Za-z]{3,}/.test(sourceText)) return false;
    if (/[一-龥]/.test(translatedText)) return false;
    return this.normalizeHeadingForComparison(sourceText) === this.normalizeHeadingForComparison(translatedText);
  }

  private normalizeHeadingForComparison(text: string): string {
    return text
      .replace(/['"`‘’“”]/g, '')
      .replace(/\s+/g, ' ')
      .replace(/[?!？！.,，:：;；()[\]{}]/g, '')
      .trim()
      .toLowerCase();
  }

  private restoreTermsByBlock(
    translatedMarkdown: string,
    sourceBlocks: TranslationBlock[],
    replacements: Map<string, PreparedTermReplacement>
  ): { ok: boolean; text?: string; errors: string[]; failures: TermRestoreFailure[] } {
    if (!replacements.size) {
      return { ok: true, text: translatedMarkdown, errors: [], failures: [] };
    }

    const translatedBlocks = markdownToTranslationBlocks(translatedMarkdown);
    if (translatedBlocks.length !== sourceBlocks.length) {
      return {
        ok: false,
        errors: ['translation_term_block_count_mismatch'],
        failures: [],
      };
    }

    const failures: TermRestoreFailure[] = [];
    const outputBlocks: string[] = [];

    sourceBlocks.forEach((sourceBlock, index) => {
      if (sourceBlock.kind === 'image') {
        outputBlocks.push(sourceBlock.sourceMarkdown);
        return;
      }

      const translatedBlock = translatedBlocks[index];
      if (!translatedBlock || translatedBlock.kind !== sourceBlock.kind) {
        failures.push({
          sourceBlock,
          translatedText: translatedBlock?.text ?? '',
          errors: [`translation_term_block_mismatch_${sourceBlock.id}`],
          missingPlaceholders: [],
        });
        return;
      }

      const placeholders = sourceBlock.text.match(TERM_PLACEHOLDER_RE) ?? [];
      let restoredText = translatedBlock.text;

      if (placeholders.length) {
        const blockReplacements = new Map<string, PreparedTermReplacement>();
        placeholders.forEach((placeholder) => {
          const replacement = replacements.get(placeholder);
          if (replacement) blockReplacements.set(placeholder, replacement);
        });

        const restored = restoreTranslationTerms(translatedBlock.text, blockReplacements);
        if (!restored.ok) {
          failures.push({
            sourceBlock,
            translatedText: translatedBlock.text,
            errors: restored.errors,
            missingPlaceholders: restored.errors
              .filter((error) => error.startsWith('missing_term_placeholder_'))
              .map((error) => error.replace('missing_term_placeholder_', '')),
          });
          return;
        }
        restoredText = restored.text ?? translatedBlock.text;
      }

      outputBlocks.push(
        sourceBlock.kind === 'heading'
          ? `${'#'.repeat(sourceBlock.level ?? 2)} ${restoredText}`
          : restoredText
      );
    });

    if (failures.length) {
      return {
        ok: false,
        errors: Array.from(new Set(failures.flatMap((failure) => failure.errors))),
        failures,
      };
    }

    return {
      ok: true,
      text: outputBlocks.join('\n\n'),
      errors: [],
      failures: [],
    };
  }

  private async repairDroppedTermBlocks(args: {
    model: string;
    mergedConfig: Record<string, unknown>;
    promptTemplate: string;
    serializedBlocks: string;
    brokenOutput: string;
    meta: { sourceUrl?: string; fallbackTitle?: string };
    termFailures: TermRestoreFailure[];
    termProtection: PreparedTranslationTerms;
  }): Promise<string> {
    const parts = [args.promptTemplate.trim(), BLOCK_PROTOCOL_REPAIR_INSTRUCTIONS];
    if (args.meta.fallbackTitle) parts.push(`原文标题：${args.meta.fallbackTitle}`);
    if (args.meta.sourceUrl) parts.push(`原文链接：${args.meta.sourceUrl}`);
    parts.push('');
    parts.push('以下 block 丢失了必须原样保留的术语占位符。请重新输出完整合法的 BLOCK 结果，并重点修复这些 block：');
    args.termFailures.forEach((failure) => {
      const labels = (failure.missingPlaceholders.length
        ? failure.missingPlaceholders
        : failure.sourceBlock.text.match(TERM_PLACEHOLDER_RE) ?? []
      ).map((placeholder) => {
        const replacement = args.termProtection.replacements.get(placeholder);
        return replacement ? `${placeholder}（${replacement.source}）` : placeholder;
      });
      parts.push(`- BLOCK ${failure.sourceBlock.id}: 必须保留 ${labels.join('，')}`);
      parts.push(`  该 block 原文：${failure.sourceBlock.text}`);
      parts.push(`  你上一次的错误译文：${failure.translatedText}`);
    });
    parts.push('');
    parts.push('修复要求：');
    parts.push('1. 上述 placeholder 必须保留在对应 block 内，不得删除、改写、拆分或移动到其他 block。');
    parts.push('2. 不要用“该机构”“该公司”“其”等指代替代这些 placeholder。');
    parts.push('3. 仍然必须输出完整的全部 block，不要只返回局部。');
    parts.push('');
    parts.push('原始待翻译正文（BLOCK 协议）：');
    parts.push(args.serializedBlocks);
    parts.push('');
    parts.push('你上一次错误的输出（仅供参考，不要沿用其错误）：');
    parts.push(args.brokenOutput);

    const repaired = await this.client.generateContent({
      model: args.model,
      contents: [{ role: 'user', parts: [{ text: parts.join('\n') }] }],
      config: args.mergedConfig,
    });
    if (!repaired.text) throw new Error(repaired.finishReason ?? 'empty_response');
    return repaired.text;
  }

  private async repairHeadingFailures(args: {
    model: string;
    mergedConfig: Record<string, unknown>;
    promptTemplate: string;
    serializedBlocks: string;
    brokenOutput: string;
    meta: { sourceUrl?: string; fallbackTitle?: string };
    headingFailures: HeadingTranslationFailure[];
    sourceBlocks: TranslationBlock[];
    replacements: Map<string, PreparedTermReplacement>;
  }): Promise<string> {
    const headingRepaired = await this.repairUntranslatedHeadingBlocks({
      model: args.model,
      mergedConfig: args.mergedConfig,
      promptTemplate: args.promptTemplate,
      serializedBlocks: args.serializedBlocks,
      brokenOutput: args.brokenOutput,
      meta: args.meta,
      headingFailures: args.headingFailures,
    });
    const finalized = this.finalizeTranslatedBlocks({
      translatedBlockOutput: headingRepaired,
      sourceBlocks: args.sourceBlocks,
      replacements: args.replacements,
    });
    if (finalized.ok) {
      return finalized.text ?? '';
    }
    throw new Error(
      finalized.headingFailures[0]
        ? `untranslated_heading_block_${finalized.headingFailures[0].sourceBlock.id}`
        : finalized.restoreErrors[0]
          ?? finalized.rebuildErrors[0]
          ?? 'translation_heading_repair_invalid'
    );
  }

  private async repairUntranslatedHeadingBlocks(args: {
    model: string;
    mergedConfig: Record<string, unknown>;
    promptTemplate: string;
    serializedBlocks: string;
    brokenOutput: string;
    meta: { sourceUrl?: string; fallbackTitle?: string };
    headingFailures: HeadingTranslationFailure[];
  }): Promise<string> {
    const parts = [args.promptTemplate.trim(), BLOCK_PROTOCOL_REPAIR_INSTRUCTIONS];
    if (args.meta.fallbackTitle) parts.push(`原文标题：${args.meta.fallbackTitle}`);
    if (args.meta.sourceUrl) parts.push(`原文链接：${args.meta.sourceUrl}`);
    parts.push('');
    parts.push('以下 HEADING block 仍然保留英文原文或基本未翻译。请重新输出完整合法的 BLOCK 结果，并重点修复这些标题：');
    args.headingFailures.forEach((failure) => {
      parts.push(`- BLOCK ${failure.sourceBlock.id}: 原文标题：${failure.sourceBlock.text}`);
      parts.push(`  你上一次的错误译文：${failure.translatedText}`);
    });
    parts.push('');
    parts.push('修复要求：');
    parts.push('1. 上述 HEADING block 必须翻译成自然、简洁的中文标题。');
    parts.push('2. 仍然必须输出完整的全部 block，不要只返回局部。');
    parts.push('3. 保留全部 BLOCK 标记、BLOCK ID、IMAGE block 和术语占位符。');
    parts.push('');
    parts.push('原始待翻译正文（BLOCK 协议）：');
    parts.push(args.serializedBlocks);
    parts.push('');
    parts.push('你上一次错误的输出（仅供参考，不要沿用其错误）：');
    parts.push(args.brokenOutput);

    const repaired = await this.client.generateContent({
      model: args.model,
      contents: [{ role: 'user', parts: [{ text: parts.join('\n') }] }],
      config: args.mergedConfig,
    });
    if (!repaired.text) throw new Error(repaired.finishReason ?? 'empty_response');
    return repaired.text;
  }

  async translateArticle(params: {
    markdownContent: string;
    sourceUrl?: string;
    fallbackTitle?: string;
    config?: GenerationConfig;
  }): Promise<{ text: string; conversation: ChatHistory[] }> {
    await this.ensureApiKey();
    const model = await this.getModel();
    const mergedConfig = this.mergeConfig(DEFAULT_TRANSLATE_CONFIG, params.config, model);
    this.logModelUsage('translateArticle', model, mergedConfig);
    const promptTemplate = await this.loadPrompt(TRANSLATE_PROMPT_PATH);
    const sourceBlocks = markdownToTranslationBlocks(params.markdownContent);
    const termProtection = prepareTranslationTerms(sourceBlocks, await this.loadTranslationTerms());
    const serializedBlocks = serializeTranslationBlocks(termProtection.blocks);
    const userText = buildTranslationPrompt(promptTemplate, serializedBlocks, params);
    const userMessage: ChatHistory = { role: 'user', parts: [{ text: userText }] };
    const translatedMarkdown = await this.translateWithBlockProtocol({
      model,
      mergedConfig,
      promptTemplate,
      sourceBlocks: termProtection.blocks,
      termProtection,
      meta: params,
    });
    const normalizedMarkdown = this.normalizeRealtorAttributions(sourceBlocks, translatedMarkdown);
    const modelMessage: ChatHistory = { role: 'model', parts: [{ text: normalizedMarkdown }] };
    return { text: normalizedMarkdown, conversation: [userMessage, modelMessage] };
  }

  async startTitleGeneration(params: {
    articleText: string;
    sourceUrl?: string;
    fallbackTitle?: string;
    config?: GenerationConfig;
  }): Promise<{ title: string; history: ChatHistory[] }> {
    await this.ensureApiKey();
    const model = await this.getTitleModel();
    const mergedConfig = this.mergeConfig(DEFAULT_TITLE_CONFIG, params.config, model);
    this.logModelUsage('startTitleGeneration', model, mergedConfig);
    const chat = this.client.createChat({ model });
    const promptTemplate = await this.loadPrompt(TITLE_PROMPT_PATH);
    const prompt = buildTitleGenerationPrompt(promptTemplate, params.articleText, {
      fallbackTitle: params.fallbackTitle,
      sourceUrl: params.sourceUrl,
    });
    const result = await this.requestTitleWithRepair(chat, prompt, mergedConfig);
    const compactSeed = buildTitleHistorySeedPrompt(params.articleText, {
      fallbackTitle: params.fallbackTitle,
      sourceUrl: params.sourceUrl,
    });
    return { title: result.title, history: compactTitleHistory(result.history, result.title, compactSeed) };
  }

  async regenerateTitle(
    currentHistory: ChatHistory[],
    meta?: { sourceUrl?: string; fallbackTitle?: string; config?: GenerationConfig }
  ): Promise<{ title: string; history: ChatHistory[] }> {
    if (!currentHistory || currentHistory.length === 0) {
      throw new Error('title_history_missing');
    }
    await this.ensureApiKey();
    const model = await this.getTitleModel();
    const mergedConfig = this.mergeConfig(DEFAULT_TITLE_CONFIG, meta?.config, model);
    this.logModelUsage('regenerateTitle', model, mergedConfig);
    const compactHistory = compactTitleHistory(currentHistory);
    const chat = this.client.createChat({ model, history: compactHistory });
    const promptTemplate = await this.loadPrompt(REGENERATE_TITLE_PROMPT_PATH);
    const prompt = buildPromptFromTemplate(promptTemplate, meta ?? {}, '原文标题（仅参考）：');
    const result = await this.requestTitleWithRepair(chat, prompt, mergedConfig);
    return { title: result.title, history: compactTitleHistory(compactHistory, result.title) };
  }
}

// Fetch-based Gemini client to avoid dynamic import in SW
export async function createGeminiClient(apiKey: string): Promise<GeminiClient> {
  const endpoint = 'https://generativelanguage.googleapis.com/v1beta';
  const MAX_RETRIES = 3;
  const BASE_BACKOFF_MS = 1200;
  const MAX_BACKOFF_MS = 8000;
  const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

  const getRetryAfterMs = (headerValue: string | null): number | null => {
    if (!headerValue) return null;
    const sec = Number(headerValue);
    if (Number.isFinite(sec)) return Math.max(0, Math.floor(sec * 1000));
    const dateMs = Date.parse(headerValue);
    if (Number.isNaN(dateMs)) return null;
    return Math.max(0, dateMs - Date.now());
  };

  const getBackoffMs = (attempt: number) => {
    const exp = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** attempt);
    const jitter = Math.floor(exp * 0.2 * Math.random());
    return exp + jitter;
  };

  const call = async (model: string, contents: unknown[], config?: Record<string, unknown>) => {
    let lastNetworkError: Error | null = null;
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
      let resp: Response;
      try {
        resp = await fetch(`${endpoint}/models/${model}:generateContent?key=${apiKey}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contents, generationConfig: config }),
        });
      } catch (err) {
        lastNetworkError = err instanceof Error ? err : new Error(String(err));
        if (attempt < MAX_RETRIES) {
          const waitMs = getBackoffMs(attempt);
          globalThis.console?.warn?.(
            `[gemini] network error, retry in ${waitMs}ms (${attempt + 1}/${MAX_RETRIES}): ${lastNetworkError.message}`
          );
          await sleep(waitMs);
          continue;
        }
        throw lastNetworkError;
      }

      if (!resp.ok) {
        const txt = await resp.text();
        if (attempt < MAX_RETRIES && RETRYABLE_STATUS.has(resp.status)) {
          const retryAfterMs = getRetryAfterMs(resp.headers.get('retry-after'));
          const waitMs = retryAfterMs ?? getBackoffMs(attempt);
          globalThis.console?.warn?.(
            `[gemini] status ${resp.status}, retry in ${waitMs}ms (${attempt + 1}/${MAX_RETRIES})`
          );
          await sleep(waitMs);
          continue;
        }
        throw new Error(`got status: ${resp.status} . ${txt}`);
      }

      const data = (await resp.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
      };
      const candidate = data.candidates?.[0];
      const text = candidate?.content?.parts?.map((p) => p.text ?? '').join('').trim() ?? '';
      return { text, finishReason: candidate?.finishReason ?? null };
    }

    throw lastNetworkError ?? new Error('gemini_request_failed');
  };

  return {
    async generateContent(args) {
      const contents = Array.isArray(args.contents)
        ? (args.contents as unknown[])
        : [
          {
            role: 'user',
            parts: [{ text: String(args.contents ?? '') }],
          },
        ];
      return call(args.model, contents, args.config);
    },
    createChat({ model, history }) {
      return {
        async sendMessage(input) {
          const contents = [
            ...(history ?? []),
            { role: 'user', parts: [{ text: input.message }] },
          ];
          const r = await call(model, contents, input.config);
          return { text: r.text, finishReason: r.finishReason, history: contents as ChatHistory[] };
        },
      };
    },
  };
}
