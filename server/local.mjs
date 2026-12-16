import { spawn } from 'node:child_process';

export const localModel = 'qwen3';
export const localEndpoint = 'http://127.0.0.1:8000/v1/chat/completions';
const api = 'http://127.0.0.1:8003';
const uploadLimit = 32 * 1024 * 1024;

async function call(path, options = {}) {
  const response = await fetch(api + path, options);
  if (response.ok) return response.json();
  const error = await response.json().catch(() => ({}));
  throw Object.assign(new Error(typeof error.detail === 'string' ? error.detail : 'La API local rechazó la operación.'), { status: response.status });
}

export async function localSearch(query, signal, filenames) {
  const { chunks } = await call('/search', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, top_k: 15, final_k: 3, filenames }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
  });
  return chunks.filter(item => item.content?.trim()).map(item => ({
    title: item.filename.slice(0, 300), section: item.section?.slice(0, 300), page: item.page_start || undefined,
    excerpt: item.content.slice(0, 900),
  }));
}

function readImageText(url, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn('tesseract', ['stdin', 'stdout', '-l', 'spa+eng'], {
      signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const output = [];
    child.stdout.on('data', chunk => output.push(chunk));
    child.stdin.on('error', reject);
    child.on('error', reject);
    child.on('close', code => {
      if (code === 0) resolve(Buffer.concat(output).toString().trim().slice(0, 3500));
      else reject(new Error('No se pudo extraer el texto de la imagen adjunta.'));
    });
    child.stdin.end(Buffer.from(url.split(',')[1], 'base64'));
  });
}

export async function localMessages(messages, signal) {
  const result = [];
  for (const message of messages) {
    if (!Array.isArray(message.content)) {
      result.push(message);
      continue;
    }
    const text = [];
    for (const part of message.content) {
      if (part.type === 'text') text.push(part.text);
      else {
        const extracted = await readImageText(part.image_url.url, signal);
        text.push(extracted ? `[Texto extraído de la imagen]\n${extracted}` : '[Imagen adjunta sin texto legible con OCR]');
      }
    }
    result.push({ ...message, content: text.join('\n\n') });
  }
  return result;
}

export async function handleDocuments(request, response, url) {
  const routes = {
    'GET /api/documents': '/index/documents',
    'GET /api/documents/jobs': '/index/jobs',
    'POST /api/documents/upload': '/upload?overwrite=false',
    'POST /api/documents/index': '/index',
    'DELETE /api/documents': '/index/documents',
  };
  const path = routes[`${request.method} ${url.pathname}`];
  if (!path) return response.writeHead(405).end();
  const send = (status, data) => response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
  }).end(JSON.stringify(data));
  try {
    const host = request.headers.host;
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host ?? '') ||
        (request.headers.origin && !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(request.headers.origin))) {
      return send(403, { error: 'Operación disponible desde ADA local.' });
    }
    const options = { method: request.method, signal: AbortSignal.timeout(60000) };
    let upstream = path;
    if (request.method === 'POST') {
      const type = request.headers['content-type'] || '';
      const upload = url.pathname.endsWith('/upload');
      if (!(upload ? type.startsWith('multipart/form-data;') : type.startsWith('application/json'))) {
        return send(415, { error: 'Formato de solicitud inválido.' });
      }
      const limit = upload ? uploadLimit : 4096;
      const length = Number(request.headers['content-length']);
      if (!Number.isSafeInteger(length) || length < 1 || length > limit) {
        return send(413, { error: 'La solicitud supera el tamaño permitido o no tiene un tamaño válido.' });
      }
      options.headers = { 'Content-Type': type, 'Content-Length': String(length) };
      options.body = request;
      options.duplex = 'half';
    } else if (request.method === 'DELETE') {
      const name = url.searchParams.get('blob_name');
      if (!name) return send(400, { error: 'Selecciona un archivo.' });
      upstream += '?' + new URLSearchParams({ blob_name: name });
    }
    if (request.method === 'GET' && url.pathname === '/api/documents') {
      const [documents, { result: files }] = await Promise.all([
        call(upstream, options), call('/tools/list_files', options),
      ]);
      const indexed = new Set(documents.map(document => document.blob_name));
      const pending = files.filter(file => file.type === 'file' &&
        /\.(pdf|txt|md|docx|png|jpe?g)$/i.test(file.name) && !indexed.has(file.name));
      return send(200, [...documents, ...pending.map(file => ({
        blob_name: file.name, size_bytes: file.size, status: 'pending',
      }))]);
    }
    return send(200, await call(upstream, options));
  } catch (error) {
    return send(error.status || 503, { error: error.status ? error.message : 'No se pudo conectar con la API de indexación.' });
  }
}


