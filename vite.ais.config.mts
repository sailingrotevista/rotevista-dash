import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Ship one self-contained browser module. No dependency on the main app's chunk names.
export default defineConfig({
  publicDir: false,
  plugins: [react()],
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    outDir: 'public/assets/ais',
    lib: { entry: 'src/aisUi.tsx', formats: ['es'], fileName: () => 'v1.js' },
    minify: true
  }
});
