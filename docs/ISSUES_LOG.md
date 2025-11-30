# 开发过程疑难记录

记录重构过程中遇到的异常/疑难问题，便于回溯与复现。

---

## 2025-11-30：正文图片偶发重复堆积到排版末尾

- **现象**  
  - 在 Popup 的“排版预览”里，正文内的插图会被重复展示，多张缩略图堆在文末（赞助/名片图之前）。  
  - 正文整理区（翻译文本）未重复，重复只出现在排版图片网格。

- **触发页面**  
  - 示例：`https://www.realtor.com/news/real-estate-news/home-price-drop-case-shiller-september-2025/`

- **实时观测数据**  
  - `items`（提取阶段）仅含 4 张：封面、正文插图各 1 张 + 赞助/名片各 1 张。  
  - 问题发生时，`cachedImages` 未能成功读取（消息 “Receiving end does not exist”）；后来再刷新页面，重复现象消失。

- **尝试的修复与调整**  
  1) 收紧图片来源到正文容器（main/article/article-body），过滤侧栏/推荐位。  
  2) URL 规范化：绝对化并去除 query/hash，按文件名 basename 去重；ImageCache 合并时按规范化 URL 去重、重排序号。  
  3) 上传失败时增加 content-script canvas 兜底，避免跨域漏图。  
  4) 再次构建并加载，单测全部通过。

- **奇怪现象**  
  - 在上述改动后，刷新同一页面，重复现象自行消失，未能再次复现。  
  - 暂未获取到问题发生时的 `cachedImages/wechatUploads` 列表，缺少直接证据。

- **可能原因（推测）**  
  - 同一图片的多尺寸 URL（含裁剪/尺寸 query）在上传阶段未统一 key，导致缓存/上传列表出现重复条目。  
  - 某次提取/上传过程中，service worker 或内容脚本未及时响应，导致状态混乱（消息 “Receiving end does not exist”）。

- **后续计划**  
  - 再次复现时，优先抓取 `get-images` 输出（cachedImages/wechatUploads），核对是否存在多尺寸同图。  
  - 如确认因多尺寸 URL 去重不足，进一步将去重 key 收紧为“域名+路径 basename”（忽略尺寸后缀 `-w###` 等）。

