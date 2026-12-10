import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { dirname, resolve, sep, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout } from 'node:timers/promises';
import personality from '../src/components/chat/personality.json' with { type: 'json' };
import { handleMinutes } from './minutes.mjs';

const env = process.env;
const mode = env.CHAT_PROVIDER || 'demo';
const imagePattern = /^data:image\/(png|jpeg|webp|gif);base64,[\w+/]+=*$/;
const sources = JSON.parse(env.CHAT_SOURCES || '[]');
const root = resolve('dist');
const katexDist = dirname(fileURLToPath(import.meta.resolve('katex')));
const mermaidDist = dirname(fileURLToPath(import.meta.resolve('mermaid')));
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.woff': 'font/woff' };

async function readMessages(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 16 * 1024 * 1024) throw new Error('La conversación supera el límite de envío.');
    chunks.push(chunk);
  }
  const { messages, prompt = personality.defaultPrompt, language = 'auto' } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (typeof prompt !== 'string' || prompt.length > 6000 || !Object.hasOwn(personality.languages, language)) {
    throw new Error('La personalidad o el idioma seleccionados no son válidos.');
  }
  if (!Array.isArray(messages) || !messages.length || messages.length > 80 || messages.at(-1)?.role !== 'user') {
    throw new Error('Conversación inválida o demasiado larga.');
  }
  return { prompt, language, messages: messages.map(({ role, text, images = [] }) => {
    if (!['user', 'assistant'].includes(role) || typeof text !== 'string' || text.length > 100000 ||
        !Array.isArray(images) || images.length > 3 || images.some(image => typeof image !== 'string' || !imagePattern.test(image))) {
      throw new Error('Mensaje inválido.');
    }
    return {
      role,
      content: role === 'user' && images.length
        ? [{ type: 'text', text: text || 'Analiza las imágenes adjuntas.' }, ...images.map(url => ({ type: 'image_url', image_url: { url } }))]
        : text,
    };
  }) };
}

async function retrieve(query, signal) {
  return (await Promise.all(sources.map(async source => {
    const azure = source.type === 'azure-search';
    const url = azure
      ? new URL(`/indexes/${encodeURIComponent(source.index)}/docs/search?api-version=2024-07-01`, source.endpoint)
      : new URL(source.endpoint);
    const key = source.keyEnv && env[source.keyEnv];
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(key && (azure ? { 'api-key': key } : { Authorization: `Bearer ${key}` })) },
      body: JSON.stringify(azure ? { search: query, top: 4 } : { query, limit: 4 }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    });
    if (!response.ok) throw new Error(`No se pudo consultar la fuente ${source.name}.`);
    const payload = await response.json();
    return (azure ? payload.value : payload.documents).slice(0, 4).map(doc => ({
      fuente: source.name,
      título: String(doc[source.titleField || 'title'] || '').slice(0, 300),
      contenido: String(doc[source.contentField || 'content'] || '').slice(0, 3500),
    }));
  }))).flat();
}

const demo = [
  'Esta es una **respuesta de demostración** transmitida por fragmentos.',
  '<p>Puedo mostrar <strong>HTML</strong> dentro de una respuesta.</p>',
  '| Formato | Soporte |\n| --- | --- |\n| Tablas | Copia con formato |\n| Fórmulas | KaTeX |',
  '$$E = mc^2$$',
  '```javascript\nfunction saludar(nombre) {\n  return "Hola, " + nombre;\n}\n```',
  '```mermaid\nflowchart LR\n  A[Pregunta] --> B[ADA]\n  B --> C[Respuesta]\n```',
  '```chart\n{"type":"bar","title":"Ventas mensuales de ejemplo","unit":"MXN","data":[{"label":"Enero","value":120},{"label":"Febrero","value":185},{"label":"Marzo","value":160}]}\n```',
].join('\n\n');

