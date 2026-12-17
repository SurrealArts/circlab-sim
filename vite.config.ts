import fs from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const version = fs.existsSync('VERSION')
  ? fs.readFileSync('VERSION', 'utf8').trim()
  : JSON.parse(fs.readFileSync('package.json', 'utf8')).version;

export default defineConfig({
  base: './',
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(version)
  },
  server: {
    host: true,
    port: 5173
  },
  preview: {
    host: true,
    port: 4173
  }
});
