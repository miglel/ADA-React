import { uuid } from '../session';
import type { ChatDocument, Conversation, Message, SourcePreview, TokenUsage } from './history';

const imagePattern = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/;
const maxFileSize = 64 * 1024 * 1024;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function boundedText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max;
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function isSourcePreview(value: unknown): value is SourcePreview {
  return isObject(value) && boundedText(value.title, 300) && !!value.title &&
    boundedText(value.excerpt, 12000) && !!value.excerpt &&
    (value.section === undefined || boundedText(value.section, 300)) &&
    (value.page === undefined || (isCount(value.page) && value.page > 0));
}

function isUsage(value: unknown): value is TokenUsage {
  return isObject(value) && isCount(value.input) && isCount(value.output) && boundedText(value.model, 150);
}

function parseMessage(value: unknown): Message {
  if (!isObject(value) || (value.role !== 'user' && value.role !== 'assistant') ||
      !boundedText(value.text, 1000000) ||
      (value.images !== undefined && (!Array.isArray(value.images) || value.images.length > 5 ||
        value.images.some(image => !boundedText(image, 3000000) || !imagePattern.test(image)))) ||
      (value.documents !== undefined && (!Array.isArray(value.documents) || value.documents.length > 3 ||
        value.documents.some(doc => !isObject(doc) || !boundedText(doc.name, 255) || !boundedText(doc.text, 12000) ||
          (doc.truncated !== undefined && typeof doc.truncated !== 'boolean')) ||
        value.documents.reduce((total, doc) => total + doc.text.length, 0) > 12000)) ||
      (value.sources !== undefined && (!Array.isArray(value.sources) || value.sources.length > 25 ||
        value.sources.some(source => !isSourcePreview(source)))) ||
      (value.usage !== undefined && !isUsage(value.usage))) {
    throw new Error('El respaldo contiene un mensaje, adjunto o fuente inválidos.');
  }
  return {
    id: uuid(),
    role: value.role,
    text: value.text,
    images: value.images as string[] | undefined,
    documents: value.documents as ChatDocument[] | undefined,
    fileOnly: value.fileOnly === true,
    generatedFile: isObject(value.generatedFile) && typeof value.generatedFile.name === 'string' &&
      typeof value.generatedFile.path === 'string' ? { name: value.generatedFile.name, path: value.generatedFile.path } : undefined,
    steps: Array.isArray(value.steps) ? value.steps.filter((step): step is string => typeof step === 'string').slice(0, 20) : undefined,
    sourcesVerified: value.sourcesVerified === true,
    sources: (value.sources as SourcePreview[] | undefined)?.map(({ title, section, page, excerpt }) => ({ title, section, page, excerpt })),
    usage: isUsage(value.usage) ? { input: value.usage.input, output: value.usage.output, model: value.usage.model, imported: true } : undefined,
  };
}

export async function importConversation(file: File): Promise<Conversation> {
  if (file.size > maxFileSize) throw new Error('El archivo supera el límite de 64 MB.');
  let data: unknown;
  try {
    data = JSON.parse(await file.text());
  } catch {
    throw new Error('El archivo no contiene JSON válido.');
  }
  if (!isObject(data) || data.format !== 'ada-conversation' || data.version !== 1 || !isObject(data.conversation)) {
    throw new Error('Selecciona un respaldo JSON exportado desde ADA.');
  }
  const { title, updatedAt, messages } = data.conversation;
  if (!boundedText(title, 300) || !title.trim() || typeof updatedAt !== 'number' ||
      !Number.isFinite(updatedAt) || updatedAt < 0 || updatedAt > 8640000000000000 ||
      !Array.isArray(messages) || !messages.length || messages.length > 5000) {
    throw new Error('El respaldo tiene una fecha, título o historial inválidos.');
  }
  return { id: uuid(), title, updatedAt, messages: messages.map(parseMessage) };
}

export function conversationFilename(title: string) {
  return title.normalize('NFKC').replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 70) || 'conversacion-ada';
}

export function printConversation(title: string) {
  const originalTitle = document.title;
  document.title = conversationFilename(title);
  try {
    window.print();
  } finally {
    document.title = originalTitle;
  }
}

export function downloadFile(blob: Blob, filename: string) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportBackup(conversation: Conversation) {
  const content = JSON.stringify({ format: 'ada-conversation', version: 1, conversation }, null, 2);
  const file = new Blob([content], { type: 'application/json' });
  if (file.size > maxFileSize) throw new Error('La conversación supera el tamaño máximo de respaldo de 64 MB.');
  downloadFile(file, conversationFilename(conversation.title) + '.json');
}
