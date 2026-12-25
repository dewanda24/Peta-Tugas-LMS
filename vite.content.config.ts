import { defineConfig } from 'vite';
import { resolve } from 'path';

// MV3 content scripts cannot use ES module imports directly, so build as standalone IIFE.
export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    target: 'es2022',
    lib: {
      entry: resolve(import.meta.dirname, 'src/content/lmsBridge.ts'),
      name: 'LmsStudyMapBridge',
      formats: ['iife'],
      fileName: () => 'content/lmsBridge.js',
    },
    rollupOptions: {
      output: {
        extend: true,
      },
    },
  },
});
