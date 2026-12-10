import { conversationFilename, downloadFile } from './conversation-file';

type Download = { label: string; run: () => void | Promise<void> };

export function downloadMenu(title: string, actions: Download[]) {
  const details = document.createElement('details');
  details.className = 'block-download';
  const summary = document.createElement('summary');
  summary.textContent = 'Descargar';
  summary.setAttribute('aria-label', `Descargar ${title}`);
  const options = document.createElement('div');
  const status = document.createElement('small');
  status.setAttribute('role', 'status');
  for (const { label, run } of actions) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.onclick = async () => {
      button.disabled = true;
      status.textContent = '';
      try {
        await run();
        details.open = false;
      } catch (error) {
        status.textContent = error instanceof Error ? error.message : 'No se pudo descargar el archivo.';
      } finally {
        button.disabled = false;
      }
    };
    options.append(button);
  }
  details.append(summary, options, status);
  return details;
}

export function blockTitle(block: Element) {
  const previous = block.previousElementSibling;
  const heading = previous?.matches('h1,h2,h3,h4,h5,h6') ? previous : previous?.querySelector(':scope > strong:only-child');
  return heading?.textContent?.trim().replace(/:$/, '') || '';
}

export function saveText(value: string, title: string, extension: string, mime = 'text/plain') {
  downloadFile(new Blob([value], { type: mime + ';charset=utf-8' }), conversationFilename(title) + '.' + extension);
}

const extensions: Readonly<Record<string, string>> = {
  javascript: 'js', js: 'js', jsx: 'jsx', typescript: 'ts', ts: 'ts', tsx: 'tsx',
  python: 'py', py: 'py', c: 'c', cpp: 'cpp', 'c++': 'cpp', 'c#': 'cs', csharp: 'cs',
  java: 'java', kotlin: 'kt', swift: 'swift', go: 'go', rust: 'rs', ruby: 'rb',
  php: 'php', sql: 'sql', powershell: 'ps1', ps1: 'ps1', bash: 'sh', sh: 'sh',
  shell: 'sh', json: 'json', html: 'html', css: 'css', scss: 'scss',
  xml: 'xml', yaml: 'yaml', yml: 'yml', markdown: 'md', md: 'md', mermaid: 'mmd',
  chart: 'json', dockerfile: 'dockerfile', r: 'r', lua: 'lua', dart: 'dart',
};

export function codeDownloads(source: string, language: string, heading: string, index: number) {
  const extension = extensions[language.toLowerCase()] ?? 'txt';
  const namedCode = source.match(/^\s*(?:(?:export|public|private|static|async)\s+)*(?:function\*?|class|interface|def|fn|func|struct|const)\s+([\p{L}_$][\p{L}\p{N}_$]*)/mu)?.[1];
  const title = heading || namedCode || `Código ${language} ${index}`;
  const actions = [{ label: 'Texto (.txt)', run: () => saveText(source, title, 'txt') }];
  if (extension !== 'txt') actions.unshift({ label: '.' + extension, run: () => saveText(source, title, extension) });
  return { title, actions };
}

const imageExtensions: Readonly<Record<string, string>> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif',
  'image/avif': 'avif', 'image/svg+xml': 'svg',
};

export function downloadImageMenu(image: HTMLImageElement, title: string) {
  const url = image.getAttribute('src') || '';
  const menu = downloadMenu(title, [{ label: 'Imagen original', run: async () => {
    const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15000) })
      .catch(() => { throw new Error('El sitio de origen no permite descargar la imagen desde aquí.'); });
    if (!response.ok) throw new Error('No se pudo obtener la imagen original.');
    const blob = await response.blob();
    const extension = imageExtensions[blob.type];
    if (!extension || extension === 'svg') {
      if (!blob.type.startsWith('image/')) throw new Error('El origen no devolvió un formato de imagen compatible.');
      const copyUrl = URL.createObjectURL(blob);
      const copy = document.createElement('img');
      copy.src = copyUrl;
      try {
        await saveImagePng(copy, title);
      } finally {
        URL.revokeObjectURL(copyUrl);
      }
      return;
    }
    downloadFile(blob, conversationFilename(title) + '.' + extension);
  } }]);
  if (url.startsWith('https://')) {
    const original = document.createElement('a');
    original.href = url;
    original.target = '_blank';
    original.rel = 'noopener noreferrer';
    original.textContent = 'Abrir original';
    menu.querySelector('div')?.append(original);
  }
  return menu;
}

export function saveSvg(source: string, title: string) {
  saveText(source, title, 'svg', 'image/svg+xml');
}

async function saveCanvas(canvas: HTMLCanvasElement, title: string) {
  const file = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!file) throw new Error('No se pudo generar la imagen PNG.');
  downloadFile(file, conversationFilename(title) + '.png');
}

