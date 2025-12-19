# 微信云托管代理服务

这是一个运行在微信云托管上的代理服务，用于转发 Chrome 扩展的请求到微信 API。

## 为什么需要这个服务？

微信 API 需要配置 IP 白名单，但个人电脑 IP 经常变化。通过云托管代理：
- 无需配置 IP 白名单
- 无需管理 access_token（云托管自动处理）

## 部署步骤

### 1. 登录微信云托管控制台

访问 https://cloud.weixin.qq.com/cloudrun

### 2. 创建服务

1. 点击「新建服务」
2. 服务名称：`wechat-proxy`（或其他你喜欢的名字）
3. 选择「上传代码包」或「本地代码」

### 3. 上传代码

**方式一：上传 ZIP 包**
```bash
# 在 wechat-proxy 目录下
cd /home/dzc/dzc_workspace/test/chrome_extension_refact/wechat-proxy
zip -r wechat-proxy.zip .
# 然后在控制台上传 wechat-proxy.zip
```

**方式二：Git 仓库（推荐）**
- 将 wechat-proxy 目录推送到 Git 仓库
- 在云托管控制台关联仓库自动部署

### 4. 配置

- 端口：80
- 内存：256MB（足够）
- 实例数：1（按量计费）

### 5. 获取服务 URL

部署成功后，你会得到一个类似这样的 URL：
```
https://your-service-xxxxx.sh.wxcloudrun.com
```

将此 URL 配置到 Chrome 扩展的设置中即可。

## 本地测试

```bash
npm install
npm run dev
# 访问 http://localhost:80/
```

## API 接口

| 接口                               | 描述                   |
| ---------------------------------- | ---------------------- |
| `GET /`                            | 健康检查               |
| `POST /api/wechat/material/add`    | 上传永久素材（封面图） |
| `POST /api/wechat/media/uploadimg` | 上传图文图片           |
| `POST /api/wechat/draft/add`       | 创建草稿               |
| `POST /api/wechat/draft/update`    | 更新草稿               |
