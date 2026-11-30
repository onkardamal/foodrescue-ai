/**
 * Input limits for the /api/gemini endpoint, shared by the server validator
 * (server/gemini.ts) and the browser client (services/geminiService.ts).
 *
 * This module must stay dependency-free so the client can import it without
 * pulling server code (or the Gemini SDK) into the browser bundle.
 */
export const MAX_INVENTORY_ITEMS = 100;
export const MAX_ITEM_NAME_CHARS = 100;
export const MAX_ITEM_CONDITION_CHARS = 50;
export const MAX_ITEM_EXPIRY_CHARS = 32;
