import type { Minute, MinuteImage } from './minutes-store';

export const api = process.env.EXPO_PUBLIC_ADA_API_URL ?? (__DEV__ ? 'http://localhost:8787' : '');
const mb = 1024 * 1024;
const imageTypes = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', webp: 'webp', gif: 'gif' } as const;
export const documentAccept = '.pdf,.doc,.docx,.txt';
export const templateAccept = '.pdf,.doc,.docx';
export const imageAccept = '.png,.jpg,.jpeg,.webp,.gif';

export function imageType(file: File) {
  const ext = file.name.split('.').at(-1)?.toLowerCase() ?? '';
  return Object.hasOwn(imageTypes, ext) ? imageTypes[ext as keyof typeof imageTypes] : undefined;
}

export function assertUpload(file: File, accept: string, max = 10) {
  const extension = '.' + (file.name.split('.').at(-1)?.toLowerCase() ?? '');
  if (!accept.split(',').includes(extension)) throw new Error(`«${file.name}» tiene un formato no compatible.`);
  if (!file.size || file.size > max * mb) throw new Error(`«${file.name}» está vacío o supera el límite de ${max} MB.`);
}

function readData(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error(`No se pudo leer «${file.name}».`));
    reader.readAsDataURL(file);
  });
}

export async function encodeFile(file: File) {
  return { name: file.name, base64: await readData(file) };
}

export async function encodeImage(file: File): Promise<MinuteImage> {
  assertUpload(file, imageAccept, 8);
  return { id: crypto.randomUUID(), name: file.name, data: `data:image/${imageType(file)};base64,${await readData(file)}` };
}

export const imageUpload = ({ id, name, data }: MinuteImage) => ({ id, name, base64: data.split(',')[1] });

async function request<T>(action: string, payload: unknown): Promise<T> {
  const response = await fetch(api + '/api/minutes/' + action, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    signal: AbortSignal.timeout(170000),
  }).catch((error: Error) => {
    throw new Error(error.name === 'TimeoutError' ? 'La solicitud tardó demasiado. Vuelve a intentar.'
      : 'No se pudo conectar con el servidor de ADA. Comprueba que esté iniciado.');
  });
  const parsed = await response.json().catch(() => null);
  if (!response.ok || !parsed) throw new Error(parsed?.error || `No se pudo procesar la minuta (HTTP ${response.status}).`);
  return parsed;
}

export const inspectTemplate = async (file: File) =>
  request<{ text: string; truncated: boolean }>('inspect', { file: await encodeFile(file) });

export type GenerationInput = {
  title: string; project: string; meetingDate: string; additional: string;
  transcript: File; templateId: string; customTemplate?: File; attachments: File[];
};

export async function generateMinute({ transcript, customTemplate, attachments, ...fields }: GenerationInput) {
  const total = transcript.size + (customTemplate?.size ?? 0) + attachments.reduce((bytes, file) => bytes + file.size, 0);
  if (total > 30 * mb) throw new Error('Los archivos pueden pesar hasta 30 MB en conjunto.');
  const imageFiles = attachments.filter(imageType);
  const images = await Promise.all(imageFiles.map(encodeImage));
  const documents = await Promise.all(attachments.filter(file => !imageType(file)).map(encodeFile));
  const result = await request<{ content: string }>('generate', {
    ...fields,
    transcript: await encodeFile(transcript),
    customTemplate: customTemplate ? await encodeFile(customTemplate) : undefined,
    attachments: [...documents, ...images.map(imageUpload)],
  });
  return { ...result, images };
}

export const reviseMinute = (minute: Minute, adjustment: string, project: string) =>
  request<{ content: string }>('revise', {
    current: ['# ' + minute.title, minute.content].filter(Boolean).join('\n\n'), title: minute.title,
    meetingDate: minute.meetingDate, project, adjustment, attachments: minute.images.map(imageUpload),
  });

export function splitMinute(content: string, fallback: string) {
  const heading = content.trim().match(/^#\s+([^\r\n]+)\s*(?:\r?\n|$)/);
  return { title: (heading?.[1].replace(/[*_`]/g, '').trim() || fallback).slice(0, 160),
    content: heading ? content.trim().slice(heading[0].length).trim() : content.trim() };
}

export function minuteMarkdown(minute: Minute) {
  return minute.content.replace(/!\[([^\]\r\n]*)\]\(ada-image:([a-z0-9-]+)\)/gi, (_, alt, id) => {
    const image = minute.images.find(item => item.id === id);
    return image ? `![${alt}](${image.data})` : `[Imagen: ${alt || 'Adjunto no disponible'}]`;
  });
}

export function prettyDate(value: string) {
  if (!value) return 'Fecha por confirmar';
  const date = new Date(value + 'T12:00:00');
  return Number.isNaN(date.getTime()) ? 'Fecha por confirmar' : date.toLocaleDateString('es-MX', { dateStyle: 'long' });
}
