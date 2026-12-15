import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(({command, mode}) => {
  const isBuild = command === 'build' || mode === 'production';
  const rawBase = process.env.VITE_BASE_PATH || '/';
  const basePath = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
  const prodAppBase = process.env.VITE_APP_BASE || (isBuild ? 'https://enroll.codilearn.com' : '');
  const prodApiBase = process.env.VITE_API_BASE || (isBuild ? 'https://enroll.codilearn.com/backend/api' : '');

  return {
    base: basePath,
    build: {
      outDir: 'dist-hostinger',
      emptyOutDir: true,
    },
    define: isBuild
      ? {
          'import.meta.env.VITE_APP_BASE': JSON.stringify(prodAppBase),
          'import.meta.env.VITE_API_BASE': JSON.stringify(prodApiBase),
          'import.meta.env.VITE_BASE_PATH': JSON.stringify(basePath),
        }
      : undefined,
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const rootDir = import.meta.dirname ?? process.cwd();
          const outDir = path.resolve(rootDir, 'dist-hostinger');
          const srcAssets = path.resolve(rootDir, 'src/assets');
          const outAssets = path.resolve(outDir, 'src/assets');
          if (fs.existsSync(outDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, outAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname ?? process.cwd(), '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
