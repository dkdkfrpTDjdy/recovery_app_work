import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // DISABLE_HMR=true이면 HMR을 비활성화합니다.
      hmr: process.env.DISABLE_HMR !== 'true',
      // DISABLE_HMR=true이면 파일 감시도 비활성화합니다.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
