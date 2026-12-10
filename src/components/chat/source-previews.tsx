import type { SourcePreview } from './history';

export function sourceLocation({ section, page }: SourcePreview) {
  return [section, page && `Página ${page}`].filter(Boolean).join(' · ');
}

export function SourcePreviews({ sources }: { sources: SourcePreview[] }) {
  return <aside className="sources" aria-label="Fuentes de la respuesta">
    <h3>Fuentes</h3>
    <div className="screen-sources">{sources.map((source, index) => <details key={index} className="source-preview">
      <summary title="Abrir vista previa">
        <strong>{source.title}</strong>
        {sourceLocation(source) && <small>{sourceLocation(source)}</small>}
      </summary>
      <blockquote>{source.excerpt}</blockquote>
    </details>)}</div>
    <div className="print-sources">{sources.map((source, index) => <section key={index}>
      <strong>{source.title}</strong> <small>{sourceLocation(source)}</small>
      <blockquote>{source.excerpt}</blockquote>
    </section>)}</div>
  </aside>;
}
