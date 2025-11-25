import type { ContentListUnion } from '@google/genai';

import { AppSettings, ChatHistory, GenerationConfig } from '@/types/models';

export interface ITranslatorService {
  translateArticle(markdownContent: string, config?: GenerationConfig): Promise<string>;
  startTitleGeneration(
    originalContent: string,
    config?: GenerationConfig
  ): Promise<{ title: string; history: ChatHistory[] }>;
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
  temperature: 0.3,
  topP: 0.8,
  maxOutputTokens: 65536,
  thinkingBudget: 24567,
};

const DEFAULT_TITLE_CONFIG: GenerationConfig = {
  temperature: 0.6,
  topP: 0.9,
  maxOutputTokens: 1024,
  thinkingBudget: 0,
};

export class TranslatorService implements ITranslatorService {
  constructor(
    private readonly client: GeminiClient,
    private readonly settings: () => Promise<AppSettings>
  ) {}

  private async getModel(): Promise<string> {
    const s = await this.settings();
    return s.geminiModel || 'gemini-2.5-pro';
  }

  private mergeConfig(defaults: GenerationConfig, overrides?: GenerationConfig) {
    return {
      temperature: overrides?.temperature ?? defaults.temperature,
      topP: overrides?.topP ?? defaults.topP,
      topK: overrides?.topK ?? defaults.topK,
      maxOutputTokens: overrides?.maxOutputTokens ?? defaults.maxOutputTokens,
      thinkingConfig: {
        thinkingBudget: overrides?.thinkingBudget ?? defaults.thinkingBudget,
      },
      systemInstruction: overrides?.systemInstruction,
    };
  }

  private async ensureApiKey() {
    const s = await this.settings();
    if (!s.geminiApiKey) throw new Error('gemini_api_key_missing');
  }

  async translateArticle(markdownContent: string, config?: GenerationConfig): Promise<string> {
    await this.ensureApiKey();
    const model = await this.getModel();
    const mergedConfig = this.mergeConfig(DEFAULT_TRANSLATE_CONFIG, config);
    const resp = await this.client.generateContent({
      model,
      contents: markdownContent,
      config: mergedConfig,
    });
    if (!resp.text) throw new Error(resp.finishReason ?? 'empty_response');
    return resp.text;
  }

  async startTitleGeneration(
    originalContent: string,
    config?: GenerationConfig
  ): Promise<{ title: string; history: ChatHistory[] }> {
    await this.ensureApiKey();
    const model = await this.getModel();
    const mergedConfig = this.mergeConfig(DEFAULT_TITLE_CONFIG, config);
    const chat = this.client.createChat({ model });
    const result = await chat.sendMessage({ message: originalContent, config: mergedConfig });
    if (!result.text) throw new Error(result.finishReason ?? 'empty_response');
    return { title: result.text, history: result.history };
  }

  async regenerateTitle(
    currentHistory: ChatHistory[],
    config?: GenerationConfig
  ): Promise<{ title: string; history: ChatHistory[] }> {
    await this.ensureApiKey();
    const model = await this.getModel();
    const mergedConfig = this.mergeConfig(DEFAULT_TITLE_CONFIG, config);
    const chat = this.client.createChat({ model, history: currentHistory });
    const result = await chat.sendMessage({ message: 'Regenerate title', config: mergedConfig });
    if (!result.text) throw new Error(result.finishReason ?? 'empty_response');
    return { title: result.text, history: result.history };
  }
}

// Real Gemini client wrapper (SDK)
export async function createGeminiClient(apiKey: string): Promise<GeminiClient> {
  const { GoogleGenAI } = await import('@google/genai');
  const ai = new GoogleGenAI({ apiKey });
  return {
    async generateContent(args) {
      const resp = await ai.models.generateContent({
        model: args.model,
        contents: args.contents as ContentListUnion,
        config: args.config,
      });
      return { text: resp.text, finishReason: (resp as unknown as { finishReason?: string }).finishReason };
    },
    createChat({ model, history }) {
      const chat = ai.chats.create({ model, history });
      return {
        async sendMessage(input) {
          const r = await chat.sendMessage({
            message: input.message,
            config: input.config,
          });
          return {
            text: r.text,
            finishReason: (r as unknown as { finishReason?: string }).finishReason,
            history: (chat as unknown as { history: ChatHistory[] }).history ?? [],
          };
        },
      };
    },
  };
}
