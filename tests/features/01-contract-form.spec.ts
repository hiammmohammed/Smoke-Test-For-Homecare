import { expect, test } from '../../support/fixtures';
import { control, open } from '../../support/ui';
import { typeDate, waitForApi } from '../../support/people';

/**
 * Payers & Contracts > the "Add New Contract" form. Only the form's rules are
 * tried here: nothing is saved, so no data is created.
 * Tests marked test.fail() describe a bug found while reading the code: they
 * are EXPECTED to fail. When the bug is fixed they "pass unexpectedly": then
 * remove the test.fail() line.
 */
const NAME_MESSAGE = 'Allowed: letters, numbers, space, dash (-), underscore (_), slash (/), dot (.).';
const CODE_MESSAGE =
  'Only A–Z, 0–9, dash (-), underscore (_) and dot (.) are allowed; must start with a letter/number.';

test.describe('@features contract form', () => {
  test.beforeEach(async ({ page }) => {
    await open(page, '/contracts/new');
  });

  async function typeInto(page: import('@playwright/test').Page, field: string, value: string): Promise<void> {
    const input = control(page, field);
    await input.fill(value);
    await input.blur();
  }

  test('a contract name with English letters, numbers and - _ / . is accepted', async ({ page }) => {
    await typeInto(page, 'contract_name', 'Bupa Gold-2026_A/1.0');
    await expect(page.getByText(NAME_MESSAGE)).toHaveCount(0);
  });

  test('a contract name with Arabic letters is accepted', async ({ page }) => {
    // Bug: the name rule allows A-Z only, but the system is bilingual and the message says "letters".
    test.fail(true, 'Arabic letters are refused in the contract name');
    await typeInto(page, 'contract_name', 'عقد بوبا');
    await expect(page.getByText(NAME_MESSAGE)).toHaveCount(0);
  });

  test('a contract name with brackets or & is accepted', async ({ page }) => {
    // Bug: ( ) & , ' are refused although they are common in company names.
    test.fail(true, 'Brackets and & are refused in the contract name');
    await typeInto(page, 'contract_name', 'Bupa (Gold) & Co');
    await expect(page.getByText(NAME_MESSAGE)).toHaveCount(0);
  });

  test('a contract code in lowercase is refused with a clear message', async ({ page }) => {
    await typeInto(page, 'contract_code', 'ct-01');
    await expect(page.getByText(CODE_MESSAGE)).toBeVisible();
  });

  test('a contract code with a space or a symbol is refused', async ({ page }) => {
    await typeInto(page, 'contract_code', 'CT 01#');
    await expect(page.getByText(CODE_MESSAGE)).toBeVisible();
  });

  test('a contract name with leading or double spaces is refused', async ({ page }) => {
    await typeInto(page, 'contract_name', ' Bupa  Gold');
    await expect(
      page.getByText(/Remove leading or trailing spaces\.|Avoid consecutive spaces\./).first()
    ).toBeVisible();
  });

  test('an end date before the start date is refused', async ({ page }) => {
    await typeDate(page, 'start_date', '20/12/2026');
    await typeDate(page, 'end_date', '10/12/2026');
    await control(page, 'contract_name').click();
    await expect(page.getByText('End date must be on or after start date.')).toBeVisible();
  });

  test('a code that is already used is refused', async ({ page }) => {
    // take a real code from the contracts list
    const listed = waitForApi(page, 'GET', /\/v1\/payer-contracts$/);
    await page.goto('/contracts');
    const body = await (await listed).json();
    const code: string | undefined = body?.data?.[0]?.contract_code;
    test.skip(!code, 'No existing contract to take a code from');

    await page.goto('/contracts/new');
    await typeInto(page, 'contract_code', code!);
    await expect(page.getByText('This contract code is already in use.')).toBeVisible();
  });

  test('a new code that only looks like an existing one is not refused', async ({ page }) => {
    // Risk: the check asks the API for the code with limit 1; a partial match could give a false "in use".
    const listed = waitForApi(page, 'GET', /\/v1\/payer-contracts$/);
    await page.goto('/contracts');
    const body = await (await listed).json();
    const code: string | undefined = body?.data?.[0]?.contract_code;
    test.skip(!code || code.length < 2, 'No existing contract to take a code from');

    await page.goto('/contracts/new');
    await typeInto(page, 'contract_code', `${code!}-E2E-${Date.now().toString(36).toUpperCase()}`);
    await page.waitForLoadState('networkidle').catch(() => undefined);
    await expect(page.getByText('This contract code is already in use.')).toHaveCount(0);
  });
});
