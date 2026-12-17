import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { mkdirSync } from 'node:fs';

const dir = process.env.ADA_DATA || '.ada-data';
mkdirSync(dir, { recursive: true, mode: 0o700 });
const db = new DatabaseSync(dir + '/accounts.sqlite');
db.exec(`
 CREATE TABLE IF NOT EXISTS users(email TEXT PRIMARY KEY, salt TEXT, hash BLOB);
 CREATE TABLE IF NOT EXISTS history(owner TEXT, kind TEXT, id TEXT, data TEXT, PRIMARY KEY(owner,kind,id));
`);
const random = () => randomBytes(32).toString('hex');
const derive = (password, salt) => promisify(scrypt)(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 67108864 });
const insert = db.prepare('INSERT OR IGNORE INTO users VALUES(?,?,?)');
const lookup = db.prepare('SELECT * FROM users WHERE email=?');
if (!lookup.get('admin')) {
  const salt = random();
  insert.run('admin', salt, await derive('123456', salt));
}
const sessions = new Map();
const attempts = new Map();
setInterval(() => {
  attempts.clear();
  for (const [key, session] of sessions) if (session.until <= Date.now()) sessions.delete(key);
}, 60000).unref();

async function body(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('size');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}

// Return the authenticated identity only for routes handled by the chat server.
export async function account(req, res, path) {
  const send = (status, data = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
    return null;
  };
  try {
    const post = req.method === 'POST';
    if (post && ['/api/login','/api/register'].includes(path)) {
      const ip = req.socket.remoteAddress;
      attempts.set(ip, (attempts.get(ip) || 0) + 1);
      if (attempts.get(ip) > 15) return send(429);
      const { email: input, password } = await body(req, 4096);
      const email = String(input).trim().toLowerCase();
      if (typeof password !== 'string' || password.length > 256 || email.length > 254) return send(400);
      if (path === '/api/register') {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 8) return send(400);
        const salt = random();
        if (!insert.run(email, salt, await derive(password, salt)).changes) return send(409);
      } else {
        const user = lookup.get(email);
        const hash = await derive(password, user?.salt || random());
        if (!user || !timingSafeEqual(user.hash, hash)) return send(401);
      }
      const token = random();
      sessions.set(token, { email, until: Date.now() + 86400000 });
      return send(200, { email, token });
    }
    const token = req.headers.authorization?.match(/^Bearer (\w+)$/)?.[1];
    const session = sessions.get(token);
    if (!session || session.until <= Date.now()) return send(401);
    const { email } = session;
    if (path === '/api/session') return send(200, { email });
    if (path === '/api/logout' && post) {
      sessions.delete(token);
      return send(200);
    }
    if (path !== '/api/history') return email;
    if (req.method === 'GET') {
      const result = { conversations: [], spaces: [] };
      for (const row of db.prepare('SELECT kind,data FROM history WHERE owner=?').iterate(email))
        result[row.kind].push(JSON.parse(row.data));
      return send(200, result);
    }
    if (!post) return send(405);
    const { action, kind, item, ids, spaceId } = await body(req, 64 * 1024 * 1024);
    if (['save','import'].includes(action) && ['spaces','conversations'].includes(kind) &&
        typeof item?.id === 'string' && (action === 'save' || email === 'admin')) {
      const sql = action === 'save' ? 'INSERT OR REPLACE' : 'INSERT OR IGNORE';
      db.prepare(sql + ' INTO history VALUES(?,?,?,?)').run(email, kind, item.id, JSON.stringify(item));
    } else if (Array.isArray(ids) && (action === 'delete' || (action === 'move' && typeof spaceId === 'string'))) {
      const filter = " WHERE owner=? AND kind='conversations' AND id IN (SELECT value FROM json_each(?))";
      if (action === 'delete') db.prepare('DELETE FROM history' + filter).run(email, JSON.stringify(ids));
      else db.prepare("UPDATE history SET data=json_set(data,'$.spaceId',?)" + filter).run(spaceId,email,JSON.stringify(ids));
    } else return send(400);
    return send(200);
  } catch (error) {
    return send(error.message === 'size' ? 413 : 400);
  }
}
