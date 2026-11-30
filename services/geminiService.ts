import { FoodItem, Recipe, ScanResult, NGO } from '../types';

/**
 * Browser client for the server-side Gemini endpoint (api/gemini.ts).
 *
 * The Gemini API key lives only on the server. This module never sees it and
 * only sends structured data for one of three fixed actions.
 */

const GEMINI_ENDPOINT = '/api/gemini';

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

import {
  MAX_INVENTORY_ITEMS,
  MAX_ITEM_CONDITION_CHARS,
  MAX_ITEM_EXPIRY_CHARS,
  MAX_ITEM_NAME_CHARS,
} from '../utils/geminiLimits';

/**
 * Generates recipes based on available inventory.
 * Only active (not consumed, donated or wasted) items are sent, soonest expiry first,
 * capped at the server's item limit, with each field truncated to the server's
 * length limits, so large or long-named inventories never make the request fail.
 * Errors (including a missing server key) are thrown so the Recipes screen can show them.
 */
export const generateSmartRecipes = async (inventory: FoodItem[]): Promise<Recipe[]> => {
  try {
    const expiryTime = (item: FoodItem) => {
      const t = Date.parse(item.expiryDate);
      return Number.isNaN(t) ? Number.POSITIVE_INFINITY : t;
    };
    const active = inventory
      .filter((item) => item.status === 'active')
      .sort((a, b) => expiryTime(a) - expiryTime(b))
      .slice(0, MAX_INVENTORY_ITEMS);
    if (active.length === 0) return [];
    const clip = (value: string | undefined, max: number) =>
      typeof value === 'string' ? value.trim().slice(0, max) : undefined;
    // Send only the fields the server prompt uses, within the server's limits.
    const items = active.map((item) => ({
      name: clip(item.name, MAX_ITEM_NAME_CHARS),
      condition: clip(item.condition, MAX_ITEM_CONDITION_CHARS),
      expiryDate: clip(item.expiryDate, MAX_ITEM_EXPIRY_CHARS),
    }));
    const data = await postGemini<{ recipes?: Recipe[] }>({ action: 'recipes', inventory: items });
    return Array.isArray(data?.recipes) ? data.recipes : [];
  } catch (error) {
    console.error('Gemini Recipe Error:', error instanceof Error ? error.message : error);
    throw error;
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
