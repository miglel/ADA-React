import { useState } from 'react';
import { prettyDate } from './minutes-api';
import type { Minute, Project } from './minutes-store';

export type ExportFormat = 'pdf' | 'word';
type Exports = { exporting: boolean; onExport: (minute: Minute, format: ExportFormat) => void };

export function ExportButtons({ minute, exporting, onExport }: Exports & { minute: Minute }) {
  return <div className="minute-export-buttons" aria-label={`Descargar ${minute.title}`}>
    <button type="button" className="minute-secondary" disabled={exporting} onClick={() => onExport(minute, 'pdf')}>PDF</button>
    <button type="button" className="minute-secondary" disabled={exporting} onClick={() => onExport(minute, 'word')}>Word</button>
  </div>;
}

type Results = Exports & { minutes: Minute[]; onOpen: (minute: Minute) => void; projectName?: (id?: string) => string };

function Cards({ minutes, onOpen, projectName, ...exports }: Results) {
  return <div className="minute-card-grid">{minutes.map(minute => <article className="minute-card" key={minute.id}>
    <button type="button" className="minute-card-body" onClick={() => onOpen(minute)}>
      <span className="minute-card-icon" aria-hidden="true">▤</span>
      <strong>{minute.title}</strong>
      <span>{prettyDate(minute.meetingDate)}{projectName ? ' · ' + projectName(minute.projectId) : ''}</span>
    </button>
    <ExportButtons minute={minute} {...exports} />
  </article>)}</div>;
}

type Library = Results & {
  projects: Project[];
  onNew: () => void;
  onNewProject: () => void;
  onProject: (id: string) => void;
};

export function MinuteLibrary({ projects, onNew, onNewProject, onProject, ...results }: Library) {
  const [all, setAll] = useState(false);
  const ordered = [...results.minutes].sort((a, b) => b.createdAt - a.createdAt);
  const recent = all ? ordered : ordered.slice(0, 6);
  return <div className="minute-library">
    <section aria-labelledby="minutes-title">
      <h1 id="minutes-title">Minutas</h1>
      <button type="button" className="minute-create-tile" onClick={onNew}>
        <span aria-hidden="true">＋</span><span><strong>Nueva minuta</strong><small>Genera un documento a partir de una transcripción.</small></span>
      </button>
    </section>
    <section aria-labelledby="recent-title">
      <div className="minute-section-header">
        <h2 id="recent-title">{all ? 'Todas las minutas' : 'Minutas recientes'}</h2>
        {ordered.length > 6 && <button type="button" className="minute-secondary" onClick={() => setAll(!all)}>
          {all ? 'Ver recientes' : 'Ver todas'}
        </button>}
      </div>
      {recent.length ? <Cards {...results} minutes={recent} /> : <p className="minute-empty">Aquí aparecerán las minutas que generes.</p>}
    </section>
    <section aria-labelledby="projects-title">
      <div className="minute-section-header">
        <h2 id="projects-title">Proyectos</h2>
        <button type="button" className="minute-secondary" onClick={onNewProject}>＋ Agregar proyecto</button>
      </div>
      {projects.length ? <div className="minute-card-grid">{projects.map(project => {
        const count = results.minutes.filter(minute => minute.projectId === project.id).length;
        return <button type="button" className="project-card" key={project.id} onClick={() => onProject(project.id)}>
          <span className="minute-card-icon" aria-hidden="true">⌑</span>
          <strong>{project.name}</strong>
          {project.description && <span>{project.description}</span>}
          <small>{count} {count === 1 ? 'minuta' : 'minutas'}{project.owner ? ' · ' + project.owner : ''}</small>
        </button>;
      })}</div> : <p className="minute-empty">Crea un proyecto para reunir las minutas relacionadas.</p>}
    </section>
  </div>;
}

type ProjectView = Results & { project: Project; onBack: () => void; onNew: () => void };
type Sort = 'created' | 'newest' | 'oldest' | 'title';

function groupDate(key: string, grouping: string) {
  if (!key) return 'Sin fecha';
  if (grouping === 'year') return key;
  return new Date(key + '-01T12:00:00').toLocaleDateString('es-MX', { month: 'long', year: 'numeric' });
}

