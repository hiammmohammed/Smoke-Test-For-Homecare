import type { Locator, Page, Request, Response } from '@playwright/test';

/** One answer of a list call (the call that loads a table's rows). */
export type ListCall = {
  url: string;
  params: URLSearchParams;
  status: number;
  total: number | null;
  body?: unknown;
};

function apiPathForPage(path: string): string {
  const pathname = new URL(path, 'http://localhost').pathname.replace(/\/$/, '');
  if (pathname === '/dispatched-orders/dispatch-panel') return '/dispatched-orders';
  return pathname;
}

/** Match the paged list endpoint for a page, not unrelated paginated lookup requests. */
function isListRequest(request: Request, pagePath?: string): boolean {
  if (request.method() !== 'GET') return false;
  const url = new URL(request.url());
  const page = Number(url.searchParams.get('page'));
  if (!url.pathname.includes('/v1/') || !Number.isInteger(page) || page < 1 || url.searchParams.get('limit') === '0') {
    return false;
  }
  return !pagePath || url.pathname.endsWith(`/v1${apiPathForPage(pagePath)}`);
}

export function isListCall(response: Response, pagePath?: string): boolean {
  return isListRequest(response.request(), pagePath);
}

/** The total number of rows an answer reports (looks for a "total" number near the top of the JSON). */
export function totalOf(json: unknown, depth = 0): number | null {
  if (!json || typeof json !== 'object' || Array.isArray(json) || depth > 3) return null;
  const record = json as Record<string, unknown>;
  for (const key of ['total', 'total_count', 'totalRecords']) {
    if (typeof record[key] === 'number') return record[key] as number;
  }
  for (const value of Object.values(record)) {
    const found = totalOf(value, depth + 1);
    if (found !== null) return found;
  }
  return null;
}

async function toListCall(response: Response): Promise<ListCall> {
  const json: unknown = await response.json();
  return {
    url: response.url(),
    params: new URL(response.url()).searchParams,
    status: response.status(),
    total: totalOf(json),
    body: json
  };
}

/** Does the action and returns the list call it caused. */
export async function listCallAfter(
  page: Page,
  pagePath: string,
  action: () => Promise<unknown>,
  timeout = 30_000
): Promise<ListCall> {
  const waiting = page.waitForRequest(request => isListRequest(request, pagePath), {
    timeout
  });
  await action();
  const request = await waiting;
  const response = await request.response();
  if (!response) throw new Error(`List request failed before receiving a response: ${request.url()}`);
  return toListCall(response);
}

/** Opens a page and returns its first list call (null if the page loads no paged list). */
export async function openList(page: Page, path: string): Promise<ListCall | null> {
  const waiting = page.waitForResponse(response => isListCall(response, path), { timeout: 45_000 }).catch(() => null);
  await page.goto(path);
  const response = await waiting;
  await page.waitForLoadState('networkidle').catch(() => undefined);
  return response ? toListCall(response) : null;
}

/** The rows that hold data (not the header, not the "no records" row). */
export function dataRows(page: Page): Locator {
  return page.locator('.p-datatable-tbody > tr:not(.p-datatable-empty-message), tbody > tr:not(.p-datatable-empty-message)');
}

export function searchBox(page: Page): Locator {
  return page.getByPlaceholder(/^\s*search/i).first();
}

/** A button found by its visible text only. */
export function button(page: Page, text: RegExp): Locator {
  return page.locator('button').filter({ hasText: text }).first();
}

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A word from a row's text that is good to search for (4+ letters or digits, the longest). */
export function pickToken(rowText: string): string | undefined {
  const tokens = rowText
    .split(/[\s|·•,;:()]+/)
    .filter(word => /^[\p{L}\p{N}][\p{L}\p{N}\-_.]{3,}$/u.test(word) && word.length <= 24);
  return tokens.sort((a, b) => b.length - a.length)[0];
}

const IGNORED = new Set(['page', 'limit', 'per_page', 'sort', 'order', 'sort_by', 'sort_direction', '_']);

/** The query keys whose value differs from the base call (what a filter added or changed). */
export function changedParams(base: URLSearchParams, now: URLSearchParams): string[] {
  const keys = new Set([...base.keys(), ...now.keys()]);
  return [...keys].filter(
    key => !IGNORED.has(key) && base.getAll(key).join(',') !== now.getAll(key).join(',')
  );
}
