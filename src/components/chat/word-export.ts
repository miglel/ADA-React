import type { Paragraph, Table, TextRun } from 'docx';
import { conversationFilename, downloadFile } from './conversation-file';
import type { Conversation } from './history';
import { sourceLocation } from './source-previews';

export async function exportWord(conversation: Conversation, transcript: HTMLElement,
  metadata?: { date: string; project?: string }) {
  const docx = await import('docx');
  const { Document, Packer, HeadingLevel, ImageRun, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } = docx;
  type Block = Paragraph | Table;
  type Emphasis = { bold?: boolean; italics?: boolean; font?: string };

  function inline(node: Node, emphasis: Emphasis = {}): TextRun[] {
    if (node.nodeType === Node.TEXT_NODE) return (node.textContent || '').split('\n')
      .map((text, index) => new TextRun({ text, ...emphasis, ...(index ? { break: 1 } : {}) }));
    if (!(node instanceof Element)) return [];
    if (node.matches('button, .block-download, .katex-html, img')) return [];
    if (node.matches('br')) return [new TextRun({ break: 1 })];
    if (node.matches('.katex')) {
      const formula = node.querySelector('annotation')?.textContent || node.textContent || '';
      return [new TextRun({ text: formula, ...emphasis, font: 'Cambria Math' })];
    }
    const format = { ...emphasis };
    if (node.matches('b, strong')) format.bold = true;
    if (node.matches('em, i')) format.italics = true;
    if (node.matches('code')) format.font = 'Consolas';
    return Array.from(node.childNodes).flatMap(child => inline(child, format));
  }

  async function imageBlock(image: HTMLImageElement): Promise<Paragraph> {
    let timeout: number | undefined;
    try {
      await Promise.race([image.decode(), new Promise<void>((_, reject) => {
        timeout = window.setTimeout(() => reject(new Error('La imagen tardó demasiado')), 3500);
      })]);
      if (!image.naturalWidth || !image.naturalHeight) throw new Error('Imagen vacía');
      const scale = Math.min(1, 525 / image.naturalWidth, 420 / image.naturalHeight);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Canvas no disponible');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('No se pudo leer la imagen');
      return new Paragraph({ children: [new ImageRun({
        type: 'png', data: await blob.arrayBuffer(), transformation: { width: canvas.width, height: canvas.height },
      })] });
    } catch {
      const url = image.src.startsWith('https://') ? ' · ' + image.src : '';
      return new Paragraph({ text: (image.alt || 'Imagen') + url });
    } finally {
      window.clearTimeout(timeout);
    }
  }

  async function blocks(container: HTMLElement): Promise<Block[]> {
    const result: Block[] = [];
    for (const node of container.childNodes) {
      if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) result.push(new Paragraph({ children: inline(node) }));
      if (!(node instanceof HTMLElement) || node.matches('.block-bar, .block-download, button')) continue;
      if (node instanceof HTMLTableElement) {
        const rows = Array.from(node.rows, row => new TableRow({
          children: Array.from(row.cells, cell => new TableCell({
            columnSpan: cell.colSpan,
            ...(cell.tagName === 'TH' ? { shading: { fill: 'F4DDEC' } } : {}),
            children: [new Paragraph({ children: inline(cell, { bold: cell.tagName === 'TH' }) })],
          })),
        }));
        if (rows.length) result.push(new Table({ rows, width: { size: 100, type: WidthType.PERCENTAGE } }));
      } else if (node.matches('.chat-chart, .code-block:has(img.diagram)')) {
        const caption = node.querySelector('figcaption')?.textContent?.trim();
        if (caption) result.push(new Paragraph({ text: caption, heading: HeadingLevel.HEADING_3 }));
        const visual = node.querySelector('img');
        if (visual) result.push(await imageBlock(visual));
      } else if (node.matches('pre')) {
        for (const line of (node.textContent || '').replace(/\n$/, '').split('\n')) {
          result.push(new Paragraph({ children: [new TextRun({ text: line, font: 'Consolas' })], spacing: { after: 0 }, shading: { fill: 'F6F0F4' } }));
        }
      } else if (node instanceof HTMLImageElement) {
        result.push(await imageBlock(node));
      } else if (node.matches('ol, ul')) {
        Array.from(node.children).forEach((item, index) => result.push(new Paragraph({
          children: [new TextRun(node.matches('ol') ? `${index + 1}. ` : '• '), ...inline(item)],
        })));
      } else if (node.matches('div, section, blockquote') && node.querySelector('p, div, pre, table, img, ul, ol')) {
        if (node.matches('.code-block')) {
          const language = node.querySelector('.block-bar')?.firstChild?.textContent;
          if (language) result.push(new Paragraph({ children: [new TextRun({ text: language, bold: true })] }));
        }
        result.push(...await blocks(node));
      } else {
        const children = inline(node, { bold: node.matches('h1,h2,h3,h4,h5,h6') });
        const heading = node.matches('h1,h2') ? HeadingLevel.HEADING_2
          : node.matches('h3,h4,h5,h6') ? HeadingLevel.HEADING_3 : undefined;
        if (children.length) result.push(new Paragraph({ children, heading }));
        for (const image of node.querySelectorAll('img')) result.push(await imageBlock(image));
      }
    }
    return result;
  }

  const children: Block[] = [
    new Paragraph({ text: conversation.title, heading: HeadingLevel.TITLE }),
    new Paragraph({ text: metadata?.date ?? new Date(conversation.updatedAt).toLocaleDateString('es-MX', { dateStyle: 'long' }) }),
    ...(metadata?.project ? [new Paragraph({ text: metadata.project })] : []),
  ];
  const articles = Array.from(transcript.querySelectorAll<HTMLElement>('article[data-message]'));
  for (const message of conversation.messages) {
    if (!metadata) children.push(new Paragraph({ text: message.role === 'assistant' ? 'ADA' : 'Tú', heading: HeadingLevel.HEADING_2 }));
    const article = articles.find(item => item.dataset.message === message.id);
    const body = article?.querySelector<HTMLElement>('.answer, .user-bubble');
    const rendered = body ? await blocks(body) : [];
    children.push(...(rendered.length ? rendered : message.text.split('\n').map(text => new Paragraph({ text }))));
    for (const source of (message.sourcesVerified ? message.sources ?? [] : [])) {
      const location = sourceLocation(source);
      children.push(new Paragraph({ children: [new TextRun({ text: source.title + (location ? ' · ' + location : ''), bold: true })] }),
        new Paragraph({ text: source.excerpt }));
    }
  }
  const file = await Packer.toBlob(new Document({ creator: 'ADA', title: conversation.title, sections: [{ children }] }));
  downloadFile(file, conversationFilename(conversation.title) + '.docx');
}
