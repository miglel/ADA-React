import { authenticated } from '../session';
import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';

type Document = { blob_name: string; status: string; size_bytes?: number };
type Job = { blob_name: string; status: string; progress: number; step: string; error: string };

const activeJob = (job?: Job) => job?.status === 'running' || job?.status === 'queued';
const labels: Record<string, string> = {
  pending: 'Pendiente', queued: 'En cola', indexing: 'Indexando', running: 'Indexando',
  ready: 'Indexado', done: 'Indexado', error: 'Error',
};

export function DocumentsPanel({ api }: { api: string }) {
  const [documents, setDocuments] = useState<Document[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const call = useCallback(async (path = '', options?: RequestInit) => {
    const response = await authenticated(api + '/api/documents' + path, options);
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(data?.error || 'No se pudo consultar el índice local.');
    return data;
  }, [api]);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const [nextDocuments, nextJobs] = await Promise.all([call('', { signal }), call('/jobs', { signal })]);
    if (!signal?.aborted) {
      setDocuments(nextDocuments);
      setJobs(nextJobs);
    }
  }, [call]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        await refresh(controller.signal);
      } catch (cause) {
        if (!controller.signal.aborted) setError((cause as Error).message);
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, 2500);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [refresh]);

  async function perform(action: () => Promise<string>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      setNotice(await action());
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      await refresh().catch(cause => setError((cause as Error).message));
      setBusy(false);
    }
  }

  async function index(name: string) {
    return call('/index', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ blob_name: name }),
    });
  }

  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    void perform(async () => {
      const { saved } = await call('/upload', { method: 'POST', body: data });
      form.reset();
      await index(saved);
      return `${saved} se envió a indexar.`;
    });
  }

  return (
    <section className="document-panel" aria-label="Administrar archivos">
      <form onSubmit={upload} className="document-actions">
        <label>Archivo para indexar <input name="file" type="file" required
          accept=".pdf,.docx,.txt,.md,.png,.jpg,.jpeg" disabled={busy} /></label>
        <button type="submit" disabled={busy}>{busy ? 'Procesando…' : 'Subir e indexar'}</button>
      </form>
      <p className="document-note">PDF, DOCX, TXT, Markdown, PNG y JPEG. Hasta 32 MB por solicitud.</p>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {documents.length === 0 && <p>No hay archivos en esta carpeta.</p>}
      <ul className="document-list">
        {documents.map(document => {
          const name = document.blob_name;
          const job = jobs.find(item => item.blob_name === name);
          const running = activeJob(job);
          const status = job?.status && job.status !== 'done' ? job.status : document.status;
          return (
            <li key={name}>
              <div>
                <strong>{name}</strong>
                <div>{labels[status] || status}{running && job ? ` · ${job.progress}% ${job.step}` : ''}</div>
                {job?.status === 'error' && <div>{job.error}</div>}
              </div>
              <div className="document-actions">
                <button type="button" disabled={busy || running}
                  onClick={() => void perform(async () => (await index(name)).message)}>
                  {document.status === 'ready' ? 'Reindexar' : 'Indexar'}
                </button>
                <button type="button" disabled={busy || running} onClick={() => {
                  if (!window.confirm(`¿Eliminar ${name} del índice y del disco?`)) return;
                  void perform(async () => {
                    await call('?' + new URLSearchParams({ blob_name: name }), { method: 'DELETE' });
                    return `${name} eliminado.`;
                  });
                }}>Eliminar</button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
