import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

test('isolated histories, legacy imports and revocation', async t => {
  const dir = mkdtempSync(tmpdir() + '/ada-test-');
  process.env.ADA_DATA = dir;
  t.after(() => rmSync(dir, { recursive: true }));
  const { account } = await import('./accounts.mjs');
  async function call(route, token, data, expected = 200) {
    const req = Readable.from(data ? [Buffer.from(JSON.stringify(data))] : []);
    req.method = data ? 'POST' : 'GET';
    req.socket = { remoteAddress: '127.0.0.1' };
    req.headers = { authorization: 'Bearer ' + token };
    let result;
    await account(req, {
      writeHead(status) { assert.equal(status, expected); },
      end(body) { result = JSON.parse(body); }
    }, '/api/' + route);
    return result;
  }
  await call('history', null, null, 401);
  const { token: a } = await call('login', null, { email: 'admin', password: '123456' });
  const credentials = { email: 'TEST@example.com', password: 'longpassword' };
  const { token: b } = await call('register', null, credentials);
  await call('register', null, credentials, 409);
  const change = { action: 'import', kind: 'conversations', item: { id: '1', title: 'old' } };
  await call('history', a, change);
  await call('history', b, change, 400);
  assert.deepEqual((await call('history', b)).conversations, []);
  await call('history', b, { ...change, action: 'save' });
  await call('history', a, { action: 'move', ids: ['1'], spaceId: 'a' });
  await call('history', a, change);
  await call('history', b, { action: 'delete', ids: ['1'] });
  assert.equal((await call('history', a)).conversations[0].spaceId, 'a');
  await call('logout', b, {});
  await call('history', b, null, 401);
});
