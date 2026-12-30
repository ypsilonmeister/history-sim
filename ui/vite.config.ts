import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { stripDataNotes } from './scripts/strip-data-notes.ts';
import { packBasemap } from './scripts/pack-basemap.ts';
import { packWorld } from './scripts/pack-world.ts';

export default defineConfig({
  base: './',
  plugins: [react(), stripDataNotes(), packBasemap(), packWorld()],
  resolve: {
    alias: {
      '@data': fileURLToPath(new URL('../data', import.meta.url)),
    },
  },
  // data/ はリポジトリルート配下の正本なので、開発サーバーから親ディレクトリを許可する
  server: { fs: { allow: ['..'] } },
});
