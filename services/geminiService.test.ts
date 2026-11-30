import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateSmartRecipes } from './geminiService';
import { KEY_MISSING_MESSAGE, MAX_INVENTORY_ITEMS } from '../server/gemini';
import { FoodCategory, type FoodItem } from '../types';

function item(i: number, overrides: Partial<FoodItem> = {}): FoodItem {
  return {
    id: `item-${i}`,
    name: `Item ${i}`,
    category: FoodCategory.PRODUCE,
    quantity: 1,
    unit: 'pcs',
    expiryDate: new Date(Date.UTC(2030, 0, 1 + i)).toISOString(),
    status: 'active',
    ...overrides,
  };
}

/** Captures the JSON body sent to /api/gemini; no real network access. */
function stubFetch(response: unknown = { recipes: [] }, status = 200) {
  const calls: Array<{ url: string; body: { action: string; inventory: Array<{ name: string }> } }> = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init?.body)) });
    return new Response(JSON.stringify(response), { status, headers: { 'Content-Type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls, fetchMock };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('generateSmartRecipes (client)', () => {
  it('matches the server item limit', async () => {
    // Guards against the client and server limits drifting apart.
    const { calls } = stubFetch();
    await generateSmartRecipes(Array.from({ length: 250 }, (_, i) => item(i)));
    expect(calls[0].body.inventory).toHaveLength(MAX_INVENTORY_ITEMS);
  });

  it('sends only active items, soonest expiry first', async () => {
    const { calls } = stubFetch();
    await generateSmartRecipes([
      item(3, { name: 'Later' }),
      item(1, { name: 'Eaten', status: 'consumed' }),
      item(2, { name: 'Gone', status: 'donated' }),
      item(0, { name: 'Soonest' }),
      item(4, { name: 'Binned', status: 'wasted' }),
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('/api/gemini');
    expect(calls[0].body.action).toBe('recipes');
    expect(calls[0].body.inventory.map((i) => i.name)).toEqual(['Soonest', 'Later']);
  });

  it('sends only the fields the server prompt uses', async () => {
    const { calls } = stubFetch();
    await generateSmartRecipes([item(0, { condition: 'Fresh', imageUrl: 'data:image/png;base64,AAAA' })]);
    expect(Object.keys(calls[0].body.inventory[0]).sort()).toEqual(['condition', 'expiryDate', 'name']);
  });

  it('makes no request when there are no active items', async () => {
    const { fetchMock } = stubFetch();
    const result = await generateSmartRecipes([item(0, { status: 'consumed' })]);
    expect(result).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps items with an unparseable expiry date, after dated ones', async () => {
    const { calls } = stubFetch();
    await generateSmartRecipes([item(0, { name: 'NoDate', expiryDate: 'unknown' }), item(1, { name: 'Dated' })]);
    expect(calls[0].body.inventory.map((i) => i.name)).toEqual(['Dated', 'NoDate']);
  });

  it('rethrows the missing-key error so the screen can show its setup hint', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    stubFetch({ error: KEY_MISSING_MESSAGE }, 503);
    await expect(generateSmartRecipes([item(0)])).rejects.toThrow('GEMINI_API_KEY');
  });

  it('returns [] for other server errors', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    stubFetch({ error: 'The AI service is unavailable.' }, 502);
    await expect(generateSmartRecipes([item(0)])).resolves.toEqual([]);
  });
});
