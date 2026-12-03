#!/usr/bin/env node
'use strict';

// Fixed entry points, no shell or configurable executable, and inherited logs.
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');

function positiveInteger(name, fallback, max = 2147483647) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw new Error(`Invalid ${name}`);
  }
  return value;
}

function main() {
  const port = positiveInteger('PORT', 3001, 65535);
  const startupMs = positiveInteger('RUNTIME_STARTUP_TIMEOUT_MS', 120000);
  const shutdownMs = positiveInteger('RUNTIME_SHUTDOWN_TIMEOUT_MS', 20000);
  const children = new Set();
  let stopping = false;
  let exitCode = 0;
  let request;
  let retryTimer;
  let shutdownTimer;
  let killTimer;
  let startupTimer;

  function finish() {
    if (!stopping || children.size) return;
    clearTimeout(shutdownTimer);
    clearTimeout(killTimer);
    process.exit(exitCode);
  }

  function stop(signal, failed = false) {
    if (failed) exitCode = 1;
    if (stopping) return;
    stopping = true;
    clearTimeout(startupTimer);
    clearTimeout(retryTimer);
    request?.destroy();
    for (const child of children) child.kill(signal);
    // Fit inside Compose's 30s grace period; stubborn children are failures.
    shutdownTimer = setTimeout(() => {
      exitCode = 1;
      for (const child of children) child.kill('SIGKILL');
      killTimer = setTimeout(() => process.exit(1), 1000);
      finish();
    }, shutdownMs);
    finish();
  }

  function launch(name, file) {
    const child = spawn(process.execPath, [path.join(__dirname, '..', 'dist', file)], {
      stdio: 'inherit',
      env: process.env,
    });
    children.add(child);
    child.once('error', () => {
      console.error(`Runtime ${name} could not start.`);
      children.delete(child);
      stop('SIGTERM', true);
      finish();
    });
    child.once('exit', (code, signal) => {
      children.delete(child);
      if (!stopping) {
        console.error(`Runtime ${name} exited unexpectedly.`);
        stop('SIGTERM', true); // Even an unexpected exit(0) is a failure.
      } else if (code !== 0 && signal !== 'SIGTERM' && signal !== 'SIGINT') {
        exitCode = 1;
      }
      finish();
    });
    return child;
  }

  function pollHealth() {
    if (stopping) return;
    // Liveness only: readiness depends on the worker we have not started yet.
    request = http.get({ hostname: '127.0.0.1', port, path: '/api/health' }, (res) => {
      res.resume();
      if (stopping) return;
      if (res.statusCode === 200) {
        clearTimeout(startupTimer);
        launch('worker', 'worker.js');
      } else {
        retryTimer = setTimeout(pollHealth, 250);
      }
    });
    request.setTimeout(1000, () => request.destroy());
    request.once('error', () => {
      if (!stopping) retryTimer = setTimeout(pollHealth, 250);
    });
  }

  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
  launch('API', 'index.js');
  startupTimer = setTimeout(() => {
    console.error('Runtime API health startup deadline exceeded.');
    stop('SIGTERM', true);
  }, startupMs);
  pollHealth();
}

try {
  main();
} catch {
  console.error('Runtime configuration invalid.');
  process.exitCode = 1;
}
