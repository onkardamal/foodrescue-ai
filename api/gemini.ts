/**
 * Vercel Function (Node.js runtime): POST /api/gemini
 *
 * One function serves all three AI actions (scan, recipes, ngos), selected by the
 * "action" field in the JSON body. Logic lives in server/gemini.ts.
 * GEMINI_API_KEY is read from the server environment only.
 */
import { handleGeminiRequest } from '../server/gemini.js';

export default {
  fetch(request: Request): Promise<Response> {
    return handleGeminiRequest(request);
  },
};
