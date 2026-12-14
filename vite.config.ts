import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { readFileSync } from 'node:fs';

// The page is published as an artifact: index.html + app.js + app.css + cards.json.
// It runs in a sandboxed frame, so the bundle is one classic script (no module
// loading, no cross-origin attributes) and the fonts are inlined into the CSS.
function artifactShape(): Plugin {
  const deck = () => readFileSync(new URL('./src/core/sample-cards.json', import.meta.url));
  return {
    name: 'artifact-shape',
    transformIndexHtml: {
      order: 'post',
      handler: (html) =>
        html
          .replace(/<script type="module" crossorigin/g, '<script defer')
          .replace(/<link rel="stylesheet" crossorigin/g, '<link rel="stylesheet"'),
    },
    // cards.json holds the sample cards, shown until real PR cards arrive in the database.
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'cards.json', source: deck() });
    },
    configureServer(server) {
      server.middlewares.use('/cards.json', (_req, res) => {
        res.setHeader('content-type', 'application/json');
        res.end(deck());
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [artifactShape()],
  build: {
    target: 'es2020',
    assetsInlineLimit: 10_000_000,
    cssCodeSplit: false,
    modulePreload: false,
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        format: 'iife',
        entryFileNames: 'app.js',
        assetFileNames: 'app.[ext]',
      },
    },
  },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
