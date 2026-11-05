// Export API limits: one render at a time, a bounded FIFO, per-client caps,
// trusted proxy headers and the stuck-job timeout. Each test owns a server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const freePort = () => new Promise((resolve, reject) => {
  const probe = net.createServer();
  probe.on('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const port = probe.address().port;
    probe.close(() => resolve(port));
  });
});

async function startServer(t, env = {}) {
  const port = await freePort();
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'blubbles-limits-'));
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      WORK_DIR: work,
      TRUST_PROXY: '0',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (chunk) => { log += chunk; });
  child.stderr.on('data', (chunk) => { log += chunk; });

  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      await new Promise((resolve) => {
        child.once('exit', resolve);
        child.kill();
      });
    }
    fs.rmSync(work, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return { base, work, log: () => log };
    } catch {}
    await delay(50);
  }
  throw new Error(`server did not start:\n${log}`);
}

const baseConfig = (overrides = {}) => ({
  shape: 'circle',
  face: 'neutral',
  color: 'blue',
  finish: 'clay',
  depth: 0.6,
  wear: [],
  unify: false,
  format: 'webp',
  size: 128,
  fps: 15,
  duration: 6.8,
  background: 'transparent',
  ...overrides,
});

async function submit(base, overrides = {}, headers = {}) {
  const res = await fetch(`${base}/api/export`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(baseConfig(overrides)),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, retryAfter: res.headers.get('retry-after'), body, id: body.id };
}

async function job(base, id) {
  const res = await fetch(`${base}/api/jobs/${id}`, { cache: 'no-store' });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

async function waitFor(base, id, states, timeout = 60000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const current = await job(base, id);
    if (states.includes(current.body.state)) return current.body;
    await delay(40);
  }
  throw new Error(`job ${id} never reached ${states.join('/')}`);
}

async function remove(base, id) {
  const res = await fetch(`${base}/api/jobs/${id}`, { method: 'DELETE' });
  assert.equal(res.status, 200);
}

test('one export runs at a time; the rest wait in FIFO order', async (t) => {
  const { base, work } = await startServer(t, {
    EXPORT_MAX_QUEUE: '5',
    EXPORT_MAX_PER_CLIENT: '10',
    EXPORT_MAX_PER_HOUR: '100',
  });

  const first = await submit(base);
  assert.equal(first.status, 202);
  await waitFor(base, first.id, ['rendering']);

  const second = await submit(base);
  const third = await submit(base);
  assert.equal(second.status, 202);
  assert.equal(third.status, 202);
  assert.ok(fs.existsSync(path.join(work, first.id)), 'job output lives under WORK_DIR');

  const queued = await job(base, second.id);
  assert.equal(queued.body.state, 'queued');
  assert.equal(queued.body.progress, 0);
  assert.equal(queued.body.message, 'Waiting for your turn');
  assert.equal((await job(base, third.id)).body.state, 'queued');

  const finished = await Promise.all([first, second, third].map(async (entry) => {
    await waitFor(base, entry.id, ['done']);
    return { id: entry.id, at: Date.now() };
  }));
  const order = finished.sort((a, b) => a.at - b.at).map((entry) => entry.id);
  assert.deepEqual(order, [first.id, second.id, third.id]);
});

test('a full queue rejects new work with 429 and Retry-After', async (t) => {
  const { base } = await startServer(t, {
    EXPORT_MAX_QUEUE: '1',
    EXPORT_MAX_PER_CLIENT: '10',
    EXPORT_MAX_PER_HOUR: '100',
  });

  const running = await submit(base, { size: 256, fps: 30, duration: 13.6 });
  await waitFor(base, running.id, ['rendering']);
  const waiting = await submit(base);
  assert.equal(waiting.status, 202);

  const rejected = await submit(base);
  assert.equal(rejected.status, 429);
  assert.match(rejected.body.error, /queue is full/i);
  assert.ok(Number(rejected.retryAfter) > 0, 'Retry-After is a positive number of seconds');

  // Deleting a waiting job takes it out of the queue and out of the map.
  await remove(base, waiting.id);
  assert.equal((await job(base, waiting.id)).status, 404);
  await remove(base, running.id);
});

