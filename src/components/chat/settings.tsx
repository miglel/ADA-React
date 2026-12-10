import personality from './personality.json';
import type { Conversation, Message } from './history';

export type Language = keyof typeof personality.languages;
export type Appearance = {
  theme: 'light' | 'dark';
  tableHeader: string;
  tableBorder: string;
  codeNotice: string;
  diagramNotice: string;
  copyCode: string;
  copyTable: string;
  copied: string;
  copyError: string;
};
export type Preferences = { prompt: string; language: Language; appearance: Appearance };

const defaults: Appearance = {
  theme: 'light',
  tableHeader: '#9a185d',
  tableBorder: '#b86191',
  codeNotice: 'Código generado por IA. Revísalo antes de usarlo.',
  diagramNotice: 'No se pudo dibujar el diagrama. Puedes copiar el código Mermaid.',
  copyCode: 'Copiar código',
  copyTable: 'Copiar tabla',
  copied: 'Copiado',
  copyError: 'No se pudo copiar',
};
export const defaultPreferences: Preferences = { prompt: personality.defaultPrompt, language: 'auto', appearance: defaults };
export const preferencesKey = 'ada-chat-preferences';
export const formatTokens = new Intl.NumberFormat('es-MX');

export function tableTextColor(background: string) {
  const lightness = [1, 3, 5].map(index => parseInt(background.slice(index, index + 2), 16) / 255)
    .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lightness[0] + 0.7152 * lightness[1] + 0.0722 * lightness[2] > 0.179 ? '#000' : '#fff';
}

export function getUsage(messages: Message[], includeImported = true) {
  return messages.reduce((sum, { usage }) => usage && (includeImported || !usage.imported) ? {
    input: sum.input + usage.input,
    output: sum.output + usage.output,
    calls: sum.calls + 1,
  } : sum, { input: 0, output: 0, calls: 0 });
}

export function UsagePanel({ history }: { history: Conversation[] }) {
  const rows = history.map(chat => ({ ...chat, ...getUsage(chat.messages, false) })).filter(row => row.calls);
  const total = getUsage(history.flatMap(chat => chat.messages), false);
  return <section className="settings-page">
    <h1>Consumo general</h1>
    <p>Tokens de solicitudes realizadas desde este navegador. El consumo de un respaldo importado se muestra en su conversación.</p>
    <dl className="usage-summary">
      <div><dt>Entrada</dt><dd>{formatTokens.format(total.input)}</dd></div>
      <div><dt>Salida</dt><dd>{formatTokens.format(total.output)}</dd></div>
      <div><dt>Total</dt><dd>{formatTokens.format(total.input + total.output)}</dd></div>
      <div><dt>Solicitudes con registro</dt><dd>{formatTokens.format(total.calls)}</dd></div>
    </dl>
    {rows.length > 0 && <div className="usage-table"><table>
      <thead><tr><th>Conversación</th><th>Entrada</th><th>Salida</th><th>Total</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.id}><th scope="row">{row.title}</th>
        <td>{formatTokens.format(row.input)}</td><td>{formatTokens.format(row.output)}</td>
        <td>{formatTokens.format(row.input + row.output)}</td></tr>)}</tbody>
    </table></div>}
  </section>;
}

type SettingsProps = {
  settings: Preferences;
  change: (settings: Preferences) => void;
};

export function PersonalityPanel({ settings, change }: SettingsProps) {
  return <section className="settings-page">
    <h1>Personalidad</h1>
    <h2>Identidad de ADA</h2>
    <p>{personality.identity.split(' Si te preguntan')[0]}</p>
    <label htmlFor="personality-prompt">Instrucciones de personalidad</label>
    <textarea id="personality-prompt" rows={8} maxLength={6000} value={settings.prompt}
      onChange={event => change({ ...settings, prompt: event.target.value })} />
    <p>Los cambios se guardan en este navegador y se aplican a las siguientes respuestas.</p>
    <button type="button" onClick={() => change({ ...settings, prompt: personality.defaultPrompt })}>Restablecer personalidad</button>
  </section>;
}

const labels = {
  codeNotice: 'Aviso de código generado',
  diagramNotice: 'Aviso de diagrama inválido',
  copyCode: 'Botón de copia de código',
  copyTable: 'Botón de copia de tabla',
  copied: 'Confirmación de copia',
  copyError: 'Aviso de error de copia',
} as const;

export function AppearancePanel({ settings, change }: SettingsProps) {
  function update<K extends keyof Appearance>(key: K, value: Appearance[K]) {
    change({ ...settings, appearance: { ...settings.appearance, [key]: value } });
  }
  const { appearance } = settings;
  return <section className="settings-page">
    <h1>Apariencia</h1>
    <label>Tema
      <select value={appearance.theme} onChange={event => update('theme', event.target.value === 'dark' ? 'dark' : 'light')}>
        <option value="light">Claro</option><option value="dark">Oscuro</option>
      </select>
    </label>
    <h2>Estilos de las respuestas</h2>
    <div className="color-options">
      <label>Encabezado de tabla <input type="color" value={appearance.tableHeader} onChange={event => update('tableHeader', event.target.value)} /></label>
      <label>Bordes de tabla <input type="color" value={appearance.tableBorder} onChange={event => update('tableBorder', event.target.value)} /></label>
    </div>
    <div className="banner-fields">{(Object.keys(labels) as (keyof typeof labels)[]).map(key => <label key={key}>{labels[key]}
      <input maxLength={240} value={appearance[key]} onChange={event => update(key, event.target.value)}
        placeholder={defaults[key]} />
    </label>)}</div>
    <button type="button" onClick={() => change({ ...settings, appearance: defaults })}>Restablecer apariencia</button>
  </section>;
}
