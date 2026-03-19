import { AppSettings, ChatHistory, GenerationConfig } from '@/types/models';

export interface ITranslatorService {
  translateArticle(params: {
    markdownContent: string;
    sourceUrl?: string;
    fallbackTitle?: string;
    config?: GenerationConfig;
  }): Promise<{ text: string; conversation: ChatHistory[] }>;
  startTitleGeneration(params: {
    conversation: ChatHistory[];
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
  maxOutputTokens: 65536,
  // Gemini 3 使用 thinkingLevel 替代 thinkingBudget
  thinkingLevel: 'high',
};

const TRANSLATE_PROMPT_PATH = 'asset/translate_prompts.txt';
const TITLE_PROMPT_PATH = 'asset/title_prompts.txt';
const REGENERATE_TITLE_PROMPT_PATH = 'asset/title_regenerate_prompts.txt';
const cachedPrompts = new Map<string, string>();
const loadingPrompts = new Map<string, Promise<string>>();
const DEFAULT_GEMINI_MODEL = 'gemini-3.1-pro-preview';
const LEGACY_MODEL_MAP: Record<string, string> = {
  // Gemini 3 Pro Preview is retired; transparently upgrade to 3.1.
  'gemini-3-pro-preview': DEFAULT_GEMINI_MODEL,
};

function buildTranslationPrompt(
  template: string,
  markdown: string,
  meta: { sourceUrl?: string; fallbackTitle?: string }
) {
  const parts = [template.trim()];
  if (meta.fallbackTitle) parts.push(`原文标题：${meta.fallbackTitle}`);
  if (meta.sourceUrl) parts.push(`原文链接：${meta.sourceUrl}`);
  parts.push('');
  parts.push('正文（请保留其中的图片链接 URL 原样）：');
  parts.push(markdown);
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

export class TranslatorService implements ITranslatorService {
  constructor(
    private readonly client: GeminiClient,
    private readonly settings: () => Promise<AppSettings>
  ) { }

  private async getModel(): Promise<string> {
    const s = await this.settings();
    const configuredModel = s.geminiModel?.trim();
    if (!configuredModel) return DEFAULT_GEMINI_MODEL;
    return LEGACY_MODEL_MAP[configuredModel] ?? configuredModel;
  }

  /**
   * 根据模型类型获取合适的 thinkingLevel
   * - gemini-3.1-pro: 'high' (深度推理)
   * - gemini-3-flash: 'low' (快速响应)
   */
  private getThinkingLevelForModel(model: string): 'high' | 'low' {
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

  async translateArticle(params: {
    markdownContent: string;
    sourceUrl?: string;
    fallbackTitle?: string;
    config?: GenerationConfig;
  }): Promise<{ text: string; conversation: ChatHistory[] }> {
    await this.ensureApiKey();
    const model = await this.getModel();
    const mergedConfig = this.mergeConfig(DEFAULT_TRANSLATE_CONFIG, params.config, model);
    const promptTemplate = await this.loadPrompt(TRANSLATE_PROMPT_PATH);
    const userText = buildTranslationPrompt(promptTemplate, params.markdownContent, params);
    const userMessage: ChatHistory = { role: 'user', parts: [{ text: userText }] };
    const resp = await this.client.generateContent({
      model,
      contents: [userMessage],
      config: mergedConfig,
    });
    if (!resp.text) throw new Error(resp.finishReason ?? 'empty_response');
    const modelMessage: ChatHistory = { role: 'model', parts: [{ text: resp.text }] };
    return { text: resp.text, conversation: [userMessage, modelMessage] };
  }

  async startTitleGeneration(params: {
    conversation: ChatHistory[];
    sourceUrl?: string;
    fallbackTitle?: string;
    config?: GenerationConfig;
  }): Promise<{ title: string; history: ChatHistory[] }> {
    await this.ensureApiKey();
    const model = await this.getModel();
    const mergedConfig = this.mergeConfig(DEFAULT_TITLE_CONFIG, params.config, model);
    const chat = this.client.createChat({ model, history: params.conversation });
    const promptTemplate = await this.loadPrompt(TITLE_PROMPT_PATH);
    const prompt = buildPromptFromTemplate(promptTemplate, {
      fallbackTitle: params.fallbackTitle,
      sourceUrl: params.sourceUrl,
    }, '原文标题（仅供参考）：');
    const result = await chat.sendMessage({ message: prompt, config: mergedConfig });
    if (!result.text) throw new Error(result.finishReason ?? 'empty_response');
    return { title: result.text, history: result.history };
  }

  async regenerateTitle(
    currentHistory: ChatHistory[],
    meta?: { sourceUrl?: string; fallbackTitle?: string; config?: GenerationConfig }
  ): Promise<{ title: string; history: ChatHistory[] }> {
    if (!currentHistory || currentHistory.length === 0) {
      throw new Error('title_history_missing');
    }
    await this.ensureApiKey();
    const model = await this.getModel();
    const mergedConfig = this.mergeConfig(DEFAULT_TITLE_CONFIG, meta?.config, model);
    const chat = this.client.createChat({ model, history: currentHistory });
    const promptTemplate = await this.loadPrompt(REGENERATE_TITLE_PROMPT_PATH);
    const prompt = buildPromptFromTemplate(promptTemplate, meta ?? {}, '原文标题（仅参考）：');
    const result = await chat.sendMessage({ message: prompt, config: mergedConfig });
    if (!result.text) throw new Error(result.finishReason ?? 'empty_response');
    return { title: result.text, history: result.history };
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