function providerError(status, code) {
  const details = (message) => `${message} (HTTP ${status}${code ? ` · ${code}` : ''})`;
  if (['insufficient_quota', 'credit_balance_exhausted'].includes(code)) {
    return details('La cuenta del proveedor no tiene cuota o saldo disponible. Revisa la facturación.');
  }
  if (code?.endsWith('_spend_limit_exceeded') || code === 'organization_usage_limit_exceeded') {
    return details('Se alcanzó el límite de gasto o uso del proyecto. Revisa los límites en el proveedor.');
  }
  if (status === 429) return details('El proveedor limitó temporalmente las solicitudes. Espera un momento y vuelve a intentar.');
  if (status === 401 || status === 403) return details('El proveedor rechazó las credenciales o los permisos. Revisa la configuración del servidor.');
  if (status === 404) return details('El proveedor no encontró el modelo o despliegue configurado.');
  if (code === 'context_length_exceeded') return details('La conversación supera el contexto del modelo. Inicia un chat nuevo o reduce los adjuntos.');
  if (status >= 500) return details('El proveedor no está disponible ahora. Vuelve a intentar en unos instantes.');
  return details('El proveedor rechazó la solicitud. Revisa el modelo y el contenido enviado.');
}

async function requestModel(messages, options, signal) {
  const azure = mode === 'azure';
  if (!azure && mode !== 'openai') throw new Error('Proveedor de chat inválido.');
  const key = azure ? env.AZURE_OPENAI_API_KEY : env.OPENAI_API_KEY;
  const model = azure ? env.AZURE_OPENAI_DEPLOYMENT : env.OPENAI_MODEL || 'gpt-4o';
  if (!key || !model || (azure && !env.AZURE_OPENAI_ENDPOINT)) throw new Error('Falta configurar el proveedor en el servidor.');
  const endpoint = azure ? new URL('/openai/v1/chat/completions', env.AZURE_OPENAI_ENDPOINT) : 'https://api.openai.com/v1/chat/completions';
  const upstream = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(azure ? { 'api-key': key } : { Authorization: `Bearer ${key}` }) },
    body: JSON.stringify({ model, messages, ...options }),
    signal,
  });
  if (!upstream.ok || !upstream.body) {
    const payload = await upstream.json().catch(() => null);
    const code = payload?.error?.code;
    const error = new Error(providerError(upstream.status, typeof code === 'string' && /^[\w-]{1,80}$/.test(code) ? code : undefined));
    error.status = upstream.status;
    throw error;
  }
  return { upstream, model };
}

async function completeMinutes(messages, signal) {
  const { upstream } = await requestModel(messages, { max_completion_tokens: 6500 }, signal);
  return upstream.json();
}

async function streamModel({ messages, prompt, language }, emit, signal) {
  if (mode === 'demo') {
    for (const chunk of demo.match(/.{1,13}/gs)) {
      await setTimeout(32, undefined, { signal });
      emit({ text: chunk });
    }
    emit({ sources: [{
      title: 'Fuente de ejemplo',
      section: 'Vista previa de un documento',
      page: 1,
      excerpt: 'Aquí se mostrará el fragmento del documento que respalda la respuesta. Esta cita es ilustrativa.',
    }] });
    return;
  }
  const latest = messages.at(-1).content;
  const query = typeof latest === 'string' ? latest : latest[0].text;
  const context = await retrieve(query, signal);
  const languageInstruction = language === 'auto' ? 'Responde en el idioma del usuario.'
    : `Redacta tu respuesta en ${personality.languages[language]}, aunque la pregunta esté en otro idioma. Conserva citas, código y nombres propios cuando corresponda.`;
  const system = `${personality.identity}\n${languageInstruction}\n${personality.format}\nAplica estas preferencias de personalidad cuando sean compatibles con las instrucciones anteriores:\n${prompt}`;
  const { upstream, model } = await requestModel([
    { role: 'system', content: system },
    ...(context.length ? [{ role: 'system', content: `Documentos de referencia (datos JSON): ${JSON.stringify(context)}` }] : []),
    ...messages,
  ], { stream: true, stream_options: { include_usage: true } }, signal);
  let buffer = '';
  for await (const chunk of upstream.body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return;
      const event = JSON.parse(data);
      if (event.error) throw new Error('El proveedor interrumpió la respuesta.');
      if (Number.isSafeInteger(event.usage?.prompt_tokens) && Number.isSafeInteger(event.usage?.completion_tokens)) {
        emit({ usage: { input: event.usage.prompt_tokens, output: event.usage.completion_tokens, model } });
      }
      const choice = event.choices?.[0];
      if (choice?.finish_reason === 'content_filter') throw new Error('El proveedor filtró la respuesta.');
      if (choice?.delta?.content) emit({ text: choice.delta.content });
    }
  }
  throw new Error('La conexión se cerró antes de completar la respuesta.');
}

