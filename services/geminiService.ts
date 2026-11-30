import { FoodItem, Recipe, ScanResult, NGO } from '../types';

/**
 * Browser client for the server-side Gemini endpoint (api/gemini.ts).
 *
 * The Gemini API key lives only on the server. This module never sees it and
 * only sends structured data for one of three fixed actions.
 */

const GEMINI_ENDPOINT = '/api/gemini';

/** Server message for a missing key. Components look for "GEMINI_API_KEY" in error messages. */
function isKeyMissingError(error: unknown): boolean {
  return error instanceof Error && error.message.includes('GEMINI_API_KEY');
}

async function postGemini<T>(payload: Record<string, unknown>): Promise<T> {
  let res: Response;
  try {
    res = await fetch(GEMINI_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error('Could not reach the AI service.');
  }

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    // Non-JSON response (e.g. no API route on a static preview server)
  }

  if (!res.ok) {
    const message =
      data && typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `AI request failed (HTTP ${res.status}).`;
    throw new Error(message);
  }
  return data as T;
}

/**
 * Analyzes an image of food to identify what it is and estimate expiry.
 * Throws Error("NOT_FOOD") when no food is detected.
 */
export const analyzeFoodImage = async (base64Image: string): Promise<ScanResult> => {
  try {
    return await postGemini<ScanResult>({ action: 'scan', image: base64Image });
  } catch (error) {
    console.error('Gemini Vision Error:', error instanceof Error ? error.message : error);
    throw error;
  }
};

/** Must match MAX_INVENTORY_ITEMS in server/gemini.ts (the server rejects larger lists with 413). */
const MAX_RECIPE_ITEMS = 100;

/**
 * Generates recipes based on available inventory.
 * Only active (not consumed, donated or wasted) items are sent, soonest expiry first,
 * capped at the server's item limit so large stored inventories still work.
 * Returns [] on failure, except when the server has no API key configured,
 * in which case it throws so the Recipes screen can show its setup hint.
 */
export const generateSmartRecipes = async (inventory: FoodItem[]): Promise<Recipe[]> => {
  try {
    const expiryTime = (item: FoodItem) => {
      const t = Date.parse(item.expiryDate);
      return Number.isNaN(t) ? Number.POSITIVE_INFINITY : t;
    };
    const active = inventory
      .filter((item) => (item.status ?? 'active') === 'active')
      .sort((a, b) => expiryTime(a) - expiryTime(b))
      .slice(0, MAX_RECIPE_ITEMS);
    if (active.length === 0) return [];
    // Send only the fields the server prompt uses.
    const items = active.map((item) => ({
      name: item.name,
      condition: item.condition,
      expiryDate: item.expiryDate,
    }));
    const data = await postGemini<{ recipes?: Recipe[] }>({ action: 'recipes', inventory: items });
    return Array.isArray(data?.recipes) ? data.recipes : [];
  } catch (error) {
    console.error('Gemini Recipe Error:', error instanceof Error ? error.message : error);
    if (isKeyMissingError(error)) throw error;
    return [];
  }
};

/**
 * Searches for nearby NGOs using Gemini Google Maps grounding (server-side).
 */
export const searchNearbyNGOs = async (lat: number, lng: number): Promise<NGO[]> => {
  try {
    const data = await postGemini<{ ngos?: NGO[] }>({ action: 'ngos', lat, lng });
    return Array.isArray(data?.ngos) ? data.ngos : [];
  } catch (error) {
    console.error('Gemini NGO Search Error:', error instanceof Error ? error.message : error);
    throw error;
  }
};
