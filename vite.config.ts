import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(({command, mode}) => {
  const isBuild = command === 'build' || mode === 'production';
  const rawBase = process.env.VITE_BASE_PATH || (isBuild ? '/enroll/' : '/');
  const basePath = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
  const prodApiBase = process.env.VITE_API_BASE || (isBuild ? 'https://codilearn.com/enroll/backend/api' : '');

  return {
    base: basePath,
    define: isBuild
      ? {
          'import.meta.env.VITE_API_BASE': JSON.stringify(prodApiBase),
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
          const distDir = path.resolve(rootDir, 'dist');
          const srcAssets = path.resolve(rootDir, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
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
