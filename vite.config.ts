import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 3000,
    open: false,
    host: true,
    watch: {
      usePolling: false,
      ignored: ['**/node_modules/**', '**/.git/**', '**/public/**'],
    },
  },
  build: {
    target: 'es2022',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: 'index.html',
        v1: 'v1.html',
        promo: 'promo.html',
      },
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three')) return 'vendor-three';
          if (id.includes('node_modules/pixi.js')) return 'vendor-pixi';
          if (id.includes('untitled-pixi-live2d-engine')) return 'vendor-live2d';
        },
      },
    },
  },
});
