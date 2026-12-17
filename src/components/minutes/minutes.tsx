import { scoped, uuid } from '../session';
import { Link } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import { printConversation } from '../chat/conversation-file';
import { defaultPreferences, preferencesKey, tableTextColor } from '../chat/settings';
import type { Appearance } from '../chat/settings';
import { MinuteForm } from './minute-form';
import { MinuteLibrary, ProjectMinutes } from './minute-library';
import type { ExportFormat } from './minute-library';
import { MinutePaper, MinutePreview } from './minute-preview';
import { api, generateMinute, prettyDate, reviseMinute, splitMinute } from './minutes-api';
import type { GenerationInput } from './minutes-api';
import { loadMinutes, loadProjects, saveMinute, saveProject } from './minutes-store';
import type { Minute, Project } from './minutes-store';
import '../chat/chat.css';
import './minutes.css';

type View = { kind: 'library' } | { kind: 'project'; projectId: string } |
  { kind: 'new'; projectId?: string } | { kind: 'preview'; minuteId: string; fromProject?: string };
type ExportJob = { minute: Minute; format: ExportFormat };

const stamp = () => Date.now();

function ExportHost({ job, project, appearance, onComplete }: {
  job: ExportJob; project: string; appearance: Appearance; onComplete: (message?: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const started = useRef(false);
  const [ready, setReady] = useState(false);
  const notify = useCallback(() => setReady(true), []);
  useEffect(() => {
    if (!ready || !host.current || started.current) return;
    started.current = true;
    const element = host.current;
    const { minute, format } = job;
    async function processExport() {
      try {
        const images = [...element.querySelectorAll('img')];
        images.forEach(image => { image.loading = 'eager'; });
        if (format === 'word') {
          const { exportWord } = await import('../chat/word-export');
          await exportWord({ id: minute.id, title: minute.title, updatedAt: minute.updatedAt,
            messages: [{ id: minute.id, role: 'assistant', text: minute.content }] },
          element, { date: prettyDate(minute.meetingDate), project });
        } else {
          let timer: number | undefined;
          try {
            await Promise.race([Promise.allSettled(images.map(image => image.decode())),
              new Promise<void>(resolve => { timer = window.setTimeout(resolve, 3500); })]);
          } finally { window.clearTimeout(timer); }
          printConversation(minute.title);
        }
        onComplete();
      } catch { onComplete('No se pudo exportar la minuta. Vuelve a intentar.'); }
    }
    void processExport();
  }, [job, onComplete, project, ready]);
  return <div className="minute-export-host" ref={host} aria-hidden="true">
    <MinutePaper minute={job.minute} project={project} appearance={appearance} onRendered={notify} />
  </div>;
}

export default function Minutes() {
  const [minutes, setMinutes] = useState<Minute[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [view, setView] = useState<View>({ kind: 'library' });
  const [appearance, setAppearance] = useState(defaultPreferences.appearance);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [projectSaving, setProjectSaving] = useState(false);
  const [error, setError] = useState('');
  const [projectError, setProjectError] = useState('');
  const [job, setJob] = useState<ExportJob>();
  const projectDialog = useRef<HTMLDialogElement>(null);
  const projectForm = useRef<HTMLFormElement>(null);
  const content = useRef<HTMLElement>(null);

  useEffect(() => {
    let mounted = true;
    void Promise.all([loadMinutes(), loadProjects()]).then(([items, groups]) => {
      if (!mounted) return;
      setMinutes(items);
      setProjects(groups.sort((a, b) => a.name.localeCompare(b.name, 'es-MX')));
      try {
        const stored = JSON.parse(localStorage.getItem(scoped(preferencesKey)) ?? 'null');
        if (stored?.appearance) setAppearance({ ...defaultPreferences.appearance, ...stored.appearance });
      } catch { /* The default theme is available even when preferences cannot be read. */ }
    }).catch(() => { if (mounted) setError('No se pudo leer el historial local de minutas.'); })
      .finally(() => { if (mounted) setLoading(false); });
    return () => { mounted = false; };
  }, []);

  const completeExport = useCallback((message = '') => {
    setJob(undefined);
    if (message) setError(message);
  }, []);

  function navigate(next: View) {
    setError('');
    setView(next);
    content.current?.scrollTo({ top: 0 });
  }

  function projectName(id?: string) { return projects.find(item => item.id === id)?.name ?? 'Sin proyecto'; }

  async function createProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (projectSaving) return;
    const data = new FormData(event.currentTarget);
    const name = String(data.get('name') ?? '').trim();
    if (!name) { setProjectError('Escribe el nombre del proyecto.'); return; }
    if (projects.some(project => project.name.localeCompare(name, 'es-MX', { sensitivity: 'base' }) === 0)) {
      setProjectError('Ya existe un proyecto con ese nombre.');
      return;
    }
    setProjectSaving(true);
    try {
      const project = { id: uuid(), name, description: String(data.get('description') ?? '').trim(),
        owner: String(data.get('owner') ?? '').trim(), createdAt: stamp() };
      await saveProject(project);
      setProjects(prior => [...prior, project].sort((a, b) => a.name.localeCompare(b.name, 'es-MX')));
      projectDialog.current?.close();
    } catch { setProjectError('No se pudo guardar el proyecto en este navegador.'); }
    finally { setProjectSaving(false); }
  }

  async function persist(minute: Minute) {
    try { await saveMinute(minute); }
    catch { throw new Error('No se pudo guardar la minuta en este navegador.'); }
    setMinutes(prior => [minute, ...prior.filter(item => item.id !== minute.id)]);
  }

  async function generate(input: GenerationInput, projectId: string, template: string) {
    if (saving) return;
    const fromProject = view.kind === 'new' ? view.projectId : undefined;
    setSaving(true);
    setError('');
    try {
      const result = await generateMinute(input);
      const now = stamp();
      const { content, title } = splitMinute(result.content, input.title.trim() || 'Minuta de la sesión');
      const minute = { id: uuid(), title: input.title.trim() || title, content, projectId: projectId || undefined,
        template, meetingDate: input.meetingDate, images: result.images, createdAt: now, updatedAt: now };
      await persist(minute);
      navigate({ kind: 'preview', minuteId: minute.id, fromProject });
    } catch (cause) { setError((cause as Error).message); }
    finally { setSaving(false); }
  }

  async function revise(draft: Minute, instruction: string) {
    const result = await reviseMinute(draft, instruction, draft.projectId ? projectName(draft.projectId) : '');
    const next = splitMinute(result.content, draft.title);
    await persist({ ...draft, ...next, updatedAt: stamp() });
  }

  function exportMinute(minute: Minute, format: ExportFormat) {
    if (job) return;
    setError('');
    setJob({ minute, format });
  }

  const resultProps = { exporting: !!job, onExport: exportMinute };
  const project = view.kind === 'project' ? projects.find(item => item.id === view.projectId) : undefined;
  const preview = view.kind === 'preview' ? minutes.find(item => item.id === view.minuteId) : undefined;

  return <div className="ada minutes-app" data-theme={appearance.theme} style={{
    '--table-header': appearance.tableHeader, '--table-border': appearance.tableBorder,
    '--table-ink': tableTextColor(appearance.tableHeader),
  } as CSSProperties}>
    <link rel="stylesheet" href={api + '/vendor/katex/katex.min.css'} precedence="default" />
    <div className="minutes-screen">
      <header className="minute-topbar">
        <Link href="/" asChild><a className="minute-logo" aria-label="ADA, volver al chat"><img src="/ada/banner.png" alt="ADA" /></a></Link>
        <button type="button" className="minute-back" disabled={saving} onClick={() => navigate({ kind: 'library' })}>Minutas</button>
        <Link href="/" asChild><a className="minute-secondary minute-chat-link">Volver al chat</a></Link>
      </header>
      <main className="minutes-content" ref={content}>
        <div className="minutes-inner">
          {error && <p className="error" role="alert">{error}</p>}
          {job && <p className="minute-export-progress" role="status">Preparando {job.format === 'pdf' ? 'PDF' : 'Word'}…</p>}
          {loading ? <p role="status">Cargando minutas…</p> : <>
            {view.kind === 'library' && <MinuteLibrary minutes={minutes} projects={projects} projectName={projectName}
              {...resultProps} onNew={() => navigate({ kind: 'new' })}
              onNewProject={() => { setProjectError(''); projectForm.current?.reset(); projectDialog.current?.showModal(); }}
              onProject={projectId => navigate({ kind: 'project', projectId })}
              onOpen={minute => navigate({ kind: 'preview', minuteId: minute.id })} />}
            {view.kind === 'project' && project && <ProjectMinutes key={project.id} project={project}
              minutes={minutes.filter(minute => minute.projectId === project.id)} {...resultProps}
              onBack={() => navigate({ kind: 'library' })} onNew={() => navigate({ kind: 'new', projectId: project.id })}
              onOpen={minute => navigate({ kind: 'preview', minuteId: minute.id, fromProject: project.id })} />}
            {view.kind === 'new' && <MinuteForm key={view.projectId ?? 'new'} projectId={view.projectId} projects={projects} busy={saving}
              onCancel={() => navigate(view.projectId ? { kind: 'project', projectId: view.projectId } : { kind: 'library' })}
              onGenerate={(input, id, template) => void generate(input, id, template)} />}
            {view.kind === 'preview' && preview && <MinutePreview key={preview.id} minute={preview} appearance={appearance}
              project={preview.projectId ? projectName(preview.projectId) : ''} {...resultProps}
              back={() => navigate(view.fromProject ? { kind: 'project', projectId: view.fromProject } : { kind: 'library' })}
              onSave={minute => persist({ ...minute, updatedAt: stamp() })} onRevise={revise} />}
          </>}
        </div>
      </main>
      <dialog ref={projectDialog} className="chat-dialog minute-project-dialog" aria-labelledby="new-project-title"
        onCancel={event => { if (projectSaving) event.preventDefault(); }}>
        <form ref={projectForm} onSubmit={createProject}>
          <h2 id="new-project-title">Agregar proyecto</h2>
          <label>Nombre <input name="name" maxLength={100} required disabled={projectSaving} /></label>
          <label>Descripción <textarea name="description" rows={3} maxLength={400} disabled={projectSaving} /></label>
          <label>Responsable <input name="owner" maxLength={100} disabled={projectSaving} /></label>
          {projectError && <p className="error" role="alert">{projectError}</p>}
          <div className="minute-preview-actions">
            <button type="button" className="minute-secondary" disabled={projectSaving} onClick={() => projectDialog.current?.close()}>Cancelar</button>
            <button type="submit" className="minute-primary" disabled={projectSaving}>Crear proyecto</button>
          </div>
        </form>
      </dialog>
    </div>
    {job && <ExportHost job={job} appearance={appearance} project={job.minute.projectId ? projectName(job.minute.projectId) : ''} onComplete={completeExport} />}
  </div>;
}
