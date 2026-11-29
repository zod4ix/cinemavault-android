import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';

const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8'));

export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version || '3.7.7'),
    __APP_RELEASE_NOTES__: JSON.stringify(pkg.releaseNotes || ''),
  },
  plugins: [
    react(),
    {
      name: 'inject-app-version-html',
      transformIndexHtml(html) {
        return html.replace(/v\d+\.\d+\.\d+/g, `v${pkg.version}`);
      },
    },
  ],
  server: {
    port: 3000,
    host: true,
  },
});
