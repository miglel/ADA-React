type Point = { label: string; value: number };
type Chart = { type: 'bar' | 'line'; title: string; unit?: string; data: Point[] };

function parseChart(source: string): Chart {
  if (source.length > 12000) throw new Error('La gráfica es demasiado grande.');
  const chart: Chart = JSON.parse(source);
  if (!chart || !['bar', 'line'].includes(chart.type) || typeof chart.title !== 'string' ||
    !chart.title.trim() || chart.title.length > 120 ||
    (chart.unit !== undefined && (typeof chart.unit !== 'string' || chart.unit.length > 25)) ||
    !Array.isArray(chart.data) || chart.data.length < (chart.type === 'line' ? 2 : 1) ||
    chart.data.length > 12 || chart.data.some(point => !point || typeof point.label !== 'string' ||
      !point.label.trim() || point.label.length > 80 || !Number.isFinite(point.value) || Math.abs(point.value) > 1e12)) {
    throw new Error('Los datos de la gráfica no tienen el formato esperado.');
  }
  return chart;
}

export function renderChart(source: string) {
  const chart = parseChart(source);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 720 322');
  svg.setAttribute('width', '720');
  svg.setAttribute('height', '322');
  svg.setAttribute('font-family', 'system-ui, sans-serif');

  function draw(tag: string, properties: Record<string, string | number>, text?: string) {
    const item = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(properties)) item.setAttribute(key, String(value));
    if (text !== undefined) item.textContent = text;
    svg.append(item);
    return item;
  }

  const values = chart.data.map(point => point.value);
  const initialMin = Math.min(...values, ...(chart.type === 'bar' ? [0] : []));
  const initialMax = Math.max(...values, ...(chart.type === 'bar' ? [0] : []));
  const min = initialMin === initialMax ? initialMin - 1 : initialMin;
  const max = initialMin === initialMax ? initialMax + 1 : initialMax;
  const x0 = 98, x1 = 699, y0 = 24, y1 = 252;
  const step = (x1 - x0) / chart.data.length;
  const x = (index: number) => x0 + step * (index + 0.5);
  const y = (value: number) => y1 - (value - min) / (max - min) * (y1 - y0);
  const shortNumber = new Intl.NumberFormat('es-MX', { notation: 'compact', maximumSignificantDigits: 4 });
  const exactNumber = new Intl.NumberFormat('es-MX', { maximumSignificantDigits: 21 });

  draw('rect', { width: 720, height: 322, fill: '#fff', rx: 12 });
  draw('title', {}, chart.title);
  for (let i = 0; i <= 4; i++) {
    const value = i === 4 ? max : min + (max - min) * i / 4;
    const horizontal = y(value);
    draw('line', { x1: x0, x2: x1, y1: horizontal, y2: horizontal, stroke: '#ded1da' });
    draw('text', { x: x0 - 8, y: horizontal + 4, 'text-anchor': 'end', 'font-size': 13, fill: '#4f3948' },
      shortNumber.format(value));
  }
  if (min < 0 && max > 0) draw('line', { x1: x0, x2: x1, y1: y(0), y2: y(0), stroke: '#795368' });
  if (chart.type === 'line') draw('polyline', {
    points: chart.data.map((point, index) => `${x(index)},${y(point.value)}`).join(' '),
    fill: 'none', stroke: '#a71761', 'stroke-width': 3, 'stroke-linejoin': 'round',
  });
  chart.data.forEach((point, index) => {
    const position = x(index);
    const height = y(point.value);
    if (chart.type === 'bar') draw('rect', {
      x: position - Math.min(step / 3, 44), y: Math.min(y(0), height),
      width: Math.min(step * 2 / 3, 88), height: Math.max(1, Math.abs(y(0) - height)), fill: '#a71761',
    });
    else draw('circle', { cx: position, cy: height, r: 5, fill: '#a71761', stroke: '#fff', 'stroke-width': 2 });
    const characters = Array.from(point.label);
    const limit = Math.max(5, Math.floor(step / 7));
    const label = characters.length > limit ? characters.slice(0, limit - 1).join('') + '…' : point.label;
    draw('text', { x: position, y: y1 + 20, 'text-anchor': 'middle', 'font-size': 12, fill: '#30202b' }, label);
  });
  if (chart.unit) draw('text', { x: x0, y: 306, 'font-size': 12, fill: '#4f3948' }, chart.unit);

  const svgSource = new XMLSerializer().serializeToString(svg);
  const url = URL.createObjectURL(new Blob([svgSource], { type: 'image/svg+xml' }));
  const figure = document.createElement('figure');
  figure.className = 'chat-chart';
  const caption = document.createElement('figcaption');
  caption.textContent = chart.title;
  const image = document.createElement('img');
  image.src = url;
  image.alt = chart.type === 'bar' ? 'Gráfica de barras' : 'Gráfica de líneas';
  image.width = 720;
  image.height = 322;
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = 'Ver datos de la gráfica';
  const list = document.createElement('dl');
  for (const { label, value } of chart.data) {
    const item = document.createElement('div');
    const term = document.createElement('dt');
    const description = document.createElement('dd');
    term.textContent = label;
    description.textContent = exactNumber.format(value) + (chart.unit ? ` ${chart.unit}` : '');
    item.append(term, description);
    list.append(item);
  }
  details.append(summary, list);
  figure.append(caption, image, details);
  return { figure, url, image, svgSource, title: chart.title, unit: chart.unit, data: chart.data };
}
