import path from 'path';
import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, loadEnv, type Plugin, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/** Host header without the port, e.g. "localhost:3000" -> "localhost", "[::1]:3000" -> "[::1]". */
function hostnameOf(hostHeader: string | undefined): string {
  if (!hostHeader) return '';
  const h = hostHeader.trim().toLowerCase();
  if (h.startsWith('[')) return h.slice(0, h.indexOf(']') + 1);
  return h.split(':')[0];
}

function isLoopbackAddress(addr: string | undefined): boolean {
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

/**
 * The dev server binds to 0.0.0.0, and middleware added in configureServer runs before
 * Vite's own Host check. Without this guard, anyone on the LAN (or a DNS-rebinding page)
 * could spend the developer's Gemini quota. Only same-machine requests with a loopback
 * Host (and, if present, a loopback Origin) are served.
 */
function isLocalDevRequest(req: IncomingMessage): boolean {
  if (!isLoopbackAddress(req.socket.remoteAddress)) return false;
  if (!LOOPBACK_HOSTNAMES.has(hostnameOf(req.headers.host))) return false;
  const origin = req.headers.origin;
  if (origin) {
    try {
      if (!LOOPBACK_HOSTNAMES.has(new URL(origin).hostname.toLowerCase())) return false;
    } catch {
      return false;
    }
  }
  return true;
}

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
        if (!isLocalDevRequest(req)) {
          res.statusCode = 403;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'The dev AI endpoint only accepts requests from this machine (localhost).' }));
          return;
        }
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
