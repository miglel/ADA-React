import DOMPurify from 'dompurify';
import { marked } from 'marked';
import renderMathInElement from 'katex/contrib/auto-render';
import { memo, useEffect, useRef } from 'react';
import type { Appearance } from './settings';
import { renderChart } from './chart';
import { blockTitle, codeDownloads, downloadImageMenu, downloadMenu, saveCsv, saveImagePng, saveSvg, saveTablePng, saveXlsx, tableGrid } from './block-download';

const delimiters = [
  { left: '$$', right: '$$', display: true },
  { left: '\\[', right: '\\]', display: true },
  { left: '\\(', right: '\\)', display: false },
  { left: '$', right: '$', display: false },
];

// Keep Markdown from stripping the backslashes in LaTeX delimiters and commands.
marked.use({
  extensions: [{
    name: 'adaMath',
    level: 'inline',
    start: source => source.search(/\$|\\[([]/),
    tokenizer(source) {
      for (const { left, right } of delimiters) {
        if (!source.startsWith(left)) continue;
        const end = source.indexOf(right, left.length);
        if (end <= left.length) continue;
        return { type: 'adaMath', raw: source.slice(0, end + right.length) };
      }
    },
    renderer: token => token.raw.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
  }],
});

function copyButton(label: string, appearance: Appearance, copy: () => Promise<void>) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.onclick = async () => {
    try {
      await copy();
      button.textContent = appearance.copied;
    } catch {
      button.textContent = appearance.copyError;
    }
  };
  return button;
}

let diagramCounter = 0;
type Mermaid = typeof import('mermaid').default;
let mermaidScript: Promise<Mermaid> | undefined;

function loadMermaid(api: string) {
  mermaidScript ??= new Promise<Mermaid>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = api + '/vendor/mermaid/mermaid.min.js';
    script.onload = () => {
      const mermaid = (window as Window & { mermaid?: Mermaid }).mermaid;
      if (!mermaid) {
        reject(new Error('Mermaid no está disponible.'));
        return;
      }
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', maxTextSize: 10000, maxEdges: 150, htmlLabels: false });
      resolve(mermaid);
    };
    script.onerror = () => reject(new Error('No se pudo cargar Mermaid.'));
    document.head.append(script);
  }).catch(error => {
    mermaidScript = undefined;
    throw error;
  });
  return mermaidScript;
}

