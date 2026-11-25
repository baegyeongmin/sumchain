import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { localApi } from './tools/vite-local-api';

export default defineConfig({
  root: 'src/client',
  plugins: [react(), localApi()],
  server: { port: 5173, strictPort: true, host: '127.0.0.1' },
});
