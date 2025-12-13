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
    config?: GenerationConfig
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
  temperature: 0.8,
  topP: 0.8,
  maxOutputTokens: 65536,
  // 与旧工程保持一致：翻译阶段开启 thinking，预算 24567
  thinkingBudget: 24567,
};

const DEFAULT_TITLE_CONFIG: GenerationConfig = {
  temperature: 0.7,
  topP: 0.9,
  maxOutputTokens: 65536,
  // 与旧工程翻译相同，开启思考预算
  thinkingBudget: 24567,
};

const TRANSLATE_PROMPT_PATH = 'asset/translate_prompts.txt';
let cachedPrompt: string | null = null;
let loadingPrompt: Promise<string> | null = null;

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

function buildTitlePrompt(meta: { fallbackTitle?: string; sourceUrl?: string }) {
  const lines = [
    '基于以上已翻译成中文的文章内容，请提供一个吸引人的中文标题。',
    '要求：',
    '1. 标题需准确概括文章核心观点；',
    '2. 使用简洁有力的语言，长度控制在 64 个汉字以内；',
    '3. 不要返回序号、引号或其他装饰符，仅输出标题文本；',
  ];
  if (meta.fallbackTitle) lines.push(`原文标题（仅供参考）：${meta.fallbackTitle}`);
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
    return s.geminiModel || 'gemini-2.5-pro';
  }

  /**
   * 根据模型类型获取合适的 thinkingBudget
   * - gemini-2.5-pro: 24567 (开启思考)
   * - gemini-2.5-flash: 0 (不思考)
   */
  private getThinkingBudgetForModel(model: string): number {
    if (model.includes('flash')) {
      return 0; // flash 模型不使用思考
    }
    return 24567; // pro 模型使用思考
  }

  private mergeConfig(defaults: GenerationConfig, overrides?: GenerationConfig, model?: string) {
    // 如果提供了模型名称，根据模型动态设置 thinkingBudget
    const thinkingBudget = model
      ? this.getThinkingBudgetForModel(model)
      : (overrides?.thinkingBudget ?? defaults.thinkingBudget);

    return {
      temperature: overrides?.temperature ?? defaults.temperature,
      topP: overrides?.topP ?? defaults.topP,
      topK: overrides?.topK ?? defaults.topK,
      maxOutputTokens: overrides?.maxOutputTokens ?? defaults.maxOutputTokens,
      thinkingConfig: {
        thinkingBudget,
      },
      systemInstruction: overrides?.systemInstruction,
    };
  }

  private async loadPrompt(): Promise<string> {
    if (cachedPrompt) return cachedPrompt;
    if (loadingPrompt) return loadingPrompt;
    loadingPrompt = (async () => {
      const url = chrome.runtime.getURL(TRANSLATE_PROMPT_PATH);
      const resp = await fetch(url);
      if (!resp.ok) throw new Error(`unable_to_load_prompt_${resp.status}`);
      const text = await resp.text();
      cachedPrompt = text;
      return text;
    })().finally(() => {
      loadingPrompt = null;
    });
    return loadingPrompt;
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
    const promptTemplate = await this.loadPrompt();
    const userText = buildTranslationPrompt(promptTemplate, params.markdownContent, params);
    const userMessage = { role: 'user', parts: [{ text: userText }] } as ChatHistory[number];
    const resp = await this.client.generateContent({
      model,
      contents: [userMessage],
      config: mergedConfig,
    });
    if (!resp.text) throw new Error(resp.finishReason ?? 'empty_response');
    const modelMessage = { role: 'model', parts: [{ text: resp.text }] } as ChatHistory[number];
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
    const prompt = buildTitlePrompt({
      fallbackTitle: params.fallbackTitle,
      sourceUrl: params.sourceUrl,
    });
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
    const prompt = [
      '之前生成的标题不够满意，请重新给出一个新的中文标题。',
      '要求：',
      '1. 准确概括文章核心观点，长度 ≤ 64 字；',
      '2. 语言简洁有力、吸引人；',
      '3. 不要序号、不要引号或其他装饰符，仅输出标题文本；',
    ];
    if (meta?.fallbackTitle) prompt.push(`原文标题（仅参考）：${meta.fallbackTitle}`);
    if (meta?.sourceUrl) prompt.push(`原文链接：${meta.sourceUrl}`);
    const result = await chat.sendMessage({ message: prompt.join('\n'), config: mergedConfig });
    if (!result.text) throw new Error(result.finishReason ?? 'empty_response');
    return { title: result.text, history: result.history };
  }
}

// Fetch-based Gemini client to avoid dynamic import in SW
export async function createGeminiClient(apiKey: string): Promise<GeminiClient> {
  const endpoint = 'https://generativelanguage.googleapis.com/v1beta';

  const call = async (model: string, contents: unknown[], config?: Record<string, unknown>) => {
    const resp = await fetch(`${endpoint}/models/${model}:generateContent?key=${apiKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents, generationConfig: config }),
    });
    if (!resp.ok) {
      const txt = await resp.text();
      throw new Error(`got status: ${resp.status} . ${txt}`);
    }
    const data = (await resp.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
    };
    const candidate = data.candidates?.[0];
    const text = candidate?.content?.parts?.map((p) => p.text ?? '').join('').trim() ?? '';
    return { text, finishReason: candidate?.finishReason ?? null };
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
