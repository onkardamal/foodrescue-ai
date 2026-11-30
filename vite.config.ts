import path from 'path';
import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, loadEnv, type Plugin, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Dev-only: serves POST /api/gemini from the same server module that the Vercel
 * Function (api/gemini.ts) uses. GEMINI_API_KEY is read here, in the Node dev
 * server process, and is never added to the client bundle.
 */
function geminiApiDevPlugin(getApiKey: () => string | undefined): Plugin {
  return {
    name: 'savebite-gemini-api-dev',
    apply: 'serve',
    configureServer(server: ViteDevServer) {
      server.middlewares.use('/api/gemini', async (req: IncomingMessage, res: ServerResponse) => {
        try {
          const mod = await server.ssrLoadModule('/server/gemini.ts');
          const headers = new Headers();
          for (const [name, value] of Object.entries(req.headers)) {
            if (typeof value === 'string') headers.set(name, value);
            else if (Array.isArray(value)) headers.set(name, value.join(', '));
          }
          const method = req.method || 'GET';
          const hasBody = method !== 'GET' && method !== 'HEAD';
          const request = new Request(`http://${req.headers.host || 'localhost'}/api/gemini`, {
            method,
            headers,
            body: hasBody ? (Readable.toWeb(req) as ReadableStream<Uint8Array>) : undefined,
            // Required by Node's fetch implementation for streamed request bodies.
            duplex: 'half',
          } as RequestInit);
          const response: Response = await mod.handleGeminiRequest(request, { getApiKey });
          res.statusCode = response.status;
          response.headers.forEach((value, name) => res.setHeader(name, value));
          // If the handler stopped reading early (e.g. 413), do not let the client reuse this socket.
          if (!req.complete) res.setHeader('Connection', 'close');
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch (err) {
          console.error('[vite] /api/gemini dev middleware error:', err instanceof Error ? err.name : typeof err);
          if (!res.headersSent) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
          }
          res.end(JSON.stringify({ error: 'Internal error.' }));
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
    // Server-side only: used by the dev middleware above. Not passed to `define`.
    const env = loadEnv(mode, '.', '');
    if (process.env.VITE_GEMINI_API_KEY || env.VITE_GEMINI_API_KEY) {
      console.warn(
        '[savebite] VITE_GEMINI_API_KEY is set. It is ignored, and Vite exposes VITE_* variables to the browser. ' +
        'Remove it and use GEMINI_API_KEY (server-only) instead.'
      );
    }
    const getApiKey = () => process.env.GEMINI_API_KEY || env.GEMINI_API_KEY || undefined;
    return {
      server: {
        port: 3000,
        host: '0.0.0.0',
      },
      plugins: [react(), geminiApiDevPlugin(getApiKey)],
      resolve: {
        alias: {
          '@': path.resolve(__dirname, '.'),
        }
      }
    };
});
