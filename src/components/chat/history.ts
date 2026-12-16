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

export async function loadHistory(): Promise<Conversation[]> {
  const db = await openHistory();
  return new Promise((resolve, reject) => {
    const request = db.transaction('conversations').objectStore('conversations').getAll();
    request.onsuccess = () => resolve(request.result.sort((a, b) => b.updatedAt - a.updatedAt));
    request.onerror = () => reject(request.error);
  });
}

export async function saveConversation(conversation: Conversation): Promise<void> {
  return writeHistory('conversations', store => { store.put(conversation); });
}

export async function deleteConversations(ids: string[]): Promise<void> {
  return writeHistory('conversations', store => ids.forEach(id => store.delete(id)));
}

export async function loadSpaces(): Promise<ChatSpace[]> {
  const db = await openHistory();
  return new Promise((resolve, reject) => {
    const request = db.transaction('spaces').objectStore('spaces').getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveSpace(space: ChatSpace): Promise<void> {
  return writeHistory('spaces', store => { store.put(space); });
}

export async function moveConversations(ids: string[], spaceId: string): Promise<void> {
  return writeHistory('conversations', store => {
    for (const id of ids) {
      const request = store.get(id);
      request.onsuccess = () => {
        if (request.result) store.put({ ...request.result, spaceId });
      };
    }
  });
}

async function writeHistory(name: string, write: (store: IDBObjectStore) => void) {
  const db = await openHistory();
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(name, 'readwrite');
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
    write(transaction.objectStore(name));
  });
}