test('a client may not start a second export while one is running', async (t) => {
  const { base } = await startServer(t, {
    EXPORT_MAX_QUEUE: '5',
    EXPORT_MAX_PER_CLIENT: '1',
    EXPORT_MAX_PER_HOUR: '100',
  });

  const first = await submit(base, { size: 256, fps: 30, duration: 13.6 });
  assert.equal(first.status, 202);
  const second = await submit(base);
  assert.equal(second.status, 429);
  assert.match(second.body.error, /already have an export/i);
  assert.ok(Number(second.retryAfter) > 0);

  await remove(base, first.id);
});

test('the hourly cap rejects further exports with a Retry-After', async (t) => {
  const { base } = await startServer(t, {
    EXPORT_MAX_QUEUE: '5',
    EXPORT_MAX_PER_CLIENT: '10',
    EXPORT_MAX_PER_HOUR: '2',
  });

  const first = await submit(base);
  assert.equal(first.status, 202);
  await remove(base, first.id);
  const second = await submit(base);
  assert.equal(second.status, 202);
  await remove(base, second.id);

  const third = await submit(base);
  assert.equal(third.status, 429);
  assert.match(third.body.error, /limit of exports/i);
  assert.ok(Number(third.retryAfter) > 3000, `Retry-After should point at the rolling hour, got ${third.retryAfter}`);
});

test('CF-Connecting-IP is ignored unless TRUST_PROXY=1', async (t) => {
  const { base } = await startServer(t, {
    TRUST_PROXY: '0',
    EXPORT_MAX_QUEUE: '5',
    EXPORT_MAX_PER_CLIENT: '1',
    EXPORT_MAX_PER_HOUR: '100',
  });

  const first = await submit(base, {}, { 'CF-Connecting-IP': '10.0.0.1' });
  assert.equal(first.status, 202);
  const second = await submit(base, {}, { 'CF-Connecting-IP': '10.0.0.2' });
  assert.equal(second.status, 429, 'two header values are still one socket client');

  await remove(base, first.id);
});

test('TRUST_PROXY=1 treats CF-Connecting-IP as the client, with a socket fallback', async (t) => {
  const { base } = await startServer(t, {
    TRUST_PROXY: '1',
    EXPORT_MAX_QUEUE: '5',
    EXPORT_MAX_PER_CLIENT: '1',
    EXPORT_MAX_PER_HOUR: '100',
  });

  const first = await submit(base, {}, { 'CF-Connecting-IP': '10.0.0.1' });
  assert.equal(first.status, 202);
  const second = await submit(base, {}, { 'CF-Connecting-IP': '10.0.0.2' });
  assert.equal(second.status, 202, 'a different forwarded client gets its own slot');
  const same = await submit(base, {}, { 'CF-Connecting-IP': '10.0.0.1' });
  assert.equal(same.status, 429);
  const socketClient = await submit(base);
  assert.equal(socketClient.status, 202, 'no header falls back to the socket address');

  await Promise.all([first, second, socketClient].map((entry) => remove(base, entry.id)));
});

test('a stuck export times out, reports it and frees the slot', async (t) => {
  const { base } = await startServer(t, {
    EXPORT_TIMEOUT_MS: '150',
    EXPORT_MAX_QUEUE: '5',
    EXPORT_MAX_PER_CLIENT: '1',
    EXPORT_MAX_PER_HOUR: '100',
  });

  const stuck = await submit(base, { size: 512, fps: 30, duration: 13.6 });
  assert.equal(stuck.status, 202);
  const failed = await waitFor(base, stuck.id, ['error'], 15000);
  assert.match(failed.message, /took too long/i);

  const next = await submit(base);
  assert.equal(next.status, 202, 'the failed job must not keep the slot');
  await remove(base, next.id);
});