export function ProjectMinutes({ project, onBack, onNew, ...results }: ProjectView) {
  const [view, setView] = useState<'cards' | 'table'>('cards');
  const [sort, setSort] = useState<Sort>('created');
  const [grouping, setGrouping] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const filtered = results.minutes.filter(minute =>
    (!start || minute.meetingDate >= start) && (!end || (!!minute.meetingDate && minute.meetingDate <= end)))
    .sort((a, b) => {
      if (sort === 'created') return b.createdAt - a.createdAt;
      if (sort === 'title') return a.title.localeCompare(b.title, 'es-MX');
      if (!a.meetingDate || !b.meetingDate) return Number(!a.meetingDate) - Number(!b.meetingDate);
      return sort === 'oldest' ? a.meetingDate.localeCompare(b.meetingDate) : b.meetingDate.localeCompare(a.meetingDate);
    });
  const groups = new Map<string, Minute[]>();
  for (const minute of filtered) {
    const key = grouping ? minute.meetingDate.slice(0, grouping === 'year' ? 4 : 7) : '';
    const group = groups.get(key) ?? [];
    group.push(minute);
    groups.set(key, group);
  }
  const ordered = [...groups.entries()].sort(([a], [b]) =>
    a && b ? (sort === 'oldest' ? a.localeCompare(b) : b.localeCompare(a)) : Number(!a) - Number(!b));

  return <section>
    <button type="button" className="minute-back" onClick={onBack}>← Minutas y proyectos</button>
    <div className="minute-section-header">
      <div><h1>{project.name}</h1>{project.description && <p>{project.description}</p>}
        {project.owner && <p>Responsable · {project.owner}</p>}</div>
      <button type="button" className="minute-primary" onClick={onNew}>＋ Nueva minuta</button>
    </div>
    <div className="minute-filters">
      <div className="minute-view-switch" aria-label="Vista de minutas">
        <button type="button" className="minute-secondary" aria-pressed={view === 'cards'} onClick={() => setView('cards')}>Tarjetas</button>
        <button type="button" className="minute-secondary" aria-pressed={view === 'table'} onClick={() => setView('table')}>Tabla</button>
      </div>
      <label>Ordenar <select value={sort} onChange={event => setSort(event.target.value as Sort)}>
        <option value="created">Creación más reciente</option><option value="newest">Fecha de sesión más reciente</option>
        <option value="oldest">Fecha de sesión más antigua</option><option value="title">Título</option>
      </select></label>
      <label>Agrupar <select value={grouping} onChange={event => setGrouping(event.target.value)}>
        <option value="">Sin agrupar</option><option value="month">Por mes</option><option value="year">Por año</option>
      </select></label>
      <label>Desde <input type="date" aria-label="Fecha de sesión desde" value={start} onChange={event => setStart(event.target.value)} /></label>
      <label>Hasta <input type="date" aria-label="Fecha de sesión hasta" value={end} onChange={event => setEnd(event.target.value)} /></label>
      {(start || end) && <button type="button" className="minute-secondary" onClick={() => { setStart(''); setEnd(''); }}>Limpiar fechas</button>}
    </div>
    {start && end && start > end ? <p className="error" role="alert">La fecha inicial debe ser anterior o igual a la final.</p>
      : !filtered.length ? <p className="minute-empty">{results.minutes.length ? 'Ninguna minuta coincide con las fechas elegidas.' : 'El proyecto aún no tiene minutas.'}</p>
        : ordered.map(([key, minutes]) => <section key={key} className="minute-date-group">
          {grouping && <h2>{groupDate(key, grouping)}</h2>}
          {view === 'cards' ? <Cards {...results} minutes={minutes} /> :
            <div className="minute-table-wrap"><table className="minute-table">
              <thead><tr><th>Título</th><th>Fecha de sesión</th><th>Plantilla</th><th>Descargas</th></tr></thead>
              <tbody>{minutes.map(minute => <tr key={minute.id}>
                <th scope="row"><button type="button" className="minute-back" onClick={() => results.onOpen(minute)}>{minute.title}</button></th>
                <td>{prettyDate(minute.meetingDate)}</td><td>{minute.template}</td>
                <td><ExportButtons minute={minute} {...results} /></td>
              </tr>)}</tbody>
            </table></div>}
        </section>)}
  </section>;
}
