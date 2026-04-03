# AGENTS

本仓库的文档策略是“少量、稳定、只写代码不容易直接看出来的内容”。

## Read Order

每次新的 AI session，按这个顺序读：
1. `AGENTS.md`
2. `README.md`
3. `docs/SYSTEM_OVERVIEW.md`
4. 和当前任务直接相关的源码与测试

## Truth Order

如果信息冲突，按这个优先级判断：
1. 测试
2. `src/` 里的当前实现
3. 文档
4. 外部参考资料

不要反过来用旧文档覆盖当前代码。

## Current Docs

当前维护中的内部文档只有：
- `AGENTS.md`
- `README.md`
- `docs/SYSTEM_OVERVIEW.md`
- `wechat-proxy/README.md`
- `docs/reference/README.md`

除了这些文件，不要假设仓库里还存在别的“权威说明”。

## What Docs Should Cover

文档只应该覆盖这些内容：
- 新 session 应该先看什么
- 当前系统怎么接线
- 哪些业务规则容易改错
- 哪些功能虽然有代码入口，但当前并未真正实现

以下内容优先直接读代码，不单独写文档复述：
- 大部分类型字段
- 大部分消息 payload 结构
- 大部分服务接口签名
- 一般性的目录结构说明

## Must Update Docs When

如果改了下面这些内容，必须同步更新 `docs/SYSTEM_OVERVIEW.md`：
- 默认模型或模型分工
- 图片上传策略
- 当前接线的 WeChat 服务
- 工作流主步骤
- 实际可用/不可用的消息或功能状态

如果没有改到这些内容，默认不要扩写文档。
