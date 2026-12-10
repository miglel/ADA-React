import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { Answer } from '../chat/answer';
import type { Appearance } from '../chat/settings';
import { api, encodeImage, imageAccept, minuteMarkdown, prettyDate } from './minutes-api';
import { ExportButtons } from './minute-library';
import type { ExportFormat } from './minute-library';
import type { Minute } from './minutes-store';

export function MinutePaper({ minute, project, appearance, onRendered }: {
  minute: Minute; project: string; appearance: Appearance; onRendered?: () => void;
}) {
  const markdown = useMemo(() => minuteMarkdown(minute), [minute]);
  return <article className="minute-paper" data-message={minute.id}>
    <header>
      <img className="minute-paper-brand" src="/ada/banner.png" alt="ADA" />
      <h1>{minute.title || 'Minuta de la sesión'}</h1>
      <p>{prettyDate(minute.meetingDate)}{project && ' · ' + project}</p>
    </header>
    <Answer text={markdown} pending={false} api={api} appearance={appearance} onRendered={onRendered} />
  </article>;
}

type Props = {
  minute: Minute;
  project: string;
  appearance: Appearance;
  exporting: boolean;
  back: () => void;
  onExport: (minute: Minute, format: ExportFormat) => void;
  onSave: (minute: Minute) => Promise<void>;
  onRevise: (draft: Minute, instructions: string) => Promise<void>;
};
type VisualKind = 'chart' | 'timeline';