export async function describeChatImages(messages, signal, emit) {
  for (const message of messages) {
    if (!Array.isArray(message.content)) continue;
    const question = message.content[0].text;
    const images = message.content.filter(part => part.type === 'image_url').map(part => part.image_url.url);
    if (!images.length) continue;
    emit({ step: `Cargando Qwen-VL y analizando ${images.length === 1 ? '1 imagen' : `${images.length} imágenes`}…` });
    const { descriptions } = await call('/tools/describe_images', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: question.slice(0, 2000), images }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(245000)]),
    });
    emit({ step: 'Análisis visual completado. Preparando los resultados…' });
    message.content = question + '\n\n' + descriptions.map((value, index) =>
      `${descriptions.length === 1 && images.length > 1 ? "Evidencia visual del conjunto" : "Evidencia visual de imagen " + (index + 1)}: ${value}`).join('\n\n');
  }
}

export function requestedExport(query) {
  const normalized = query.normalize('NFD').replace(/\p{Mark}/gu, '').toLowerCase();
  if (/\b(?:no (?:generes|crees|exportes|guardes|descargues)|sin (?:generar|guardar|exportar))\b/.test(normalized)) return null;
  const action = /\b(?:genera(?:r(?:me|lo|la)?|lo|la)?|crea(?:r(?:me|lo|la)?|lo|la)?|elabora(?:r)?|exporta(?:r|lo|la)?|descarga(?:r|lo|la)?|guarda(?:r|lo|la)?|dame|entregame|haz|hazlo|hacer|prepara(?:r)?)\b/.exec(normalized);
  if (!action && !/\b(?:quiero|necesito)\s+(?:un|una|el)\s+(?:archivo|documento|pdf|excel|word|markdown)\b/.test(normalized)) return null;
  const destination = query.match(/["“]([^"”]+\.(?:docx|xlsx|pdf|md))["”]/i)?.[1]
    || query.match(/(?:^|\s)([\w./-]+\.(?:docx|xlsx|pdf|md))\b/i)?.[1];
  const formatNames = { word: 'docx', docx: 'docx', excel: 'xlsx', xlsx: 'xlsx', pdf: 'pdf', markdow: 'md', markdown: 'md', md: 'md' };
  const requestPart = normalized.slice(action?.index ?? 0);
  const specified = requestPart.match(/\b(?:archivo|documento|formato|como|en)\s+(?:(?:de|en)\s+)?(word|docx|excel|xlsx|pdf|markdow[n]?|md)\b/)?.[1];
  const mentioned = requestPart.match(/\b(word|docx|excel|xlsx|pdf|markdow[n]?|md)\b/)?.[1];
  const format = destination?.split('.').at(-1).toLowerCase() || formatNames[specified || mentioned];
  if (!format) return null;
  const presentation = normalized.replace(/\bno\s+(?:solo|solamente|unicamente|exclusivamente)\b/g, '');
  const fileOnly = /\b(?:solo|solamente|unicamente|exclusivamente)\s+(?:(?:centra(?:te)?|enfoca(?:te)?)\s+en\s+)?(?:el |un |al )?(?:archivo|documento|pdf|excel|word|markdown)\b/.test(presentation) ||
    /\b(?:solo|solamente|unicamente)\s+(?:responde|dime|avisa(?:me)?|confirma)\b/.test(presentation) ||
    /\b(?:no (?:muestres|incluyas|escribas)|sin (?:mostrar|incluir|escribir))[^.]{0,80}\b(?:chat|respuesta|contenido)\b/.test(presentation) ||
    /\b(?:todo|toda la salida)\s+(?:va |vaya )?(?:en|al)\s+(?:el )?(?:archivo|documento)\b/.test(presentation);
  return { format, path: destination, fileOnly };
}

function filenameFor(content, format, suffix = '') {
  const heading = content.match(/^#{1,3}\s+(.+)$/m)?.[1] || content.split('\n').find(line => line.trim()) || '';
  const stem = heading.normalize('NFD').replace(/\p{Mark}/gu, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 85).replace(/-+$/, '');
  return `${stem || 'documento-ada'}${suffix}.${format}`;
}

export async function generateChatFile(target, content, signal) {
  const save = path => call('/tools/generate_file', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ format: target.format, path, content }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(55000)]),
  });
  try {
    return await save(target.path || filenameFor(content, target.format));
  } catch (error) {
    if (target.path || error.status !== 409) throw error;
    return save(filenameFor(content, target.format, '-' + crypto.randomUUID().slice(0, 6)));
  }
}

export async function downloadChatFile(response, path) {
  const file = await fetch(api + '/tools/generated_file?' + new URLSearchParams({ path }), {
    signal: AbortSignal.timeout(30000),
  });
  if (!file.ok) return response.writeHead(file.status).end();
  response.writeHead(200, {
    'Content-Type': file.headers.get('content-type'),
    'Content-Disposition': file.headers.get('content-disposition'),
    'Cache-Control': 'no-store',
  }).end(Buffer.from(await file.arrayBuffer()));
}
