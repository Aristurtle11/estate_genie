import { ImageAsset } from '@/types/models';

export interface IFormatterService {
  format(
    translatedText: string,
    images: Map<string, ImageAsset>,
    styles?: string
  ): { html: string; markdown: string | null };
}

const BUSINESS_CARD_HTML = `
<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:16px;margin-top:16px;box-shadow:0 2px 6px rgba(0,0,0,0.08);">
  <h3 style="margin:0 0 8px 0;font-size:18px;color:#0f172a;">刘云飞 注册房地产经纪人</h3>
  <p style="margin:4px 0;color:#334155;">资质：多年地产交易经验，擅长北美置业与投资。</p>
  <p style="margin:4px 0;color:#334155;">优势：熟悉学区、税务、贷款流程，提供一站式服务。</p>
  <p style="margin:4px 0;color:#334155;">服务：买卖房屋、投资咨询、贷款协助、过户支持。</p>
</div>
`;

export class FormatterService implements IFormatterService {
  format(
    translatedText: string,
    images: Map<string, ImageAsset>,
    styles?: string
  ): { html: string; markdown: string | null } {
    let html = translatedText;

    // Replace original URLs with uploaded URLs / dataUrls.
    images.forEach((img, originalUrl) => {
      const replacement =
        img.remoteUrl ?? img.localSrc ?? img.dataUrl ?? img.mediaId ?? img.url ?? originalUrl;
      if (replacement && originalUrl) {
        html = html.split(originalUrl).join(replacement);
      }
    });

    // Append business card block if present
    const hasBusinessCard = Array.from(images.values()).some((img) => img.isBusinessCard);
    if (hasBusinessCard) {
      html += BUSINESS_CARD_HTML;
    }

    // 微信公众号不允许 <style> 块，忽略外部样式参数，确保输出只含内联样式
    void styles;

    return { html, markdown: null };
  }
}
