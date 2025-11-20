# Data Models Specification

This document defines the core data structures used throughout the application. These definitions will directly map to TypeScript interfaces in `src/types/models.ts`.

> **Implementation Note:**
> 在实现 `AppSettings` 接口和配置 Gemini/微信 API 相关字段时，开发者和 AI **必须**参考以下外部 API 文档，以确保参数名称、结构和行为的正确性：
> *   **Gemini API**: `chrome_extension_refact/docs/gemini_api/gemini_api_usage.md` (请特别关注 `GenerationConfig` 中的 `temperature`, `topP`, `topK`, `maxOutputTokens`, `thinkingConfig`, `systemInstruction` 等配置项，这些将直接影响 `TranslatorService` 的行为。)
> *   **微信公众号 API**: `chrome_extension_refact/docs/wechat_official/wechat_official_token_fetch.md` (请查阅 Access Token 获取和刷新逻辑，以及 `appid` 和 `secret` 的正确用法。)

## 1. Article Structure

The extracted content is represented as a linear list of "Blocks" or "Items".
...