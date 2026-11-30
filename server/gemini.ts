/**
 * Server-only Gemini logic for SaveBite.
 *
 * This module runs ONLY on the server (the Vercel Function in api/gemini.ts and
 * the Vite dev-server middleware in vite.config.ts). It reads GEMINI_API_KEY from
 * process.env at request time. Never import it from browser code.
 *
 * The client sends one of three fixed actions with structured data. Prompts,
 * model names, and response schemas are fixed here, so the endpoint is not a
 * general-purpose Gemini proxy.
 *
 * The endpoint is NOT authenticated: anyone who can reach it can spend the
 * project's Gemini quota. Set quotas on the Gemini API key in Google Cloud.
 */
import { GoogleGenAI, Type } from '@google/genai';
import { FoodCategory } from '../types.js';
import type { NGO, Recipe, ScanResult } from '../types.js';
import {
  MAX_INVENTORY_ITEMS,
  MAX_ITEM_CONDITION_CHARS,
  MAX_ITEM_EXPIRY_CHARS,
  MAX_ITEM_NAME_CHARS,
} from '../utils/geminiLimits.js';

export { MAX_INVENTORY_ITEMS, MAX_ITEM_NAME_CHARS, MAX_ITEM_CONDITION_CHARS, MAX_ITEM_EXPIRY_CHARS };

// ---------- Limits ----------

/** Max request body. Below Vercel's 4.5 MB request body limit. */
export const MAX_BODY_BYTES = 4 * 1024 * 1024; // 4 MiB
/** Max base64 image length (~3 MB decoded). The app sends an 800px JPEG, usually well under 200 KB. */
export const MAX_IMAGE_BASE64_CHARS = 4_000_000;
/** Timeout for a single Gemini call. */
const GEMINI_TIMEOUT_MS = 60_000;

const SCAN_MODEL = 'gemini-3-flash-preview';
const RECIPES_MODEL = 'gemini-3-flash-preview';
const NGO_MODEL = 'gemini-2.5-flash';

export const KEY_MISSING_MESSAGE =
  'AI features are unavailable: GEMINI_API_KEY is not configured on the server.';

// ---------- Types ----------

/** The subset of the @google/genai client this module uses (lets tests inject a fake). */
export interface GeminiClient {
  models: {
    generateContent(params: any): Promise<{ text?: string; candidates?: any[] }>;
  };
}

export interface HandlerDeps {
  /** Returns the API key or undefined. Defaults to process.env.GEMINI_API_KEY. */
  getApiKey?: () => string | undefined;
  /** Builds a Gemini client for the key. Defaults to new GoogleGenAI(...). */
  createClient?: (apiKey: string) => GeminiClient;
  /** Clock, for deterministic tests. */
  now?: () => Date;
}

export interface RecipeInputItem {
  name: string;
  condition?: string;
  expiryDate?: string;
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// ---------- Response helpers ----------

const SECURITY_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

function json(status: number, body: unknown, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...SECURITY_HEADERS, ...extraHeaders },
  });
}

function errorResponse(status: number, message: string, extraHeaders?: Record<string, string>): Response {
  return json(status, { error: message }, extraHeaders);
}

// ---------- Body reading and validation ----------

/** Reads the body as text, stopping with 413 once it exceeds MAX_BODY_BYTES. */
async function readBodyCapped(request: Request): Promise<string> {
  const declared = request.headers.get('content-length');
  if (declared !== null && Number(declared) > MAX_BODY_BYTES) {
    throw new HttpError(413, 'Request body is too large.');
  }
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new HttpError(413, 'Request body is too large.');
    }
    chunks.push(value);
  }
  const buf = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    buf.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder().decode(buf);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
// Control characters (including newlines) are removed from user strings before they go into a prompt.
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/g;

function cleanString(v: string): string {
  return v.replace(CONTROL_CHARS_RE, ' ').trim();
}

export function validateScanInput(body: Record<string, unknown>): string {
  const image = body.image;
  if (typeof image !== 'string' || image.length === 0) {
    throw new HttpError(400, 'Invalid request: "image" must be a non-empty base64 string.');
  }
  if (image.length > MAX_IMAGE_BASE64_CHARS) {
    throw new HttpError(413, 'Image is too large.');
  }
  if (image.length % 4 !== 0 || !BASE64_RE.test(image)) {
    throw new HttpError(400, 'Invalid request: "image" must be base64-encoded JPEG data.');
  }
  return image;
}

