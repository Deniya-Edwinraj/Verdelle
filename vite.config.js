import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Serves /api/chat during `npm run dev`. On Vercel, api/chat.js becomes the endpoint automatically;
 * the Vite dev server can't do that, so this plugin loads the same handler and passes requests to it.
 */
function devApi(env) {
  return {
    name: 'verdelle-dev-api',
    configureServer(server) {
      // Server-only settings: set on process.env for the handler, never exposed to client code.
      Object.assign(process.env, env);
      server.middlewares.use('/api/chat', async (req, res) => {
        try {
          const { default: handler } = await server.ssrLoadModule('/api/chat.js');
          await handler(req, res);
        } catch (err) {
          server.config.logger.error(`[api/chat] ${err?.stack || err}`);
          if (!res.headersSent) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'unavailable' }));
          }
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  // Reads only GEMINI_* values from .env / .env.local, so the key never reaches the browser bundle.
  const env = loadEnv(mode, process.cwd(), 'GEMINI_');
  return {
    plugins: [react(), devApi(env)],
    server: { port: 5173, open: false },
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            vendor: ['react', 'react-dom', 'react-router-dom'],
            forms: ['react-hook-form', 'zod', '@hookform/resolvers'],
          },
        },
      },
    },
  };
});
