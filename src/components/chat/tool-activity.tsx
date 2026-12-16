import { useEffect, useState } from 'react';

export function ToolActivity({ steps, running }: { steps: string[]; running: boolean }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!running) return;
    const started = Date.now();
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  const time = elapsed < 60 ? `${elapsed} s` : `${Math.floor(elapsed / 60)} min ${elapsed % 60} s`;
  return <details className="chat-tool-steps" data-running={running || undefined} open={running || undefined}>
    <summary>
      {running && <span className="tool-spinner" aria-hidden="true" />}
      <span role={running ? 'status' : undefined}>{running ? steps.at(-1) : 'Actividad de ADA'}</span>
      {running && <span className="tool-elapsed" aria-hidden="true">{time}</span>}
    </summary>
    {running && <div className="tool-progress" aria-hidden="true" />}
    <ol>{steps.map((step, index) => <li key={index}
      aria-current={running && index === steps.length - 1 ? 'step' : undefined}>{step}</li>)}</ol>
  </details>;
}