const mermaidText = (value: string) => value.replace(/[\x00-\x1f:;{}`%<>]/g, ' ').trim();

export function MinutePreview({ minute, project, appearance, exporting, back, onExport, onSave, onRevise }: Props) {
  const [draft, setDraft] = useState<Minute>();
  const [instruction, setInstruction] = useState('');
  const [busy, setBusy] = useState<'save' | 'revise' | 'image'>();
  const [error, setError] = useState('');
  const [visual, setVisual] = useState<VisualKind>();
  const [visualTitle, setVisualTitle] = useState('');
  const [visualRows, setVisualRows] = useState('');
  const [chartType, setChartType] = useState<'bar' | 'line'>('bar');
  const current = draft ?? minute;

  function beginVisual(kind: VisualKind) {
    setVisual(kind);
    setVisualTitle('');
    setVisualRows('');
    setError('');
  }

  function insertVisual() {
    if (!draft || !visual || !visualTitle.trim()) return;
    const rows = visualRows.trim().split(/\r?\n/).filter(row => row.trim()).map(row => {
      const index = row.indexOf('|');
      return index < 0 ? ['', ''] : [row.slice(0, index).trim(), row.slice(index + 1).trim()];
    });
    if (!rows.length || rows.length > (visual === 'chart' ? 12 : 16) || rows.some(row => !row[0] || !row[1])) {
      setError('Escribe una fila por línea y separa sus dos campos con |.');
      return;
    }
    let block;
    if (visual === 'chart') {
      if (rows.some(([label, value]) => label.length > 80 || !/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value) || Math.abs(Number(value)) > 1e12) ||
        (chartType === 'line' && rows.length < 2)) {
        setError('Revisa los valores numéricos. Una gráfica de líneas requiere al menos dos puntos.');
        return;
      }
      block = 'chart\n' + JSON.stringify({ type: chartType, title: visualTitle.trim(),
        data: rows.map(([label, value]) => ({ label, value: Number(value) })) });
    } else {
      const clean = rows.map(([date, activity]) => [mermaidText(date), mermaidText(activity)]);
      if (!mermaidText(visualTitle) || clean.some(([date, activity]) => !date || !activity || date.length > 80 || activity.length > 200)) {
        setError('El cronograma requiere un título, fechas e hitos legibles.');
        return;
      }
      block = ['mermaid', 'timeline', '  title ' + mermaidText(visualTitle),
        ...clean.map(([date, activity]) => `  ${date} : ${activity}`)].join('\n');
    }
    setDraft({ ...draft, content: draft.content.trimEnd() + '\n\n```' + block + '\n```' });
    setError('');
    setVisual(undefined);
  }

  function valid(minute: Minute) {
    if (!minute.title.trim() || !minute.content.trim()) {
      setError('La minuta necesita título y contenido.');
      return false;
    }
    if (minute.content.length > 130000) {
      setError('El contenido de la minuta supera los 130 000 caracteres.');
      return false;
    }
    return true;
  }

  async function addImage(file?: File) {
    if (!file || !draft || busy) return;
    setError('');
    if (draft.images.length >= 3) {
      setError('La minuta admite hasta tres imágenes.');
      return;
    }
    setBusy('image');
    try {
      const image = await encodeImage(file);
      const description = file.name.replace(/\.[^.]+$/, '').replace(/[\[\]<>\r\n]/g, '');
      setDraft(previous => previous && ({ ...previous, images: [...previous.images, image],
        content: previous.content.trimEnd() + `\n\n![${description}](ada-image:${image.id})` }));
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(undefined); }
  }

  async function save() {
    if (!draft || busy || !valid(draft)) return;
    setError('');
    setBusy('save');
    try {
      await onSave({ ...draft, title: draft.title.trim(), content: draft.content.trim() });
      setDraft(undefined);
      setVisual(undefined);
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(undefined); }
  }

  async function revise(event: FormEvent) {
    event.preventDefault();
    if (busy || !instruction.trim() || !valid(current)) return;
    setError('');
    setBusy('revise');
    try {
      await onRevise(current, instruction.trim());
      setInstruction('');
      setDraft(undefined);
      setVisual(undefined);
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(undefined); }
  }

  return <section className="minute-preview">
    <div className="minute-section-header">
      <button type="button" className="minute-back" disabled={!!busy} onClick={back}>← Volver a minutas</button>
      <div className="minute-preview-actions">
        <button type="button" className="minute-secondary" disabled={!!busy || !!draft}
          onClick={() => { setDraft(minute); setError(''); }}>Editar minuta</button>
        <ExportButtons minute={minute} exporting={exporting || !!busy || !!draft} onExport={onExport} />
      </div>
    </div>
    {draft && <div className="minute-editor">
      <h2>Edición manual</h2>
      <div className="minute-fields">
        <label>Título <input maxLength={160} value={draft.title} disabled={!!busy}
          onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
        <label>Fecha de la sesión <input type="date" value={draft.meetingDate} disabled={!!busy}
          onChange={event => setDraft({ ...draft, meetingDate: event.target.value })} /></label>
      </div>
      <label>Contenido (Markdown) <textarea rows={12} maxLength={130000} value={draft.content} disabled={!!busy}
        onChange={event => setDraft({ ...draft, content: event.target.value })} /></label>
      <div className="minute-preview-actions">
        <button type="button" className="minute-secondary" disabled={!!busy} onClick={() => beginVisual('chart')}>Insertar gráfica</button>
        <button type="button" className="minute-secondary" disabled={!!busy} onClick={() => beginVisual('timeline')}>Insertar cronograma</button>
        <label className="minute-secondary minute-inline-upload">Insertar imagen
          <input type="file" accept={imageAccept} disabled={!!busy} onChange={event => {
            void addImage(event.currentTarget.files?.[0]); event.currentTarget.value = '';
          }} />
        </label>
      </div>
      {visual && <div className="minute-visual-form">
        <h3>{visual === 'chart' ? 'Nueva gráfica' : 'Nuevo cronograma'}</h3>
        <label>Título <input maxLength={120} value={visualTitle} onChange={event => setVisualTitle(event.target.value)} /></label>
        {visual === 'chart' && <label>Tipo <select value={chartType} onChange={event => setChartType(event.target.value as typeof chartType)}>
          <option value="bar">Barras</option><option value="line">Líneas</option>
        </select></label>}
        <label>{visual === 'chart' ? 'Datos (etiqueta | valor)' : 'Hitos (fecha | actividad)'}
          <textarea rows={4} maxLength={5000} value={visualRows} onChange={event => setVisualRows(event.target.value)} />
        </label>
        <button className="minute-secondary" type="button" disabled={!!busy || !visualTitle.trim() || !visualRows.trim()}
          onClick={insertVisual}>Añadir al documento</button>
      </div>}
      <div className="minute-preview-actions">
        <button type="button" className="minute-secondary" disabled={!!busy}
          onClick={() => { setDraft(undefined); setVisual(undefined); setError(''); }}>Descartar cambios</button>
        <button type="button" className="minute-primary" disabled={!!busy} onClick={() => void save()}>Guardar cambios</button>
      </div>
    </div>}
    {error && <p role="alert" className="error">{error}</p>}
    <MinutePaper minute={current} project={project} appearance={appearance} />
    <form className="minute-revisions" onSubmit={revise}>
      <h2>Pedir un ajuste a ADA</h2>
      <label>¿Qué quieres cambiar?
        <textarea rows={3} maxLength={3500} placeholder="Por ejemplo: resume los riesgos y reúne los acuerdos en una tabla"
          value={instruction} disabled={!!busy} onChange={event => setInstruction(event.target.value)} />
      </label>
      <button className="minute-primary" type="submit" disabled={!!busy || !instruction.trim()}>Aplicar ajuste</button>
      {busy && <p role="status">{busy === 'revise' ? 'ADA está ajustando la minuta…' : busy === 'image' ? 'Cargando imagen…' : 'Guardando cambios…'}</p>}
    </form>
  </section>;
}
