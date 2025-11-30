# EstateGenie 重构与交付规划
（覆盖 TypeScript 重构周期，按阶段可验证交付物拆解）

## 阶段 0：准备与现状盘点
- 阅读/对齐 `ARCHITECTURE.md`、`DATA_MODELS.md`、`INTERFACE_SPECS.md`、Gemini/WeChat 官方细节。
- 盘点工具链与配置缺口：脚本、tsconfig、vite 多入口、测试基线。
- 输出物：问题清单/决策记录。

## 阶段 1：工具链与质量基线
- 补齐脚本：`lint`、`test`、`build`、`typecheck`、`format`。
- ESLint + @typescript-eslint + Prettier；tsconfig 严格 + 路径别名。
- Vite 多入口输出命名稳定；public/asset 复制到 dist。
- 交付验证：`npm run lint/test/build/typecheck` 全绿。

## 阶段 2：类型与消息契约
- `src/types/models.ts` 定义核心数据模型。
- `src/types/messages.ts` + 运行时轻量校验；消息用例单测。
- 交付验证：消息类型编译 + 校验单测通过。

## 阶段 3：状态与存储层
- MemoryStore：按 tab 缓存/合并/清理 WorkflowContext。
- SettingsRepository：chrome.storage.sync 适配；stable_token 刷新（缓存/过期/forceRefresh/并发去重）；敏感值遮罩。
- Options 页保存 AppId/Secret 并刷新 token；后台接线；实机验证。
- 交付验证：逻辑单测 + 浏览器实测 token 成功/错误透传。

## 阶段 4：服务层
- TranslatorService（Gemini 翻译/标题多轮）、WeChatService（封面永久/正文 uploadImg + draft_add/update）、FormatterService（赞助/名片规则、图片替换、HTML/可选 Markdown）。
- 服务级单测：成功、token 失效重试、标题再生不重传图。

## 阶段 5：内容层（适配器）
- 适配器接口/注册表；realtor.com 适配器；jsdom 夹具用例；当前版本不提供通用 fallback，未注册域名返回空并由前端提示“不支持”。

## 阶段 6：控制器 & Workflow
- 控制器集中注册 + payload 校验；状态机重试/标题再生；Port 广播；历史缓存。

> 备注（2025-11-27）：本轮实现中仅保留与历史相关的类型和消息枚举，占位接口暂不落地实际存储与裁剪逻辑（HistoryStore/HistoryUpdated 等）。待后续确有需求再补齐，以免当前范围膨胀。

## 阶段 7：UI 集成（更新需求）
- Options：
  - 支持配置 Gemini：API Key 输入、模型选择（默认 gemini-2.5-pro，可选 gemini-2.5-flash）。
  - WeChat 凭据表单校验、密钥遮罩、token 刷新时间/过期时间本地显示。
- Popup：
  - 内容脚本在页面加载时自动提取正文/标题并上报，Popup 打开即可展示标题、计数等概要。
  - “提取”按钮在用户点击后才启动后续流水线（翻译 → 标题生成 → 图片上传 → 排版 → 草稿创建），避免未确认就占用配额。
  - 显示中文标题和“再生标题”按钮（旁边放置），调用后台 regenerateTitle。
  - 显示排版后的中文正文与图片，格式对齐 `docs/wechat_official/wechat_official_format_reference.md`（即与上传公众号草稿的排版一致）。
  - 保留状态显示、重试、导出等按钮，导出后续接线。
  - 新增：赞助图/名片图全局注入（long.png/squre.png 公共逻辑），排版末尾展示推广文案；名片图只在推广区块呈现。
  - 新增：再生标题会同步调用 `draft_update` 更新公众号草稿标题；无历史时提示“需先完成翻译后再生成标题”。
  - 新增：上传阶段区分封面永久素材 vs 正文 uploadImg，缺封面/上传失败会在 Popup 显示错误。
  - 导出/下载：当前仅保留按钮与消息占位（DownloadFormatted / ExportEntry），不生成文件；作为后续版本可选功能。

> 依赖提醒：需先确保准备/排版阶段能够产出翻译与 formatted.html，否则 Popup 仅能显示错误状态。

## 阶段 8：入口与 Manifest
- 背景/内容/Popup/Options 接线；Manifest 权限/host_permissions/matches；web_accessible_resources。

## 阶段 9：端到端验收
- `npm run lint && npm run test && npm run build`；E2E 手测 realtor.com。

## 阶段 10：加固与文档
- 覆盖率目标；补缺文档；安全检查（无明文密钥）。

## 阶段 11：发布与交接
- 版本同步 manifest/package.json；tag/CHANGELOG；dist 打包或加载解压。*** End Patchист__(/*! */) canada	RTLRassistant to=functions.shell_commandం JSON Remark```{
