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
    const markdown = translatedText || '';
    let html = markdownToHtml(markdown);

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

    return { html, markdown }; // 保留译后 Markdown 以便导出
  }
}

const IMG_STYLE = 'max-width:100%;border-radius:8px;box-shadow:0 2px 6px rgba(0,0,0,0.08);margin:12px 0;';
const P_STYLE = 'margin:8px 0;line-height:1.75;color:#111827;font-size:16px;';
const H_STYLE = 'margin:14px 0 8px 0;color:#0f172a;line-height:1.4;';

function escapeHtml(input: string) {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function markdownToHtml(md: string): string {
  if (!md) return '';
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;

  const emitParagraph = (text: string) => {
    if (!text.trim()) return;
    out.push(`<p style="${P_STYLE}">${text}</p>`);
  };

  while (i < lines.length) {
    const line = lines[i];
    const headingMatch = /^(#{1,6})\s+(.*)$/.exec(line);
    if (headingMatch) {
      const level = Math.min(6, headingMatch[1].length);
      const content = inlineFormat(headingMatch[2]);
      out.push(`<h${level} style="${H_STYLE}">${content}</h${level}>`);
      i += 1;
      continue;
    }

    // unordered list
    if (/^[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i])) {
        const itemText = lines[i].replace(/^[-*]\s+/, '');
        items.push(`<li>${inlineFormat(itemText)}</li>`);
        i += 1;
      }
      out.push(`<ul style="${P_STYLE.replace('margin:8px 0;', 'margin:8px 0 8px 16px;')}">${items.join('')}</ul>`);
      continue;
    }

    // image line or inline image
    const imgRegex = /!\[([^\]]*)\]\(([^)]+)\)/g;
    if (imgRegex.test(line)) {
      const replaced = line.replace(imgRegex, (_m, alt, url) => {
        const safeAlt = escapeHtml(alt ?? '');
        const safeUrl = url;
        return `<p style="text-align:center;"><img src="${safeUrl}" alt="${safeAlt}" style="${IMG_STYLE}" /></p>`;
      });
      out.push(replaced);
      i += 1;
      continue;
    }

    // blank line -> paragraph break
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // normal paragraph
    emitParagraph(inlineFormat(line));
    i += 1;
  }

  return out.join('\n');
}

function inlineFormat(text: string): string {
  if (!text) return '';
  let t = escapeHtml(text);
  // links
  t = t.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" style="color:#2563eb;text-decoration:underline;">$1</a>');
  // bold/italic simple
  t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  t = t.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  return t;
}