export function validateRecipesInput(body: Record<string, unknown>): RecipeInputItem[] {
  const inventory = body.inventory;
  if (!Array.isArray(inventory)) {
    throw new HttpError(400, 'Invalid request: "inventory" must be an array.');
  }
  if (inventory.length > MAX_INVENTORY_ITEMS) {
    throw new HttpError(413, `Too many inventory items (max ${MAX_INVENTORY_ITEMS}).`);
  }
  const optionalString = (v: unknown, max: number, field: string): string | undefined => {
    if (v === undefined || v === null || v === '') return undefined;
    if (typeof v !== 'string') throw new HttpError(400, `Invalid request: "${field}" must be a string.`);
    if (v.length > max) throw new HttpError(413, `Inventory field "${field}" is too long (max ${max}).`);
    return cleanString(v) || undefined;
  };
  return inventory.map((item) => {
    if (!isPlainObject(item)) throw new HttpError(400, 'Invalid request: inventory items must be objects.');
    if (typeof item.name !== 'string' || item.name.trim() === '') {
      throw new HttpError(400, 'Invalid request: each inventory item needs a "name" string.');
    }
    if (item.name.length > MAX_ITEM_NAME_CHARS) {
      throw new HttpError(413, `Inventory field "name" is too long (max ${MAX_ITEM_NAME_CHARS}).`);
    }
    return {
      name: cleanString(item.name),
      condition: optionalString(item.condition, MAX_ITEM_CONDITION_CHARS, 'condition'),
      expiryDate: optionalString(item.expiryDate, MAX_ITEM_EXPIRY_CHARS, 'expiryDate'),
    };
  });
}

export function validateNgoInput(body: Record<string, unknown>): { lat: number; lng: number } {
  const { lat, lng } = body;
  if (typeof lat !== 'number' || !Number.isFinite(lat) || lat < -90 || lat > 90) {
    throw new HttpError(400, 'Invalid request: "lat" must be a number between -90 and 90.');
  }
  if (typeof lng !== 'number' || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    throw new HttpError(400, 'Invalid request: "lng" must be a number between -180 and 180.');
  }
  return { lat, lng };
}

// ---------- Gemini calls (prompts and parsing moved from services/geminiService.ts) ----------

function stripFences(text: string): string {
  return text.replace(/```json|```/g, '').trim();
}

export async function scanFood(ai: GeminiClient, base64Image: string, now: Date): Promise<ScanResult> {
  const today = now.toISOString().split('T')[0];
  const prompt = `
      Analyze this image. Today is ${today}.
      1. First, strictly determine if the image contains edible food.
      2. Identify the item name and category.
      3. Assess its visual condition (Fresh, Ripe, Bruised, Wilted, etc.).
      4. Estimate a specific expiry date (YYYY-MM-DD) based on its condition relative to today (${today}).
    `;

  const response = await ai.models.generateContent({
    model: SCAN_MODEL,
    contents: {
      parts: [
        { inlineData: { mimeType: 'image/jpeg', data: base64Image } },
        { text: prompt },
      ],
    },
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          isFood: { type: Type.BOOLEAN, description: 'True ONLY if image contains food/ingredients. False for people, pets, blurred objects, etc.' },
          name: { type: Type.STRING },
          category: { type: Type.STRING, enum: ['Produce', 'Dairy', 'Meat', 'Grains', 'Bakery', 'Canned', 'Other'] },
          condition: { type: Type.STRING, description: "Visual freshness state e.g. 'Fresh', 'Ripe', 'Wilted'" },
          expiryEstimation: { type: Type.STRING, description: 'YYYY-MM-DD' },
          quantityEstimation: { type: Type.NUMBER },
          unitEstimation: { type: Type.STRING },
        },
        required: ['isFood', 'name', 'category', 'condition', 'expiryEstimation', 'quantityEstimation', 'unitEstimation'],
      },
    },
  });

  const text = response.text;
  if (!text) throw new HttpError(502, 'The AI service returned no result.');

  let data: any;
  try {
    data = JSON.parse(stripFences(text));
  } catch {
    throw new HttpError(502, 'The AI service returned an unreadable result.');
  }
  if (!isPlainObject(data)) throw new HttpError(502, 'The AI service returned an unreadable result.');
  if (!data.isFood) throw new HttpError(422, 'NOT_FOOD');

  return {
    name: typeof data.name === 'string' && data.name ? data.name : 'Unknown Item',
    category: typeof data.category === 'string' && data.category ? data.category : 'Other',
    condition: typeof data.condition === 'string' && data.condition ? data.condition : 'Good',
    expiryEstimation: typeof data.expiryEstimation === 'string' && data.expiryEstimation ? data.expiryEstimation : today,
    quantityEstimation: typeof data.quantityEstimation === 'number' && data.quantityEstimation ? data.quantityEstimation : 1,
    unitEstimation: typeof data.unitEstimation === 'string' && data.unitEstimation ? data.unitEstimation : 'unit',
  };
}

