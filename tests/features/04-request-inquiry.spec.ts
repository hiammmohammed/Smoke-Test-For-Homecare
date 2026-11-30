import type { Locator, Page } from '@playwright/test';
import { expect, test } from '../../support/fixtures';
import { open } from '../../support/ui';

/**
 * Requests > Request Inquiry (a search page: nothing shows until you search).
 * If the page is not on this environment, every test is skipped.
 */
const EMPTY = 'Results appear here after Search';

/** The visible input of a field, found by its label. */
function field(page: Page, label: string): Locator {
  const exact = new RegExp(`^\\s*${label}\\s*\\*?\\s*$`, 'i');
  return page
    .getByLabel(exact)
    .or(page.getByRole('textbox', { name: exact }))
    .or(page.getByPlaceholder(exact))
    // a float label sits next to its own input: take the input inside the label's own wrapper
    .or(page.locator(`xpath=//label[normalize-space(.)="${label}"]/ancestor::*[.//input][1]//input[1]`))
    .filter({ visible: true })
    .first();
}

/** A button found by its visible text only (an icon in it does not matter). */
function button(page: Page, text: string): Locator {
  return page.locator('button').filter({ hasText: new RegExp(`^\\s*${text}\\s*$`, 'i') }).first();
}

type Call = { url: string; status: number };

/** The API calls the page makes, with their status (background polling is left out). */
function watchApi(page: Page): Call[] {
  const calls: Call[] = [];
  page.on('response', response => {
    const url = response.url();
    if (response.request().method() === 'GET' && /\/v1\//.test(url) && !/vip-alerts|notifications|profile/.test(url)) {
      calls.push({ url: url.replace(/^https?:\/\/[^/]+/, ''), status: response.status() });
    }
  });
  return calls;
}

/**
 * Clicks Search and returns the API calls it made. It waits until a call has
 * answered, or waitMs has passed (a call that never comes cannot be waited for).
 */
async function searchCalls(page: Page, calls: Call[], waitMs = 15_000): Promise<Call[]> {
  calls.length = 0;
  await button(page, 'Search').click();
  await expect
    .poll(() => calls.length, { timeout: waitMs })
    .toBeGreaterThan(0)
    .catch(() => undefined);
  const made = [...calls];
  test.info().annotations.push({ type: 'search calls', description: JSON.stringify(made) });
  return made;
}

