import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { cloudflare } from '@cloudflare/vite-plugin';

/** Gives public/sw.js a new id on every build, so phones drop the old cached version after each deploy. */
function stampServiceWorker(): Plugin {
  return {
    name: 'stamp-service-worker',
    apply: 'build',
    writeBundle(options) {
      const file = join(options.dir ?? '', 'sw.js');
      if (!existsSync(file)) return;
      writeFileSync(file, readFileSync(file, 'utf8').replace('__BUILD_ID__', Date.now().toString(36)));
    },
  };
}

// The Cloudflare plugin runs the Worker (API + D1 + KV) inside `npm run dev`, exactly like production.
// Workers AI only exists on Cloudflare, so plain `npm run dev` stays offline (no login needed; AI features use their
// no-AI fallback, or fake answers with AI_MOCK=1 in .dev.vars). `npm run dev:ai` (vite --mode ai) calls the real
// Workers AI from your PC after `npx wrangler login` (it uses the free daily allocation of that account).
export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), cloudflare({ remoteBindings: mode === 'ai' || process.env.AI_REMOTE === '1' }), stampServiceWorker()],
  server: { port: 5174, strictPort: true },
}));
