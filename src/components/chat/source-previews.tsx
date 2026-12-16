import { useRef, useState } from 'react';
import type { SourcePreview } from './history';

export function sourceLocation({ section, page }: SourcePreview) {
  return [section, page && `Página ${page}`].filter(Boolean).join(' · ');
}

export function SourcePreviews({ sources }: { sources: SourcePreview[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [selected, setSelected] = useState<SourcePreview>();
  return <aside className="sources" aria-label="Fuentes de la respuesta">
    <div className="screen-sources">
      {sources.map((source, index) => <button key={index} type="button" className="source-tag"
        aria-haspopup="dialog" title={sourceLocation(source)}
        onClick={event => {
          trigger.current = event.currentTarget;
          setSelected(source);
          dialog.current?.showModal();
        }}>
        {source.title}{source.page ? ` · pág. ${source.page}` : ''}
      </button>)}
      <dialog ref={dialog} className="source-dialog" aria-label="Vista previa de la fuente"
        onClose={() => trigger.current?.focus()} onClick={event => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}>
        <section>
          <button type="button" className="source-close" aria-label="Cerrar vista previa" autoFocus
            onClick={() => dialog.current?.close()}>×</button>
          <h3>{selected?.title}</h3>
          {selected && <p>{sourceLocation(selected)}</p>}
          <blockquote>{selected?.excerpt}</blockquote>
        </section>
      </dialog>
    </div>
    <div className="print-sources">{sources.map((source, index) => <section key={index}>
      <strong>{source.title}</strong> <small>{sourceLocation(source)}</small>
      <blockquote>{source.excerpt}</blockquote>
    </section>)}</div>
  </aside>;
}