test.describe('@features request inquiry', () => {
  let calls: Call[];

  test.beforeEach(async ({ page }) => {
    await open(page, '/dispatched-orders/request-inquiry');
    const there = await page
      .getByText(EMPTY)
      .waitFor({ state: 'visible', timeout: 15_000 })
      .then(() => true)
      .catch(() => false);
    test.skip(!there, 'Request Inquiry is not available on this environment');
    calls = watchApi(page);
  });

  test('the page opens empty with every client detail field', async ({ page }) => {
    for (const name of [
      'Request ID',
      'Patient ID',
      'Phone',
      'Patient Name',
      'Membership ID',
      'Policy Number',
      'Approval Number'
    ]) {
      // Approval Number can be drawn as a dropdown: then its label is what shows
      const shown = name === 'Approval Number' ? page.getByText(/^\s*Approval Number\s*$/i).first() : field(page, name);
      await expect(shown, `field ${name}`).toBeVisible();
    }
    await expect(page.getByText('Enter at least two names separated by a space.')).toBeVisible();
    await expect(page.getByText(EMPTY)).toBeVisible();
  });

  test('every field takes its own value (no field is mixed up with its neighbour)', async ({ page }) => {
    const names = ['Request ID', 'Patient ID', 'Phone', 'Patient Name', 'Membership ID', 'Policy Number', 'Approval Number'];
    for (const [index, name] of names.entries()) {
      await field(page, name).fill(`val-${index + 1}`);
    }
    for (const [index, name] of names.entries()) {
      await expect(field(page, name), `field ${name}`).toHaveValue(`val-${index + 1}`);
    }
  });

  test('searching with nothing typed does not search', async ({ page }) => {
    expect(await searchCalls(page, calls, 2_500)).toEqual([]);
  });

  test('a narrowing filter alone does not search', async ({ page }) => {
    // Class is a multiselect: open it, tick the first option, close it
    await page
      .locator('xpath=//label[normalize-space(.)="Class"]/ancestor::*[.//p-multiselect][1]//p-multiselect[1]')
      .click();
    await page.locator('.p-multiselect-overlay li[role="option"], .p-multiselect-option').first().click();
    await page.keyboard.press('Escape');
    expect(await searchCalls(page, calls, 2_500)).toEqual([]);
  });

  test('a single name returns no result and shows the two-names rule', async ({ page }) => {
    await field(page, 'Patient Name').fill('Ahmed');
    const made = await searchCalls(page, calls, 4_000);
    // the page may send the request and the API refuse it: what must not happen is a successful search
    expect(made.filter(call => call.status < 400), 'a one-word name must not return results').toEqual([]);
    await expect(page.getByText('Enter at least two names separated by a space.')).toBeVisible();
  });

  test('two names search', async ({ page }) => {
    await field(page, 'Patient Name').fill('Ahmed Mohamed');
    const made = await searchCalls(page, calls);
    expect(made.length).toBeGreaterThan(0);
    expect(made.filter(call => call.status >= 400)).toEqual([]);
  });

  test('a name with a dash or an underscore searches', async ({ page }) => {
    await field(page, 'Patient Name').fill('Abd-Alrahman Mohamed');
    let made = await searchCalls(page, calls);
    expect(made.length).toBeGreaterThan(0);
    expect(made.filter(call => call.status >= 400), 'dash in a name').toEqual([]);
    await button(page, 'Reset').click();
    await field(page, 'Patient Name').fill('Ahmed_Ali Mohamed');
    made = await searchCalls(page, calls);
    expect(made.length).toBeGreaterThan(0);
    expect(made.filter(call => call.status >= 400), 'underscore in a name').toEqual([]);
  });

  test('Reset empties the fields and the results', async ({ page }) => {
    await field(page, 'Phone').fill('0500000000');
    await searchCalls(page, calls, 5_000);
    await button(page, 'Reset').click();

    await expect(field(page, 'Phone')).toHaveValue('');
    await expect(page.getByText(EMPTY)).toBeVisible();
  });

  /** A real request ID taken from the Dispatch Panel, e.g. LR-558. */
  async function realRequestId(page: Page): Promise<string> {
    await page.goto('/dispatched-orders/dispatch-panel');
    await page.waitForLoadState('networkidle').catch(() => undefined);
    const text = await page.getByText(/LR-\d+/).first().innerText().catch(() => '');
    return text.match(/LR-\d+/)?.[0] ?? '';
  }

  test('a request is found by its full ID', async ({ page }) => {
    const requestId = await realRequestId(page);
    test.skip(!requestId, 'No request in the Dispatch Panel to look up');

    await page.goto('/dispatched-orders/request-inquiry');
    await field(page, 'Request ID').fill(requestId);
    await searchCalls(page, calls);
    await expect(page.getByText(requestId).first()).toBeVisible({ timeout: 30_000 });
  });

  test('a request is found by its number only (without LR-)', async ({ page }) => {
    // Open bug: the number alone finds nothing, the full ID is required.
    // When it is fixed this test "passes unexpectedly": remove the test.fail line.
    test.fail(true, 'Request ID search needs the full ID: the number alone finds nothing');
    const requestId = await realRequestId(page);
    test.skip(!requestId, 'No request in the Dispatch Panel to look up');

    await page.goto('/dispatched-orders/request-inquiry');
    await field(page, 'Request ID').fill(requestId.replace('LR-', ''));
    await button(page, 'Search').click();
    await expect(page.getByText(requestId).first()).toBeVisible({ timeout: 5_000 });
  });
});
