import { api, authenticated, identity } from "../session";
export type Message = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  images?: string[];
  documents?: ChatDocument[];
  usage?: TokenUsage;
  sources?: SourcePreview[];
  sourcesVerified?: boolean;
  generatedFile?: GeneratedFile;
  fileOnly?: boolean;
  steps?: string[];
};

export type GeneratedFile = { name: string; path: string };

export type ChatDocument = { name: string; text: string; truncated?: boolean; indexedAs?: string };

export type TokenUsage = { input: number; output: number; model: string; imported?: true };
export type SourcePreview = { title: string; section?: string; page?: number; excerpt: string };

export type Conversation = {
  id: string;
  title: string;
  updatedAt: number;
  messages: Message[];
  spaceId?: string;
};

export type ChatSpace = { id: string; name: string };
export const defaultSpace = { id: 'default', name: 'Default' };

let database: Promise<IDBDatabase> | undefined;

function openHistory() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('ada-chat', 2);
    request.onupgradeneeded = event => {
      if (event.oldVersion < 1) request.result.createObjectStore('conversations', { keyPath: 'id' });
      request.result.createObjectStore('spaces', { keyPath: 'id' });
    };
    request.onsuccess = () => {
      const opened = request.result;
      opened.onversionchange = () => {
        opened.close();
        database = undefined;
      };
      resolve(opened);
    };
    request.onerror = () => reject(request.error);
  });
  return database;
}

async function write(change: unknown) {
  const response = await authenticated(api + '/api/history', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change),
  });
  if (!response.ok) throw new Error('No se pudo guardar el historial.');
}

async function importLegacy() {
  const db = await openHistory();
  for (const kind of ['spaces', 'conversations']) {
    const items = await new Promise<unknown[]>((resolve, reject) => {
      const request = db.transaction(kind).objectStore(kind).getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    for (const item of items) await write({ action: 'import', kind, item });
  }
  localStorage.setItem('ada-imported-v1', '1');
}

export async function loadHistory(): Promise<[Conversation[], ChatSpace[]]> {
  if (identity() === 'admin' && !localStorage.getItem('ada-imported-v1')) await importLegacy();
  const response = await authenticated(api + '/api/history');
  if (!response.ok) throw new Error('Historial no disponible');
  const { conversations, spaces }: { conversations: Conversation[]; spaces: ChatSpace[] } = await response.json();
  return [conversations.sort((a, b) => b.updatedAt - a.updatedAt), spaces];
}

let pending = Promise.resolve();
function enqueue(change: unknown) {
  const next = pending.then(() => write(change));
  pending = next.catch(() => {});
  return next;
}

export const saveConversation = (item: Conversation) => enqueue({ action: 'save', kind: 'conversations', item });
export const saveSpace = (item: ChatSpace) => enqueue({ action: 'save', kind: 'spaces', item });
export const deleteConversations = (ids: string[]) => enqueue({ action: 'delete', ids });
export const moveConversations = (ids: string[], spaceId: string) => enqueue({ action: 'move', ids, spaceId });
