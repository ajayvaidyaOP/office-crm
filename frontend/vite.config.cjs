const { defineConfig } = require('vite');
const react = require('@vitejs/plugin-react');

// Vite configuration. In development the front-end dev server proxies /api to the
// Express backend. In production the Express server serves the built assets from dist/.
module.exports = defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
});
