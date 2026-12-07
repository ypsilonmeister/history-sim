import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: {
    alias: { '@pilot-data': fileURLToPath(new URL('../data/pilot', import.meta.url)) },
  },
  // data/pilot はリポジトリルート配下の正本なので、開発サーバーから親ディレクトリを許可する
  server: { fs: { allow: ['..'] } },
});
