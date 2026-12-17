export const api = process.env.EXPO_PUBLIC_ADA_API_URL ??
  (__DEV__ && typeof location !== 'undefined' ? location.protocol + '//' + location.hostname + ':8787' : '');

export function identity(): string {
  return sessionStorage.getItem('ada-user') || '';
}

export function scoped(key: string) {
  return identity() === 'admin' ? key : key + ':' + identity();
}

export async function authenticated(url: string, options: RequestInit = {}) {
  const headers = new Headers(options.headers);
  headers.set('Authorization', 'Bearer ' + sessionStorage.getItem('ada-token'));
  const response = await fetch(url, { ...options, headers });
  if (response.status === 401) {
    sessionStorage.removeItem('ada-token');
    location.reload();
    throw new Error('Sesión vencida');
  }
  return response;
}

export async function logout() {
  try {
    await authenticated(api + '/api/logout', { method: 'POST' });
  } finally {
    sessionStorage.removeItem('ada-token');
    sessionStorage.removeItem('ada-user');
    location.replace('/');
  }
}

// HTTP on a private network may lack crypto.randomUUID.
export function uuid() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return Array.from(bytes, (b, i) => ([4,6,8,10].includes(i) ? '-' : '') + b.toString(16).padStart(2,'0')).join('');
}
