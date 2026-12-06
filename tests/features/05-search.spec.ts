import { expect, test } from '../../support/fixtures';
import { dataRows, escapeRegExp, isListCall, openList, pickToken, searchBox, totalOf, type ListCall } from '../../support/lists';
import type { Page } from '@playwright/test';

/**
 * SEARCH on every list page. For each page: search a word taken from the first
 * row (it must be found), search nonsense (nothing), clear (the list comes back),
 * and search special characters (nothing may break).
 * Nothing is saved: it only reads and searches.
 * Add a page by adding its path to PAGES.
 */
const PAGES = [
  '/patients',
  '/dispatched-orders/dispatch-panel',
  '/users',
  '/payers',
  '/contracts',
  '/providers',
  '/regions',
  '/cities',
  '/districts',
  '/service-categories',
  '/insurance-companies',
  '/cancellation-reasons',
  '/specialists',
  '/rosters',
  '/patient-tags',
  '/tickets'
];

/** Types in the search box; returns the list call that carries the text, or null (a client-side search). */
async function search(page: Page, text: string): Promise<ListCall | null> {
  const box = searchBox(page);
  const probe = decodeURIComponent(text).toLowerCase().slice(0, 20);
  const waiting = page
    .waitForResponse(
      response => isListCall(response) && decodeURIComponent(response.url()).toLowerCase().includes(probe),
      { timeout: 8_000 }
    )
    .catch(() => null);
  await box.fill(text);
  await box.press('Enter').catch(() => undefined);
  const response = await waiting;
  await page.waitForLoadState('networkidle').catch(() => undefined);
  if (!response) return null;
  const json = await response.json().catch(() => null);
  return {
    url: response.url(),
    params: new URL(response.url()).searchParams,
    status: response.status(),
    total: totalOf(json)
  };
}

for (const path of PAGES) {
  test.describe(`@search ${path}`, () => {
    test.describe.configure({ timeout: 120_000 });

    test('a word from the first row is found, and clearing brings the list back', async ({ page, apiFailures }) => {
      const base = await openList(page, path);
      const rows = dataRows(page);
      test.skip((await searchBox(page).count()) === 0, 'No search box on this page');
      test.skip((await rows.count()) === 0, 'The list is empty: nothing to search for');

      const token = pickToken(await rows.first().innerText());
      test.skip(!token, 'No searchable word in the first row');
      const before = await rows.count();

      const call = await search(page, token!);
      if (call) expect(call.status, `search call ${call.url}`).toBeLessThan(400);
      await expect
        .poll(async () => rows.filter({ hasText: new RegExp(escapeRegExp(token!), 'i') }).count(), {
          message: `no row shows "${token}" after searching for it`,
          timeout: 15_000
        })
        .toBeGreaterThan(0);
      expect(await rows.count()).toBeLessThanOrEqual(Math.max(before, 10));

      // clearing brings the full list back
      const cleared = await search(page, '');
      await expect.poll(() => rows.count(), { timeout: 15_000 }).toBeGreaterThan(0);
      if (base?.total != null && cleared?.total != null) {
        expect(cleared.total, 'the total after clearing the search').toBeGreaterThanOrEqual(base.total - 5);
      }
      expect(apiFailures.filter(f => f.status >= 500)).toEqual([]);
    });

    test('a search with no match shows no rows', async ({ page }) => {
      await openList(page, path);
      test.skip((await searchBox(page).count()) === 0, 'No search box on this page');

      await search(page, 'zz-no-match-739128');
      await expect.poll(() => dataRows(page).count(), { timeout: 15_000 }).toBe(0);
    });

    test('special characters do not break the search', async ({ page, apiFailures }) => {
      const base = await openList(page, path);
      test.skip((await searchBox(page).count()) === 0, 'No search box on this page');

      for (const text of ["'", '"', '\\', '--', '<script>alert(1)</script>', '%', '_', '  a  b  ']) {
        const call = await search(page, text);
        await expect(searchBox(page), `search box after "${text}"`).toBeVisible();
        await expect(page.locator('.p-toast-message-error'), `error message after "${text}"`).toHaveCount(0);
        if (call) expect(call.status, `status for "${text}"`).toBeLessThan(500);

        // % and _ are wildcards in a database search: they must be searched as plain characters
        if ((text === '%' || text === '_') && call?.total != null && base?.total != null && base.total > 20) {
          expect(call.total, `"${text}" returned every row: treated as a wildcard`).toBeLessThan(base.total);
        }
      }
      expect(apiFailures.filter(f => f.status >= 500)).toEqual([]);
    });
  });
}
