// Run with ADA Local active. The test uses a separate web server and a disposable database.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';

const dir = await mkdtemp(join(tmpdir(), 'ada-parallel-'));
const server = spawn(process.execPath, ['server/chat.mjs'], {
  env: { ...process.env, ADA_DATA: dir, ADA_LAN: 'off', CHAT_PROVIDER: 'local', PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
try {
  const [line] = await once(server.stdout, 'data', { signal: AbortSignal.timeout(10000) });
  const base = String(line).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.ok(base);
  async function post(path, body, token) {
    const response = await fetch(base + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(body), signal: AbortSignal.timeout(120000),
    });
    assert.equal(response.status, 200);
    return response;
  }
  const tokens = await Promise.all(Array.from({ length: 5 }, async (_, i) => {
    const res = await post('/api/register', { email: 'test' + i + '@example.org', password: crypto.randomUUID() });
    return (await res.json()).token;
  }));
  for (const count of [1, 5]) {
    let peak = 0;
    let completed = 0;
    const start = performance.now();
    const jobs = tokens.slice(0, count).map(async (token, i) => {
      const text = 'Enumera del 1 al 40, escribiendo cada número y su nombre en español. Empieza con la palabra prueba' + i;
      const response = await post('/api/chat', { messages: [{ role: 'user', text }] }, token);
      const events = (await response.text()).trim().split('\n').map(line => JSON.parse(line));
      assert.ok(events.at(-1).done, JSON.stringify(events.at(-1)));
      const seconds = (performance.now() - start) / 1000;
      const output = events.find(e => e.usage).usage.output;
      return { user: i, seconds: seconds.toFixed(2), output, tokensPerSec: (output / seconds).toFixed(1) };
    });
    const all = Promise.allSettled(jobs.map(job => job.finally(() => completed++)));
    while (completed < count) {
      const slots = await (await fetch('http://127.0.0.1:8000/slots?model=qwen3')).json();
      peak = Math.max(peak, slots.filter(s => s.is_processing).length);
      await delay(100);
    }
    await all;
    console.table(await Promise.all(jobs));
    console.log('Peticiones simultáneas observadas:', peak);
    assert.ok(peak >= count);
  }
} finally {
  if (server.exitCode === null && server.kill()) await once(server, 'exit');
  await rm(dir, { recursive: true, force: true });
}
