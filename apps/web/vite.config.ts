import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { localDataPlugin } from '../../services/api/plugin.mjs';

// 默认仍把 API 嵌进 Vite，方便单命令本机调试。
// VITE_USE_API_PLUGIN=0 时只做页面，/api 反代到独立进程（VITE_API_PROXY，默认 4174）。
export default defineConfig(({ command }) => {
  const embedded = command === 'serve' && process.env.VITE_USE_API_PLUGIN !== '0';
  const apiTarget = process.env.VITE_API_PROXY || 'http://127.0.0.1:4174';
  const proxy = { '/api': { target: apiTarget, changeOrigin: true } };
  return {
    plugins: [react(), embedded ? localDataPlugin() : null].filter(Boolean),
    base: './',
    server: {
      host: '127.0.0.1',
      proxy: embedded ? undefined : proxy,
      fs: {
        deny: ['**/.env', '**/.env.*', '**/*.{crt,pem}', '**/data/**'],
      },
    },
    preview: { host: '127.0.0.1', proxy },
  };
});