export const Answer = memo(function Answer({ text, pending, api, appearance, onRendered }: {
  text: string; pending: boolean; api: string; appearance: Appearance; onRendered?: () => void;
}) {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = container.current!;
    element.innerHTML = DOMPurify.sanitize(marked.parse(text, { async: false }), {
      USE_PROFILES: { html: true },
      FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select', 'video', 'audio'],
      FORBID_ATTR: ['style', 'id', 'name', 'srcset'],
      ADD_DATA_URI_TAGS: ['img'],
    });
    for (const [index, image] of Array.from(element.querySelectorAll('img')).entries()) {
      const src = image.getAttribute('src') || '';
      if (!/^https:\/\/|^data:image\/(png|jpeg|webp|gif);base64,/i.test(src)) {
        image.remove();
        continue;
      }
      image.loading = 'lazy';
      image.referrerPolicy = 'no-referrer';
      if (!pending) {
        const heading = blockTitle(image.parentElement?.matches('p') ? image.parentElement : image);
        const title = image.alt.trim() || image.title.trim() || heading || `Imagen ${index + 1}`;
        image.after(downloadImageMenu(image, title));
      }
    }
    if (pending) return;
    let active = true;
    const imageUrls: string[] = [];
    const diagramJobs: Promise<void>[] = [];
    renderMathInElement(element, { delimiters, throwOnError: false, trust: false, maxExpand: 100, maxSize: 20 });
    for (const [index, pre] of Array.from(element.querySelectorAll('pre')).entries()) {
      const code = pre.querySelector('code') || pre;
      const source = code.textContent || '';
      const language = [...code.classList].find(value => /^language-[\w+#.-]+$/.test(value))?.slice(9) || 'Texto';
      const heading = blockTitle(pre);
      let chartError = '';
      if (language.toLowerCase() === 'chart') {
        try {
          const { figure, url, image, svgSource, title, unit, data } = renderChart(source);
          imageUrls.push(url);
          figure.append(downloadMenu(title, [
            { label: 'Imagen PNG', run: () => saveImagePng(image, title) },
            { label: 'Vector SVG', run: () => saveSvg(svgSource, title) },
            { label: 'Datos CSV', run: () => saveCsv([
              ['Categoría', unit || 'Valor'],
              ...data.map(({ label, value }) => [label, String(value)]),
            ], title) },
          ]));
          pre.replaceWith(figure);
          continue;
        } catch {
          chartError = 'No se pudo dibujar la gráfica. Puedes copiar sus datos.';
        }
      }
      const section = document.createElement('div');
      section.className = 'code-block';
      const bar = document.createElement('div');
      bar.className = 'block-bar';
      bar.append(language, copyButton(appearance.copyCode, appearance, () => navigator.clipboard.writeText(source)));
      const { title, actions } = codeDownloads(source, language, heading, index + 1);
      const warning = document.createElement('div');
      warning.className = 'code-warning';
      warning.textContent = chartError || appearance.codeNotice;
      pre.replaceWith(section);
      section.append(bar, pre, warning, downloadMenu(title, actions));
      if (language.toLowerCase() === 'mermaid' && source.length <= 10000) {
        diagramJobs.push(loadMermaid(api).then(async mermaid => {
          if (!active) return;
          const { svg } = await mermaid.render('ada-diagram-' + ++diagramCounter, source);
          if (!active) return;
          const cleanSvg = DOMPurify.sanitize(svg, {
            USE_PROFILES: { svg: true, svgFilters: true },
            FORBID_TAGS: ['foreignObject', 'image', 'a'],
          });
          const url = URL.createObjectURL(new Blob([cleanSvg], { type: 'image/svg+xml' }));
          imageUrls.push(url);
          const image = document.createElement('img');
          image.alt = 'Diagrama Mermaid';
          image.src = url;
          image.className = 'diagram';
          pre.replaceWith(image);
          section.lastElementChild?.replaceWith(downloadMenu(title, [
            { label: 'Imagen PNG', run: () => saveImagePng(image, title) },
            { label: 'Vector SVG', run: () => saveSvg(cleanSvg, title) },
            ...actions,
          ]));
        }).catch(() => { if (active) warning.textContent = appearance.diagramNotice; }));
      }
    }
    for (const [index, table] of Array.from(element.querySelectorAll('table')).entries()) {
      const html = table.cloneNode(true) as HTMLTableElement;
      html.querySelectorAll('.block-download').forEach(control => control.remove());
      html.style.borderCollapse = 'collapse';
      for (const cell of html.querySelectorAll<HTMLTableCellElement>('td,th')) {
        cell.style.cssText = 'padding:6px 10px;text-align:left';
        cell.style.border = '1px solid ' + appearance.tableBorder;
        if (cell.tagName === 'TH') {
          cell.style.backgroundColor = appearance.tableHeader;
          cell.style.color = getComputedStyle(element).getPropertyValue('--table-ink');
        }
      }
      const tsv = Array.from(html.rows, row => Array.from(row.cells, cell =>
        (cell.textContent || '').replace(/[\t\r\n]+/g, ' ')).join('\t')).join('\n');
      const wrapper = document.createElement('div');
      wrapper.className = 'table-block';
      const bar = document.createElement('div');
      bar.className = 'block-bar';
      const title = table.caption?.textContent?.trim() || blockTitle(table) ||
        Array.from(table.querySelectorAll('tr:first-child th')).slice(0, 3).map(cell => cell.textContent?.trim()).filter(Boolean).join(' · ') ||
        `Tabla ${index + 1}`;
      const style = {
        header: appearance.tableHeader,
        headerInk: getComputedStyle(element).getPropertyValue('--table-ink').trim(),
        border: appearance.tableBorder,
      };
      const dataTable = html.cloneNode(true) as HTMLTableElement;
      dataTable.querySelectorAll('.katex').forEach(formula =>
        formula.replaceWith(formula.querySelector('annotation')?.textContent || formula.textContent || ''));
      dataTable.querySelectorAll('img').forEach(image => image.replaceWith(image.alt));
      bar.append(copyButton(appearance.copyTable, appearance, async () => {
        if (typeof ClipboardItem === 'undefined' || !navigator.clipboard.write) {
          await navigator.clipboard.writeText(tsv);
          return;
        }
        await navigator.clipboard.write([new ClipboardItem({
          'text/html': new Blob([html.outerHTML], { type: 'text/html' }),
          'text/plain': new Blob([tsv], { type: 'text/plain' }),
        })]);
      }));
      table.replaceWith(wrapper);
      wrapper.append(bar, table, downloadMenu(title, [
        { label: 'Imagen PNG', run: () => saveTablePng(tableGrid(dataTable), title, style) },
        { label: 'Datos CSV', run: () => saveCsv(tableGrid(dataTable).map(row => row.map(cell => cell?.value ?? '')), title) },
        { label: 'Excel XLSX', run: () => saveXlsx(tableGrid(dataTable), title, style) },
      ]));
    }
    if (onRendered) void Promise.allSettled(diagramJobs).then(() => { if (active) onRendered(); });
    return () => {
      active = false;
      imageUrls.forEach(url => URL.revokeObjectURL(url));
    };
  }, [text, pending, api, appearance, onRendered]);

  return <div className={pending ? 'answer answer-streaming' : 'answer'} ref={container} />;
});
