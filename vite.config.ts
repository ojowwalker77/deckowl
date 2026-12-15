import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { readFileSync } from 'node:fs';

// The page is served by the DeckOwl worker (worker/), behind GitHub sign-in.
// Everything but index.html gets a content hash in its name under /assets/,
// so the worker can tell browsers to keep it forever; a new build is new names.
function sampleCards(): Plugin {
  const deck = () => readFileSync(new URL('./src/core/sample-cards.json', import.meta.url));
  return {
    name: 'sample-cards',
    // played only when the page runs without the worker (npm run dev)
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'cards.json', source: deck() });
      // the sign-in page is served before sign-in, so it gets fixed names the worker knows
      const file = (u: string) => readFileSync(new URL(u, import.meta.url));
      this.emitFile({ type: 'asset', fileName: 'signin/felt.webp', source: file('./src/gl/table.webp') });
      this.emitFile({ type: 'asset', fileName: 'signin/print.woff2', source: file('./node_modules/@fontsource/grenze-gotisch/files/grenze-gotisch-latin-500-normal.woff2') });
      this.emitFile({ type: 'asset', fileName: 'signin/body.woff2', source: file('./node_modules/@fontsource/alegreya-sans/files/alegreya-sans-latin-500-normal.woff2') });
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
  base: '/',
  plugins: [sampleCards()],
  build: {
    target: 'es2020',
    // small files inline; the card art and the table are their own cached files
    assetsInlineLimit: 8_192,
    cssCodeSplit: false,
    chunkSizeWarningLimit: 1500,
    rollupOptions: { input: 'index.html' },
  },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
