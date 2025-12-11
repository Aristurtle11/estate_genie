import { ImageAsset } from '@/types/models';

export interface IFormatterService {
  format(
    translatedText: string,
    images: Map<string, ImageAsset>,
    styles?: string
  ): { html: string; markdown: string | null };
}

const BUSINESS_WRAPPER_STYLE = [
  'margin:48px 0 0',
  'padding:32px 24px',
  'border-top:1px solid #e2e8f0',
  'background:#f9fafc',
  'border-radius:16px',
].join(';');

const BUSINESS_TEXT_STYLE = [
  'font-size:16px',
  'line-height:1.8',
  'color:#1f2937',
  'margin:16px 0',
  'text-align:left',
].join(';');

const BUSINESS_CENTER_TITLE_STYLE = [
  'font-size:16px',
  'line-height:1.8',
  'color:#1f2937',
  'margin:16px 0',
  'text-align:center',
  'font-weight:600',
].join(';');

const BUSINESS_IMAGE_STYLE = [
  'display:block',
  'max-width:420px',
  'width:80%',
  'margin:0 auto',
  'border-radius:12px',
  'box-shadow:0 12px 30px rgba(15,23,42,0.18)',
].join(';');

export class FormatterService implements IFormatterService {
  format(
    translatedText: string,
    images: Map<string, ImageAsset>,
    styles?: string
  ): { html: string; markdown: string | null } {
    const markdown = translatedText || '';
    let html = markdownToHtml(markdown);

    // Replace original URLs with uploaded URLs / dataUrls (skip business card to avoid duplicate render in body)
    images.forEach((img, originalUrl) => {
      if (img.isBusinessCard) return;
      const replacement =
        img.remoteUrl ?? img.localSrc ?? img.dataUrl ?? img.mediaId ?? img.url ?? originalUrl;
      if (replacement && originalUrl) {
        html = html.split(originalUrl).join(replacement);
      }
    });

    // Append business card block if present
    html += renderBusinessCardSection(Array.from(images.values()));

    // 微信公众号不允许 <style> 块，忽略外部样式参数，确保输出只含内联样式
    void styles;

    return { html, markdown }; // 保留译后 Markdown 以便导出
  }
}

const IMG_STYLE = 'max-width:100%;border-radius:8px;box-shadow:0 2px 6px rgba(0,0,0,0.08);margin:12px 0;';
const P_STYLE = 'margin:0 0 1.2em 0;line-height:1.75;color:#111827;font-size:16px;';

// 微信公众号需要显式设置 font-size 和 font-weight，否则标题样式会丢失
const HEADING_STYLES: Record<number, string> = {
  1: 'font-size:24px;color:#2c3e50;font-weight:600;line-height:1.2;letter-spacing:1px;text-align:center;margin:0.5em 0;',
  2: 'font-size:20px;color:#2c3e50;font-weight:600;line-height:1.3;margin:1.5em 0 0.8em;',
  3: 'font-size:18px;color:#2c3e50;font-weight:600;line-height:1.4;margin:1.2em 0 0.6em;',
  4: 'font-size:16px;color:#555555;font-weight:600;line-height:1.5;margin:1em 0 0.5em;',
  5: 'font-size:15px;color:#555555;font-weight:600;line-height:1.5;margin:0.8em 0 0.4em;',
  6: 'font-size:14px;color:#555555;font-weight:600;line-height:1.5;margin:0.6em 0 0.3em;',
};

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
      const headingStyle = HEADING_STYLES[level] || HEADING_STYLES[2];
      out.push(`<h${level} style="${headingStyle}">${content}</h${level}>`);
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

function renderBusinessCardSection(images: ImageAsset[]): string {
  const card = images.find((img) => img.isBusinessCard);
  if (!card) return '';
  const imgSrc = escapeHtml(card.remoteUrl || card.url || card.dataUrl || '');
  const imageBlock = `<div style="margin:40px 0 16px;text-align:center;"><img src="${imgSrc}" style="${BUSINESS_IMAGE_STYLE}" /></div>`;
  const title = `<p style="${BUSINESS_CENTER_TITLE_STYLE}">刘云飞 注册房地产经纪人</p>`;
  const credentialTitle = `<p style="${BUSINESS_CENTER_TITLE_STYLE}">【专业资质】</p>`;
  const credentialText = `<p style="${BUSINESS_TEXT_STYLE}">佛罗里达州MLS认证会员 • 美国房地产经纪人协会（NAR）认证会员 • 奥兰多迪士尼区房地产委员会（OCAR）核心成员</p>`;
  const advantageTitle = `<p style="${BUSINESS_CENTER_TITLE_STYLE}">【核心优势】</p>`;
  const advantages = [
    {
      label: '以数据驱动决策',
      text: '依托MLS实时交易数据库，提供深度市场趋势分析及智能化定价策略。',
    },
    {
      label: '以专业创造价值',
      text: '运用结构化谈判体系与风险管控模型，实现客户资产优化配置。',
    },
    {
      label: '以诚信铸就口碑',
      text: '恪守NAR职业道德准则，建立全透明化服务流程，全程法律文件备案可溯。',
    },
  ]
    .map(
      ({ label, text }) =>
        `<p style="${BUSINESS_TEXT_STYLE}"><span style="text-decoration:underline;font-weight:600;">${escapeHtml(label)}</span>：${escapeHtml(text)}</p>`
    )
    .join('\n');
  const scopeTitle = `<p style="${BUSINESS_CENTER_TITLE_STYLE}">【服务范畴】</p>`;
  const scopeText = `<p style="${BUSINESS_CENTER_TITLE_STYLE}">住宅买卖 | 土地投资 | 房屋租赁管理 | 商业地产买卖</p>`;
  const closing = `<p style="${BUSINESS_TEXT_STYLE};font-weight:700;">深耕一城，精研一事。我们以二十年在地沉淀，为每位客户构建定制化房地产解决方案。</p>`;

  return `\n<div style="${BUSINESS_WRAPPER_STYLE}">\n${imageBlock}\n${title}\n${credentialTitle}\n${credentialText}\n${advantageTitle}\n${advantages}\n${scopeTitle}\n${scopeText}\n${closing}\n</div>`;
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
