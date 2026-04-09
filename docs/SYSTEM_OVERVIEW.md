# System Overview

本文件只保留当前系统的接线方式和少量非显然规则。

精确类型、消息 payload、接口签名，优先直接看：
- `src/types/models.ts`
- `src/types/messages.ts`
- 相关实现与测试

## 1. Runtime

- 内容脚本：`src/content/index.ts`
  - 页面加载后自动提取
  - 响应 `wash-articles/run-extraction`
  - 响应 `wash-articles/capture-image`
- 后台：`src/background/index.ts`
  - 组装服务
  - 校验消息
  - 驱动工作流
  - 用内存保存当前 tab 的状态
- Popup：`src/popup/index.ts`
  - 读取当前 `WorkflowContext`
  - 触发提取、重试、标题再生、切换当前标题等动作

## 2. Main Flow

当前主链路是：
1. 内容脚本自动提取正文、标题、图片并发送到后台
2. 后台写入 `MemoryStore` 和 `ImageCache`
3. 用户点击提取后，后台再次触发 `run-extraction`
4. `WorkflowManager` 依次执行：
   - `preparing`
   - `uploading`
   - `formatting`
   - `publishing`
5. 状态通过 Port 广播回 Popup

## 3. Non-obvious Rules

这些规则最容易被新 session 改错：

- 当前默认实际接线的是 `WeChatProxyService`，不是直连 `WeChatService`
- `wechatUseProxy` 虽然还在类型里，但当前运行时没有读取它
- 图片抓取有内容脚本兜底，`wash-articles/capture-image` 不是废弃协议
- 只有封面图应该走永久素材，正文图统一走 `uploadArticleImage`
- 正文翻译默认模型是 `gemini-3.1-flash-lite-preview`
- 标题生成默认模型是 `gemini-3.1-pro-preview`
- `geminiModel` 当前只影响正文翻译，不影响标题模型
- 状态和图片缓存都只保存在 Service Worker 内存，不持久化

## 4. Current Feature Status

这些功能是当前真正可用的：
- 自动提取
- 翻译
- 标题生成
- 标题再生
- 标题历史保留与切换当前使用标题
- 图片上传
- 格式化
- 创建草稿
- 更新草稿标题

这些功能虽然有消息名或代码入口，但当前不算完整实现：
- `get-history`
- `clear-history`
- `download-formatted`
- `export-entry`

处理原则：
- `get-history` / `clear-history` 视为未实现
- `download-formatted` / `export-entry` 目前只保留最小占位，不要把它们当成完整能力

## 5. What To Update

如果修改了下面这些内容，必须同步更新本文件：
- 默认模型或模型分工
- 当前接线的 WeChat 服务
- 图片上传策略
- 工作流主步骤
- 功能的可用/未实现状态
