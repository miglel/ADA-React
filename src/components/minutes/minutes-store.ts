import { scoped } from '../session';
import { minuteExamples } from './minute-examples';

export type Project = { id: string; name: string; description: string; owner: string; createdAt: number };
export type MinuteImage = { id: string; name: string; data: string };
export type Minute = {
  id: string;
  title: string;
  projectId?: string;
  meetingDate: string;
  template: string;
  createdAt: number;
  updatedAt: number;
  content: string;
  images: MinuteImage[];
};

let database: Promise<IDBDatabase> | undefined;

function openMinutes() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(scoped('ada-minutes'), 2);
    request.onupgradeneeded = ({ oldVersion }) => {
      if (oldVersion < 1) {
        request.result.createObjectStore('minutes', { keyPath: 'id' });
        request.result.createObjectStore('projects', { keyPath: 'id' });
      }
      const transaction = request.transaction!;
      const { projects, minutes } = minuteExamples(Date.now());
      projects.forEach(project => transaction.objectStore('projects').add(project));
      minutes.forEach(minute => transaction.objectStore('minutes').add(minute));
    };
    request.onsuccess = () => {
      const opened = request.result;
      opened.onversionchange = () => { opened.close(); database = undefined; };
      resolve(opened);
    };
    request.onerror = () => reject(request.error);
  });
  return database;
}

async function readAll<T>(store: 'minutes' | 'projects') {
  const db = await openMinutes();
  return new Promise<T[]>((resolve, reject) => {
    const request = db.transaction(store).objectStore(store).getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function saveRecord<T>(store: 'minutes' | 'projects', value: T) {
  const db = await openMinutes();
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(store, 'readwrite');
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
    transaction.objectStore(store).put(value);
  });
}

export const loadMinutes = () => readAll<Minute>('minutes');
export const loadProjects = () => readAll<Project>('projects');
export const saveMinute = (minute: Minute) => saveRecord('minutes', minute);
export const saveProject = (project: Project) => saveRecord('projects', project);
