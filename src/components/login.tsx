import { useEffect, useState, type ReactNode } from 'react';
import { api, authenticated } from './session';
import './login.css';

export function Login({ children }: { children: ReactNode }) {
  const [state, setState] = useState<'checking'|'login'|'ready'>('checking');
  const [register, setRegister] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!sessionStorage.getItem('ada-token')) return setState('login');
    void authenticated(api + '/api/session').then(async response => {
      if (!response.ok) throw new Error();
      sessionStorage.setItem('ada-user', (await response.json()).email);
      setState('ready');
    }).catch(() => setState('login'));
  }, []);
  if (state === 'ready') return <>{children}</>;
  if (state === 'checking') return <main className="ada-login">Abriendo ADA…</main>;
  return <main className="ada-login">
    <form onSubmit={async event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      setBusy(true);
      setError('');
      try {
        const response = await fetch(api + (register ? '/api/register' : '/api/login'), {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(Object.fromEntries(data)),
        });
        if (!response.ok) {
          setError(response.status === 429 ? 'Espera un minuto y vuelve a intentarlo.' :
            response.status === 409 ? 'Este correo ya está registrado.' :
            register ? 'Revisa el correo y la contraseña.' : 'Usuario o contraseña incorrectos.');
          return;
        }
        const { email, token } = await response.json();
        sessionStorage.setItem('ada-user', email);
        sessionStorage.setItem('ada-token', token);
        setState('ready');
      } catch {
        setError('No se pudo conectar con ADA.');
      } finally { setBusy(false); }
    }}>
      <strong>ADA</strong>
      <h1>{register ? 'Crea tu cuenta' : 'Inicia sesión'}</h1>
      <label>{register ? 'Correo electrónico' : 'Correo o usuario'}
        <input name="email" type={register ? 'email' : 'text'} autoComplete="username" autoCapitalize="none" required />
      </label>
      <label>Contraseña
        <input name="password" type="password" key={String(register)} required minLength={register ? 8 : 1}
          placeholder={register ? 'Mínimo 8 caracteres' : ''} autoComplete={register ? 'new-password' : 'current-password'} />
      </label>
      {error && <span role="alert">{error}</span>}
      <button disabled={busy}>{busy ? 'Un momento…' : register ? 'Registrarme' : 'Entrar'}</button>
      <button type="button" disabled={busy} onClick={() => { setRegister(!register); setError(''); }}>
        {register ? 'Ya tengo cuenta' : 'Crear una cuenta'}
      </button>
    </form>
  </main>;
}
