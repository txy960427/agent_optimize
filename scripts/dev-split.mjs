import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const web = path.join(root, 'apps', 'web');
const apiPort = process.env.PORT || '4174';
const webPort = process.env.WEB_PORT || '4173';
const host = process.env.HOST || '127.0.0.1';
const apiOrigin = `http://127.0.0.1:${apiPort}`;

const children = [];
function start(command, args, cwd, env) {
  const child = spawn(command, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: 'inherit',
    shell: true,
  });
  children.push(child);
  child.on('exit', (code) => {
    for (const other of children) {
      if (other !== child && other.exitCode == null) other.kill();
    }
    process.exit(code ?? 0);
  });
}

start(process.execPath, ['services/api/main.mjs'], root, { PORT: apiPort, HOST: host });
start('npx', ['vite', '--host', host, '--port', webPort, '--strictPort'], web, {
  VITE_USE_API_PLUGIN: '0',
  VITE_API_PROXY: apiOrigin,
});

process.on('SIGINT', () => {
  for (const child of children) child.kill();
});
process.on('SIGTERM', () => {
  for (const child of children) child.kill();
});
