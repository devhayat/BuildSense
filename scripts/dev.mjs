import { spawn } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';

const children = [];
let shuttingDown = false;

function startProcess(name, cmd, args) {
  const child = spawn(cmd, args, {
    stdio: 'inherit',
    shell: false,
  });

  child.on('exit', (code) => {
    if (!shuttingDown && code !== 0 && code !== null) {
      console.log(`[${name}] exited with code ${code}`);
    }
  });

  child.on('error', (err) => {
    console.warn(`[${name}] failed to start (${err.message}).`);
  });

  children.push(child);
  return child;
}

function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    try {
      child.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

const viteEntry = path.resolve('node_modules', 'vite', 'bin', 'vite.js');
console.log('Starting BuildSense AI backend (FastAPI CAD + AI proxy on :8000) & Vite frontend (:3000)...');
startProcess('backend', 'python', ['-m', 'uvicorn', 'backend.main:app', '--host', '127.0.0.1', '--port', '8000']);
startProcess('frontend', process.execPath, [viteEntry]);