export async function suggestRecipes(ai: GeminiClient, inventory: RecipeInputItem[], now: Date): Promise<Recipe[]> {
  const availableIngredients = inventory
    .map((item) => `${item.name} (${item.condition || 'Good'}, Expires: ${item.expiryDate})`)
    .join(', ');
  if (!availableIngredients) return [];

  const response = await ai.models.generateContent({
    model: RECIPES_MODEL,
    contents: `
        Suggest 3 creative recipes that use these ingredients: ${availableIngredients}.
        Prioritize items that are detected as "Ripe" or "Expiring Soon".
        Assume standard pantry staples (oil, salt, pepper, flour) are available.
      `,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            description: { type: Type.STRING },
            ingredients: { type: Type.ARRAY, items: { type: Type.STRING } },
            instructions: { type: Type.ARRAY, items: { type: Type.STRING } },
            cookingTime: { type: Type.INTEGER },
            difficulty: { type: Type.STRING },
            savedItems: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'List of ingredient names from the input used in this recipe',
            },
          },
        },
      },
    },
  });

  const text = response.text;
  if (!text) return [];
  let recipes: unknown;
  try {
    recipes = JSON.parse(stripFences(text));
  } catch {
    throw new HttpError(502, 'The AI service returned an unreadable result.');
  }
  if (!Array.isArray(recipes)) throw new HttpError(502, 'The AI service returned an unreadable result.');

  const stamp = now.getTime();
  return recipes
    .filter(isPlainObject)
    .map((r, index) => ({ ...(r as object), id: `generated-${stamp}-${index}` }) as Recipe);
}

export async function findNearbyNgos(ai: GeminiClient, lat: number, lng: number, now: Date): Promise<NGO[]> {
  const response = await ai.models.generateContent({
    model: NGO_MODEL,
    contents: `You are a location search assistant. Find real food banks, soup kitchens, shelters, community fridges, or food rescue NGOs near latitude ${lat}, longitude ${lng}.

Return ONLY a JSON array (no markdown, no explanation). Each object must have:
- "name": exact real name of the place
- "lat": real latitude of the place (number)
- "lng": real longitude of the place (number)
- "address": full street address
- "description": one sentence about what they do
- "rating": Google Maps rating if available, otherwise null
- "phone": phone number if available, otherwise null
- "website": website URL if available, otherwise null

IMPORTANT: Use REAL coordinates from Google Maps data. Do NOT invent or randomize coordinates. Every place must be a real, verifiable location. Return up to 8 places. Start with [ and end with ].`,
    config: {
      tools: [{ googleMaps: {} }],
      toolConfig: {
        retrievalConfig: {
          latLng: { latitude: lat, longitude: lng },
        },
      },
    },
  });

  const stamp = now.getTime();
  const ngos: NGO[] = [];

  // Build a lookup of verified place names from grounding metadata
  const grounding = response.candidates?.[0]?.groundingMetadata;
  const groundedPlaces = new Map<string, string>();
  if (Array.isArray(grounding?.groundingChunks)) {
    for (const chunk of grounding.groundingChunks) {
      if (typeof chunk?.maps?.title === 'string' && chunk.maps.title) {
        groundedPlaces.set(chunk.maps.title.toLowerCase(), typeof chunk.maps.uri === 'string' ? chunk.maps.uri : '');
      }
    }
  }

  const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

  // Parse the structured JSON from the model's text response
  const text = response.text;
  if (text) {
    const jsonMatch = stripFences(text).match(/\[[\s\S]*\]/);
    if (jsonMatch) {
      try {
        const data = JSON.parse(jsonMatch[0]);
        if (Array.isArray(data)) {
          data.forEach((item: any, i: number) => {
            if (!isPlainObject(item) || typeof item.name !== 'string' || !item.name) return;

            const itemLat = typeof item.lat === 'number' ? item.lat : null;
            const itemLng = typeof item.lng === 'number' ? item.lng : null;

            // Skip entries with obviously fake coordinates (exactly matching input or zero)
            if (!itemLat || !itemLng || (itemLat === lat && itemLng === lng)) return;

            const groundedUri = groundedPlaces.get(item.name.toLowerCase());

            ngos.push({
              id: `real-${stamp}-${i}`,
              name: item.name,
              distance: 'Nearby',
              rating: typeof item.rating === 'number' && item.rating >= 1 && item.rating <= 5 ? item.rating : 4.0,
              description: str(item.description) || 'Food assistance organization.',
              lat: itemLat,
              lng: itemLng,
              address: str(item.address),
              phone: str(item.phone),
              email: str(item.email),
              website: groundedUri || str(item.website),
              needs: [FoodCategory.PRODUCE, FoodCategory.CANNED],
            });
          });
        }
      } catch {
        // JSON parse failed; fall through to grounding-only fallback
      }
    }
  }

  // Fallback: if text parsing failed, build entries from grounding chunks alone
  if (ngos.length === 0 && groundedPlaces.size > 0) {
    let i = 0;
    for (const [name, uri] of groundedPlaces) {
      ngos.push({
        id: `grounded-${stamp}-${i}`,
        name: name.replace(/\b\w/g, (c) => c.toUpperCase()),
        distance: 'Nearby',
        rating: 4.0,
        description: 'Food assistance organization.',
        lat: lat + i * 0.003 - 0.01,
        lng: lng + i * 0.003 - 0.01,
        address: undefined,
        website: uri || undefined,
        needs: [FoodCategory.PRODUCE, FoodCategory.CANNED],
      });
      i++;
    }
  }

  return ngos;
}

