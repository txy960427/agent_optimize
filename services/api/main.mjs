import { loadConfig } from './config.mjs';
import { startHttpServer } from './http.mjs';

function readPort(raw) {
  if (raw == null || raw === '') return 4174;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > 65535) {
    throw new Error('PORT 必须是 0 到 65535 的整数。');
  }
  return value;
}

let config;
try {
  config = loadConfig();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

let port;
let host;
try {
  port = readPort(process.env.PORT);
  host = (process.env.HOST ?? '127.0.0.1').trim() || '127.0.0.1';
  const started = await startHttpServer({ port, host, pluginOptions: { config } });
  console.log(`API listening on http://${started.host}:${started.port}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
