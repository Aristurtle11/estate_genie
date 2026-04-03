# EstateGenie (TypeScript Refactor)

## 快速开始（10 行内）
```bash
npm install
npm run build
# 加载扩展：chrome://extensions -> 打开开发者模式 -> 加载已解压 -> 选择 dist
# 调试：点击扩展的 Service Worker 链接打开 DevTools，或在目标页面调试 content.js
# 测试：npm run test
```

- 需要 Node 20+；未用 nvm 也可，确保本机版本满足。
- 静态资源放 `public/asset/*`，构建自动出现在 `dist/asset/*`。
- 新的 AI session 请先看 `AGENTS.md`。
- 当前维护中的内部文档只保留 `AGENTS.md`、`docs/SYSTEM_OVERVIEW.md` 和 `wechat-proxy/README.md`。
- 外部 API 参考只保留在 `docs/reference/README.md` 里的官方链接，不再保存本地镜像。
- 当文档与代码冲突时，以 `src/` 下实现为准。

## wechat-proxy 用法（微信云托管代理）

项目已内置 `wechat-proxy/` 服务，用于代理微信公众号 API，避免本机 IP 白名单和 `access_token` 管理问题。

### 1) 本地调试代理服务
```bash
cd wechat-proxy
npm install
npm run dev
# 健康检查: http://localhost:80/
```

### 2) 部署到微信云托管
- 详细步骤见 `wechat-proxy/README.md`。
- 部署成功后会获得 URL（例如 `https://your-service-xxxxx.sh.wxcloudrun.com`）。

### 3) 在扩展中使用你的代理 URL
当前扩展默认走代理，代理地址在 `src/background/index.ts` 的 `DEFAULT_PROXY_URL`。

将其改为你的云托管地址后，重新构建并重载扩展：
```bash
cd /home/dzc/dzc_workspace/test/chrome_extension_refact
npm run build
# chrome://extensions -> 打开开发者模式 -> 找到扩展后点击“重新加载”
```

### 4) 快速验证
- 浏览器访问 `https://你的代理域名/`，应返回 `WeChat Proxy Service OK`。
- 在扩展中执行发布流程，若失败优先查看云托管日志中的接口调用记录。
