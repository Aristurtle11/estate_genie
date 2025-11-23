# EstateGenie (TypeScript Refactor)

## 快速开始（10 行内）
```bash
cd chrome_extension_refact
npm install
npm run build
# 加载扩展：chrome://extensions -> 打开开发者模式 -> 加载已解压 -> 选择 dist
# 调试：点击扩展的 Service Worker 链接打开 DevTools，或在目标页面调试 content.js
# 测试：npm run test
```

- 需要 Node 20+；未用 nvm 也可，确保本机版本满足。
- 静态资源放 `public/asset/*`，构建自动出现在 `dist/asset/*`。
- 配置与规范详见 `docs/`（ARCHITECTURE / DATA_MODELS / INTERFACE_SPECS / REFACTOR_PLAN）。
- 规划文档：中文高层执行版在 `docs/PROJECT_PLAN.zh.md`，英文详细方案在 `docs/REFACTOR_PLAN.md`，两者一致互补。
