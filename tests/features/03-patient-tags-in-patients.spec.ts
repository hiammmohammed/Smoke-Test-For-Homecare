import { expect, expectNoApiErrors, test } from '../../support/fixtures';
import { open } from '../../support/ui';
import { waitForApi } from '../../support/people';

/** Patient tags where patients are added and listed. Nothing is saved. */
test.describe('@features patient tags in patients', () => {
  test('the Full Registration form lists the tags, all enabled for a user with no tag limit', async ({ page }) => {
    await open(page, '/patients/new');
    const boxes = page.locator('p-checkbox[inputid^="patient_tag_"], p-checkbox input[id^="patient_tag_"]');
    test.skip((await boxes.count()) === 0, 'No patient tag checkbox found (the account may be tag-limited)');

    const total = await boxes.count();
    for (let i = 0; i < total; i += 1) {
      await expect(page.locator('input[id^="patient_tag_"]').nth(i)).toBeEnabled();
    }
  });

  test('ticking a tag in the form shows it ticked, and unticking clears it', async ({ page }) => {
    await open(page, '/patients/new');
    const first = page.locator('p-checkbox').filter({ has: page.locator('input[id^="patient_tag_"]') }).first();
    test.skip((await first.count()) === 0, 'No patient tag checkbox found');

    await first.click();
    await expect(first.locator('input')).toBeChecked();
    await first.click();
    await expect(first.locator('input')).not.toBeChecked();
  });

  test('the patients list can be filtered by a patient tag', async ({ page, apiFailures }) => {
    await open(page, '/patients');
    const filter = page.locator('app-label-value-multiselect-filter').filter({ hasText: 'Patient Tag' }).first();
    test.skip((await filter.count()) === 0, 'The Patient Tag filter is not on this build');

    await filter.click();
    const option = page.locator('.p-multiselect-overlay li[role="option"], .p-multiselect-option').first();
    await expect(option).toBeVisible();
    await option.click();
    await page.keyboard.press('Escape');

    const [response] = await Promise.all([
      waitForApi(page, 'GET', /\/v1\/patients$/, /patient_tag/),
      page.getByRole('button', { name: 'Apply Filters' }).click()
    ]);
    expect(response.status()).toBeLessThan(400);
    expectNoApiErrors(apiFailures);
  });

  test('Reset clears the tag filter', async ({ page }) => {
    await open(page, '/patients');
    const filter = page.locator('app-label-value-multiselect-filter').filter({ hasText: 'Patient Tag' }).first();
    test.skip((await filter.count()) === 0, 'The Patient Tag filter is not on this build');

    await filter.click();
    await page.locator('.p-multiselect-overlay li[role="option"], .p-multiselect-option').first().click();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Reset' }).click();

    await expect(filter.locator('.p-multiselect-label')).toHaveClass(/p-multiselect-label-empty/);
  });
});