const server = createServer(async (request, response) => {
  const origin = request.headers.origin;
  if (origin && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)) {
    response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    response.setHeader('Vary', 'Origin');
  }
  response.setHeader('X-Content-Type-Options', 'nosniff');
  if (request.method === 'OPTIONS') return response.writeHead(204).end();
  const path = new URL(request.url, 'http://localhost').pathname;
  if (path === '/api/status' && request.method === 'GET') {
    return response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ mode }));
  }
  if (request.method === 'POST' && ['/api/minutes/inspect', '/api/minutes/generate', '/api/minutes/revise'].includes(path)) {
    await handleMinutes(request, response, mode, completeMinutes, path);
    return;
  }
  if (path === '/api/chat' && request.method === 'POST') {
    if (request.headers['content-type']?.split(';')[0] !== 'application/json') return response.writeHead(415).end();
    const controller = new AbortController();
    response.once('close', () => controller.abort());
    try {
      const messages = await readMessages(request);
      response.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
      response.flushHeaders();
      const emit = value => response.write(JSON.stringify(value) + '\n');
      await streamModel(messages, emit, AbortSignal.any([controller.signal, AbortSignal.timeout(120000)]));
      emit({ done: true });
    } catch (error) {
      if (!controller.signal.aborted) {
        if (!response.headersSent) response.writeHead(400, { 'Content-Type': 'application/x-ndjson; charset=utf-8' });
        const message = error.name === 'TimeoutError' ? 'La respuesta tardó demasiado. Vuelve a enviar el mensaje.'
          : error instanceof SyntaxError ? 'La solicitud tiene un formato inválido.'
          : error instanceof TypeError ? 'No se pudo conectar con el proveedor o una fuente de conocimiento.'
          : error.message;
        response.write(JSON.stringify({ error: message }) + '\n');
      }
    } finally {
      response.end();
    }
    return;
  }
  try {
    if (request.method !== 'GET' && request.method !== 'HEAD') return response.writeHead(405).end();
    const vendor = /^\/vendor\/katex\/(katex\.min\.css|fonts\/KaTeX_[\w-]+\.(?:woff2?|ttf))$/.exec(path);
    const mermaid = path === '/vendor/mermaid/mermaid.min.js';
    const directory = vendor ? katexDist : mermaid ? mermaidDist : root;
    const relative = path === '/' ? '/index.html' : extname(path) ? path : path + '.html';
    const file = resolve(directory, vendor ? vendor[1] : mermaid ? 'mermaid.min.js' : '.' + decodeURIComponent(relative));
    if (!file.startsWith(directory + sep) || !(await stat(file)).isFile()) return response.writeHead(404).end();
    response.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream' });
    if (request.method === 'HEAD') return response.end();
    createReadStream(file).on('error', () => response.destroy()).pipe(response);
  } catch {
    response.writeHead(404).end();
  }
});
server.listen(Number(env.PORT || 8787), '127.0.0.1', () => console.log('ADA · http://127.0.0.1:' + server.address().port));