// ---------- Request handler ----------

function defaultCreateClient(apiKey: string): GeminiClient {
  return new GoogleGenAI({ apiKey, httpOptions: { timeout: GEMINI_TIMEOUT_MS } }) as unknown as GeminiClient;
}

const ACTIONS = ['scan', 'recipes', 'ngos'] as const;
type Action = (typeof ACTIONS)[number];

/**
 * Handles POST /api/gemini with a JSON body:
 *   { "action": "scan",    "image": "<base64 jpeg>" }      -> ScanResult
 *   { "action": "recipes", "inventory": [{ name, condition?, expiryDate? }] } -> { recipes: Recipe[] }
 *   { "action": "ngos",    "lat": number, "lng": number }   -> { ngos: NGO[] }
 * Errors are returned as { "error": "<generic message>" }.
 */
export async function handleGeminiRequest(request: Request, deps: HandlerDeps = {}): Promise<Response> {
  const getApiKey = deps.getApiKey ?? (() => process.env.GEMINI_API_KEY);
  const createClient = deps.createClient ?? defaultCreateClient;
  const now = deps.now ?? (() => new Date());
  let action: Action | 'unknown' = 'unknown';

  try {
    if (request.method !== 'POST') {
      return errorResponse(405, 'Method not allowed. Use POST.', { Allow: 'POST' });
    }
    const contentType = (request.headers.get('content-type') || '').toLowerCase();
    if (!contentType.startsWith('application/json')) {
      return errorResponse(415, 'Content-Type must be application/json.');
    }

    const raw = await readBodyCapped(request);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return errorResponse(400, 'Invalid request: body must be valid JSON.');
    }
    if (!isPlainObject(body)) return errorResponse(400, 'Invalid request: body must be a JSON object.');
    if (typeof body.action !== 'string' || !(ACTIONS as readonly string[]).includes(body.action)) {
      return errorResponse(400, 'Invalid request: unknown "action".');
    }
    action = body.action as Action;

    // Validate input before touching the key or Gemini.
    const input =
      action === 'scan'
        ? { kind: 'scan' as const, image: validateScanInput(body) }
        : action === 'recipes'
          ? { kind: 'recipes' as const, inventory: validateRecipesInput(body) }
          : { kind: 'ngos' as const, ...validateNgoInput(body) };

    // Empty inventory needs no AI call (same behavior as before the move).
    if (input.kind === 'recipes' && input.inventory.length === 0) {
      return json(200, { recipes: [] });
    }

    const apiKey = getApiKey();
    if (!apiKey) return errorResponse(503, KEY_MISSING_MESSAGE);
    const ai = createClient(apiKey);

    switch (input.kind) {
      case 'scan':
        return json(200, await scanFood(ai, input.image, now()));
      case 'recipes':
        return json(200, { recipes: await suggestRecipes(ai, input.inventory, now()) });
      case 'ngos':
        return json(200, { ngos: await findNearbyNgos(ai, input.lat, input.lng, now()) });
    }
  } catch (err) {
    if (err instanceof HttpError) return errorResponse(err.status, err.message);
    // Log only the error class and HTTP status from the SDK. Never log the request, env, or key.
    const name = err instanceof Error ? err.name : typeof err;
    const status = typeof (err as { status?: unknown })?.status === 'number' ? (err as { status: number }).status : undefined;
    console.error(`[api/gemini] action=${action} failed: ${name}${status ? ` status=${status}` : ''}`);
    return errorResponse(502, 'The AI service request failed. Please try again later.');
  }
}
