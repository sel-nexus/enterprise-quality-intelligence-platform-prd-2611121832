#!/usr/bin/env node
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

const backend = path.resolve(__dirname, '..');
const fixture = String.raw`
const fs = require('node:fs');
const http = require('node:http');
const role = __filename.endsWith('index.js') ? 'api' : 'worker';
function log(event) { fs.appendFileSync('events', JSON.stringify({role,event,pid:process.pid}) + '\n'); }
log('start');
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => {
  log(signal);
  if (!fs.existsSync('stubborn')) process.exit(0);
});
if (role === 'api') http.createServer((req, res) => {
  log(req.url);
  res.statusCode = req.url === '/api/health' && fs.existsSync('healthy') ? 200 : 503;
  if (res.statusCode === 200) log('healthy');
  res.end();
}).listen(Number(process.env.PORT), '127.0.0.1');
setInterval(() => {
  if (fs.existsSync(role + '-exit')) process.exit(Number(fs.readFileSync(role + '-exit', 'utf8')));
}, 20);
`;

async function waitFor(predicate, description) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await delay(20);
  }
  assert.fail(`Timed out: ${description}`);
}

async function start(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eqip-runtime-'));
  fs.mkdirSync(path.join(dir, 'scripts'));
  fs.mkdirSync(path.join(dir, 'dist'));
  fs.copyFileSync(path.join(backend, 'scripts/runtime.cjs'), path.join(dir, 'scripts/runtime.cjs'));
  for (const file of ['index.js', 'worker.js']) fs.writeFileSync(path.join(dir, 'dist', file), fixture);
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  if (options.healthy !== false) fs.writeFileSync(path.join(dir, 'healthy'), '');
  if (options.stubborn) fs.writeFileSync(path.join(dir, 'stubborn'), '');
  const child = spawn(process.execPath, ['scripts/runtime.cjs'], {
    cwd: dir,
    env: { ...process.env, PORT: String(port), RUNTIME_STARTUP_TIMEOUT_MS: '3000',
      RUNTIME_SHUTDOWN_TIMEOUT_MS: '300', ...options.env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', data => { output += data; });
  child.stderr.on('data', data => { output += data; });
  const exited = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => resolve({code, signal}));
  });
  function events() {
    const file = path.join(dir, 'events');
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
  }
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await exited;
    for (const {pid} of events()) {
      try { process.kill(pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
    }
    fs.rmSync(dir, {recursive: true, force: true});
  });
  return {child, events, write: (name, value = '') => fs.writeFileSync(path.join(dir, name), value),
    result: async () => {
      await waitFor(() => child.exitCode !== null || child.signalCode !== null, `supervisor exit: ${output}`);
      return exited;
    },
    running: () => waitFor(() => events().some(e => e.role === 'worker' && e.event === 'start'), 'worker startup')};
}

function assertStopped(events) {
  for (const pid of new Set(events.map(e => e.pid))) {
    assert.throws(() => process.kill(pid, 0), {code: 'ESRCH'}, `child ${pid} must be reaped`);
  }
}

test('Docker and Compose package API and worker in backend only', () => {
  const dockerfile = fs.readFileSync(path.join(backend, 'Dockerfile'), 'utf8');
  assert.match(dockerfile, /^COPY scripts\/runtime\.cjs \.\/scripts\/runtime\.cjs$/m);
  assert.match(dockerfile, /^CMD \["node", "scripts\/runtime\.cjs"\]$/m);
  assert.match(dockerfile, /^USER node$/m);
  assert.doesNotMatch(dockerfile, /^ENTRYPOINT/m); // Explicit node dist/worker.js overrides CMD.
  const compose = fs.readFileSync(path.join(backend, '..', 'docker-compose.yml'), 'utf8');
  assert.doesNotMatch(compose, /^  worker:|^      worker:/m);
  assert.deepEqual([...compose.matchAll(/^  ([a-z]+):$/gm)].map(m => m[1]), ['frontend', 'backend', 'db']);
  assert.match(compose, /http:\/\/127\.0\.0\.1:3001\/api\/ready/);
  assert.doesNotMatch(compose, /\/api\/health/);
  assert.equal((compose.match(/- private-exports:\/app\/private-exports/g) || []).length, 1);
});

test('worker waits for successful API health, not readiness', {timeout: 10000}, async t => {
  const run = await start(t, {healthy: false});
  await waitFor(() => run.events().some(e => e.event === '/api/health'), 'health probe');
  await delay(300);
  assert.equal(run.events().some(e => e.role === 'worker'), false);
  run.write('healthy');
  await run.running();
  const events = run.events();
  assert(events.findIndex(e => e.event === 'healthy') < events.findIndex(e => e.role === 'worker'));
  assert.equal(events.some(e => e.event === '/api/ready'), false);
  run.child.kill('SIGTERM');
  assert.deepEqual(await run.result(), {code: 0, signal: null});
  assertStopped(run.events());
});

for (const [role, code] of [['worker', '7'], ['api', '0']]) {
  test(`unexpected ${role} exit(${code}) fails and stops sibling`, {timeout: 10000}, async t => {
    const run = await start(t);
    await run.running();
    run.write(role + '-exit', code);
    assert.deepEqual(await run.result(), {code: 1, signal: null});
    assert(run.events().some(e => e.role !== role && e.event === 'SIGTERM'));
    assertStopped(run.events());
  });
}

for (const signal of ['SIGTERM', 'SIGINT']) {
  test(`${signal} is forwarded to both children with clean shutdown`, {timeout: 10000}, async t => {
    const run = await start(t);
    await run.running();
    run.child.kill(signal);
    assert.deepEqual(await run.result(), {code: 0, signal: null});
    for (const role of ['api', 'worker']) assert(run.events().some(e => e.role === role && e.event === signal));
    assertStopped(run.events());
  });
}

test('shutdown during API health wait never starts worker', {timeout: 10000}, async t => {
  const run = await start(t, {healthy: false});
  await waitFor(() => run.events().some(e => e.event === '/api/health'), 'health probe');
  run.child.kill('SIGTERM');
  assert.deepEqual(await run.result(), {code: 0, signal: null});
  assert.equal(run.events().some(e => e.role === 'worker'), false);
  assertStopped(run.events());
});

test('health startup timeout fails without starting worker', {timeout: 10000}, async t => {
  const run = await start(t, {healthy: false, env: {RUNTIME_STARTUP_TIMEOUT_MS: '500'}});
  assert.deepEqual(await run.result(), {code: 1, signal: null});
  assert.equal(run.events().some(e => e.role === 'worker'), false);
  assertStopped(run.events());
});

test('stubborn children are killed within bounded shutdown and fail', {timeout: 10000}, async t => {
  const run = await start(t, {stubborn: true});
  await run.running();
  const started = Date.now();
  run.child.kill('SIGTERM');
  assert.deepEqual(await run.result(), {code: 1, signal: null});
  assert(Date.now() - started < 3000);
  assertStopped(run.events());
});

test('invalid timeout configuration fails before launching children', {timeout: 10000}, async t => {
  const run = await start(t, {env: {RUNTIME_SHUTDOWN_TIMEOUT_MS: '0'}});
  assert.deepEqual(await run.result(), {code: 1, signal: null});
  assert.deepEqual(run.events(), []);
});
