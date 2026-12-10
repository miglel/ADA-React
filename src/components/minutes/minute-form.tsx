import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { assertUpload, documentAccept, imageAccept, imageType, inspectTemplate, templateAccept } from './minutes-api';
import type { GenerationInput } from './minutes-api';
import type { Project } from './minutes-store';
import templates from './templates.json';

type Props = {
  projects: Project[];
  projectId?: string;
  busy: boolean;
  onCancel: () => void;
  onGenerate: (input: GenerationInput, projectId: string, templateName: string) => void;
};

export function MinuteForm({ projects, projectId, busy, onCancel, onGenerate }: Props) {
  const [project, setProject] = useState(projectId ?? '');
  const [title, setTitle] = useState('');
  const [meetingDate, setMeetingDate] = useState('');
  const [additional, setAdditional] = useState('');
  const [transcript, setTranscript] = useState<File>();
  const [templateId, setTemplateId] = useState(templates[0].id);
  const [customTemplate, setCustomTemplate] = useState<File>();
  const [attachments, setAttachments] = useState<File[]>([]);
  const [error, setError] = useState('');
  const [inspection, setInspection] = useState<{ text?: string; error?: string; loading?: boolean; truncated?: boolean }>();
  const [pdfPreview, setPdfPreview] = useState('');
  const preview = useRef<HTMLDialogElement>(null);
  const selectedTemplate = templates.find(template => template.id === templateId);

  useEffect(() => {
    if (!customTemplate?.name.toLowerCase().endsWith('.pdf')) return;
    const url = URL.createObjectURL(new Blob([customTemplate], { type: 'application/pdf' }));
    void Promise.resolve().then(() => setPdfPreview(url));
    return () => URL.revokeObjectURL(url);
  }, [customTemplate]);

  function chooseFile(file: File | undefined, accept: string, set: (file?: File) => void) {
    try {
      if (file) assertUpload(file, accept);
      set(file);
      setError('');
    } catch (cause) {
      setError((cause as Error).message);
      set();
    }
  }

  function addAttachments(files: File[]) {
    if (!files.length) return;
    try {
      const all = [...attachments, ...files];
      if (all.length > 5 || all.filter(imageType).length > 3) throw new Error('Puedes adjuntar hasta cinco archivos, incluidas hasta tres imágenes.');
      files.forEach(file => assertUpload(file, documentAccept + ',' + imageAccept, imageType(file) ? 8 : 10));
      setAttachments(all);
      setError('');
    } catch (cause) { setError((cause as Error).message); }
  }

  async function openTemplate() {
    if (!selectedTemplate && !customTemplate) return;
    setInspection(selectedTemplate ? undefined : { loading: true });
    preview.current?.showModal();
    if (!selectedTemplate && customTemplate) {
      try { setInspection(await inspectTemplate(customTemplate)); }
      catch (cause) { setInspection({ error: (cause as Error).message }); }
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !transcript || (!selectedTemplate && !customTemplate)) return;
    setError('');
    onGenerate({
      title, meetingDate, additional, transcript, attachments,
      project: projects.find(item => item.id === project)?.name ?? '',
      templateId, customTemplate: selectedTemplate ? undefined : customTemplate,
    }, project, selectedTemplate?.name ?? customTemplate?.name ?? 'Plantilla personalizada');
  }

  return <section className="minute-form-layout">
    <div className="minute-section-header">
      <div><h1>Nueva minuta</h1><p>Sube la transcripción y elige cómo organizar el documento.</p></div>
      <button type="button" className="minute-secondary" disabled={busy} onClick={onCancel}>Volver</button>
    </div>
    <form className="minute-form" onSubmit={submit}>
      <fieldset disabled={busy}>
        <legend>Material de la sesión</legend>
        <label className="minute-upload">
          Transcripción de la sesión <span>PDF, Word o TXT · hasta 10 MB</span>
          <input type="file" accept={documentAccept} required={!transcript}
            onChange={event => chooseFile(event.currentTarget.files?.[0], documentAccept, setTranscript)} />
        </label>
        <div className="minute-fields">
          <label>Título <input value={title} maxLength={160} placeholder="Opcional" onChange={event => setTitle(event.target.value)} /></label>
          <label>Fecha de la sesión <input type="date" value={meetingDate} onChange={event => setMeetingDate(event.target.value)} /></label>
          <label>Proyecto <select value={project} onChange={event => setProject(event.target.value)}>
            <option value="">Sin proyecto</option>
            {projects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>
        </div>
      </fieldset>
      <fieldset disabled={busy}>
        <legend>Plantilla</legend>
        <div className="minute-template-grid">
          {templates.map(template => <label key={template.id} className={templateId === template.id ? 'picked' : ''}>
            <input type="radio" name="template" value={template.id} checked={templateId === template.id}
              onChange={() => setTemplateId(template.id)} />
            <strong>{template.name}</strong><small>{template.description}</small>
          </label>)}
          <label className={templateId === 'custom' ? 'picked' : ''}>
            <input type="radio" name="template" value="custom" checked={templateId === 'custom'}
              onChange={() => setTemplateId('custom')} />
            <strong>Plantilla personalizada</strong><small>Sube un documento PDF o Word de hasta 10 MB.</small>
          </label>
        </div>
        {templateId === 'custom' && <label>Archivo de plantilla
          <input key={customTemplate?.name ?? ''} type="file" accept={templateAccept} required={!customTemplate}
            onChange={event => chooseFile(event.currentTarget.files?.[0], templateAccept, setCustomTemplate)} />
          {customTemplate && <small>{customTemplate.name}</small>}
        </label>}
        <button type="button" className="minute-secondary" disabled={!selectedTemplate && !customTemplate}
          onClick={() => void openTemplate()}>Vista previa de plantilla</button>
      </fieldset>
      <fieldset disabled={busy}>
        <legend>Contexto y archivos de apoyo</legend>
        <label>Información adicional
          <textarea rows={4} maxLength={15000} value={additional} placeholder="Objetivo, participantes o detalles que deban quedar registrados"
            onChange={event => setAdditional(event.target.value)} />
        </label>
        <label>Documentos e imágenes relevantes
          <input type="file" accept={documentAccept + ',' + imageAccept} multiple onChange={event => {
            addAttachments(Array.from(event.currentTarget.files ?? []));
            event.currentTarget.value = '';
          }} />
          <small>Hasta 5 archivos, incluidas hasta 3 imágenes de 8 MB. Límite combinado de 30 MB con la transcripción y la plantilla.</small>
        </label>
        {attachments.length > 0 && <ul className="minute-file-list">{attachments.map((file, index) => <li key={index}>
          <span>{file.name}</span><button type="button" className="minute-secondary" aria-label={`Quitar ${file.name}`}
            onClick={() => setAttachments(current => current.filter((_, i) => i !== index))}>Quitar</button>
        </li>)}</ul>}
      </fieldset>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="minute-form-actions">
        {busy && <span role="status">ADA está leyendo los materiales y preparando la minuta…</span>}
        <button type="submit" className="minute-primary" disabled={busy || !transcript || (!selectedTemplate && !customTemplate)}>Crear minuta</button>
      </div>
    </form>
    <dialog ref={preview} className="chat-dialog minute-template-preview" aria-labelledby="template-preview-title">
      <div className="minute-section-header"><h2 id="template-preview-title">{selectedTemplate?.name ?? customTemplate?.name}</h2>
        <button type="button" className="minute-secondary" onClick={() => preview.current?.close()}>Cerrar</button></div>
      {selectedTemplate ? <div className="minute-template-paper">
        <header><strong>Minuta de la sesión</strong><p>Fecha · Proyecto</p></header>
        {selectedTemplate.sections.map(section => <section key={section}><h3>{section}</h3>
          <p>Información de la sesión que ADA organizará en esta sección.</p></section>)}
      </div> : <>
        {inspection?.loading && <p role="status">Preparando vista previa…</p>}
        {inspection?.error && <p role="alert" className="error">{inspection.error}</p>}
        {!!inspection?.text && <>
          {customTemplate?.name.toLowerCase().endsWith('.pdf') && pdfPreview &&
            <p><a className="minute-secondary" href={pdfPreview} target="_blank" rel="noopener noreferrer">Abrir PDF original</a></p>}
          <h3>Estructura extraída</h3><pre className="minute-template-text">{inspection.text}</pre>
          {inspection.truncated && <p>La vista previa muestra el inicio del documento.</p>}
        </>}
      </>}
    </dialog>
  </section>;
}