export async function saveImagePng(image: HTMLImageElement, title: string) {
  await image.decode();
  if (!image.naturalWidth || !image.naturalHeight) throw new Error('La imagen no se pudo cargar.');
  const scale = Math.min(2, 3200 / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No se pudo preparar la imagen.');
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  await saveCanvas(canvas, title);
}

export type TableCell = { value: string; header: boolean; rows: number; columns: number };

export function tableGrid(table: HTMLTableElement): (TableCell | null)[][] {
  const matrix = Array.from(table.rows, (): (TableCell | null)[] => []);
  let width = 0;
  for (const [rowIndex, row] of Array.from(table.rows).entries()) {
    let columnIndex = 0;
    for (const cell of row.cells) {
      while (columnIndex in matrix[rowIndex]) columnIndex++;
      const rowsLeft = matrix.length - rowIndex;
      const rows = cell.rowSpan === 0 ? rowsLeft : Math.min(rowsLeft, cell.rowSpan);
      const columns = cell.colSpan;
      const value = cell.innerText || cell.textContent || '';
      width = Math.max(width, columnIndex + columns);
      if (width * matrix.length > 200000) throw new Error('La tabla es demasiado grande para exportarla.');
      for (let y = rowIndex; y < rowIndex + rows; y++) {
        for (let x = columnIndex; x < columnIndex + columns; x++) matrix[y][x] = null;
      }
      matrix[rowIndex][columnIndex] = { value, header: cell.tagName === 'TH', rows, columns };
      columnIndex += columns;
    }
  }
  return matrix.map(row => Array.from({ length: width }, (_, column) => row[column] ?? null));
}

export function saveCsv(values: string[][], title: string) {
  const rows = values.map(row => row.map(value => {
    const safe = /^\s*[=+@-]/.test(value) && !/^-?\d+(?:\.\d+)?$/.test(value) ? "'" + value : value;
    return '"' + safe.replaceAll('"', '""') + '"';
  }).join(','));
  saveText('\ufeff' + rows.join('\r\n'), title, 'csv', 'text/csv');
}

type TableStyle = { header: string; headerInk: string; border: string };

export async function saveXlsx(grid: (TableCell | null)[][], title: string, style: TableStyle) {
  const { default: writeExcelFile } = await import('write-excel-file/browser');
  const sheet = grid.map(row => row.map(cell => {
    if (!cell) return null;
    const numeric = !cell.header && /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(cell.value) &&
      cell.value.replace(/\D/g, '').length <= 15 && Number.isFinite(Number(cell.value));
    return {
      value: numeric ? Number(cell.value) : cell.value,
      type: numeric ? Number : String,
      columnSpan: cell.columns,
      rowSpan: cell.rows,
      wrap: true,
      borderColor: style.border,
      borderStyle: 'thin' as const,
      ...(cell.header ? { fontWeight: 'bold' as const, backgroundColor: style.header, color: style.headerInk } : {}),
    };
  }));
  const columns = grid[0]?.map((_, index) => ({
    width: Math.min(48, Math.max(13, ...grid.slice(0, 100).map(row => (row[index]?.value.length ?? 0) + 3))),
  }));
  const file = await writeExcelFile(sheet, { columns, sheet: 'Tabla ADA' }).toBlob();
  downloadFile(file, conversationFilename(title) + '.xlsx');
}

function wrapText(ctx: CanvasRenderingContext2D, value: string, width: number) {
  return value.split(/\r?\n/).flatMap(paragraph => {
    let line = '';
    const lines: string[] = [];
    for (const word of paragraph.split(/\s+/)) {
      const next = line ? line + ' ' + word : word;
      if (ctx.measureText(next).width <= width) { line = next; continue; }
      if (line) lines.push(line);
      line = '';
      for (const char of word) {
        if (line && ctx.measureText(line + char).width > width) { lines.push(line); line = ''; }
        line += char;
      }
    }
    lines.push(line);
    return lines;
  });
}

export async function saveTablePng(grid: (TableCell | null)[][], title: string, style: TableStyle) {
  const count = grid[0]?.length ?? 0;
  if (!count || count > 18 || grid.length > 150) throw new Error('La tabla es demasiado grande para PNG. Usa CSV o XLSX.');
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No se pudo preparar la imagen.');
  const colWidth = Math.max(145, Math.min(235, Math.floor(1600 / count)));
  const lineHeight = 21;
  const pad = 11;
  const titleHeight = 54;
  const heights = grid.map(() => 39);
  const cells = grid.flatMap((row, y) => row.flatMap((cell, x) => {
    if (!cell) return [];
    if (cell.value.length > 6000) throw new Error('Hay celdas muy largas para PNG. Usa CSV o XLSX.');
    ctx.font = cell.header ? 'bold 15px system-ui' : '15px system-ui';
    const lines = wrapText(ctx, cell.value, colWidth * cell.columns - pad * 2);
    const contentHeight = lineHeight * lines.length + pad * 2;
    const spanHeight = heights.slice(y, y + cell.rows).reduce((total, height) => total + height, 0);
    if (contentHeight > spanHeight) heights[y + cell.rows - 1] += contentHeight - spanHeight;
    return [{ ...cell, x, y, lines }];
  }));
  const offsets = heights.reduce<number[]>((positions, height) => [...positions, positions.at(-1)! + height], [titleHeight]);
  const height = offsets.at(-1)! + 1;
  const width = colWidth * count + 1;
  if (height * width > 17000000 || height > 7200) throw new Error('La tabla es demasiado alta para PNG. Usa CSV o XLSX.');
  canvas.width = width;
  canvas.height = height;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#30202b';
  ctx.font = 'bold 19px system-ui';
  ctx.fillText(title, pad, 33, width - 2 * pad);
  ctx.textBaseline = 'top';
  for (const cell of cells) {
    const left = cell.x * colWidth + .5;
    const top = offsets[cell.y] + .5;
    const cellWidth = cell.columns * colWidth;
    const cellHeight = offsets[cell.y + cell.rows] - offsets[cell.y];
    ctx.fillStyle = cell.header ? style.header : '#fff';
    ctx.fillRect(left, top, cellWidth, cellHeight);
    ctx.strokeStyle = style.border;
    ctx.strokeRect(left, top, cellWidth, cellHeight);
    ctx.fillStyle = cell.header ? style.headerInk : '#30202b';
    ctx.font = cell.header ? 'bold 15px system-ui' : '15px system-ui';
    cell.lines.forEach((line, index) => ctx.fillText(line, left + pad, top + pad + index * lineHeight));
  }
  await saveCanvas(canvas, title);
}
