import { expect, test } from '../../support/fixtures';
import { dialog, open, row } from '../../support/ui';
import { waitForApi } from '../../support/people';

/**
 * Users > Assign Patient Tags: a user is limited to some tags, then freed again.
 *
 * It CHANGES a user, so it runs only on a user you give it: set
 *   E2E_TAG_USER=<the user's full name as shown in the Users list>
 * in .env. Use a test user that starts with "All patient tags". The test
 * always puts the user back to "All patient tags" at the end.
 */
const USER = process.env.E2E_TAG_USER;
const SYNC = /\/v1\/users\/[^/]+\/patient-tags$/;

test.describe('@features assign patient tags', () => {
  test.skip(!USER, 'Set E2E_TAG_USER in .env to run this test');

  async function openDialog(page: import('@playwright/test').Page) {
    await open(page, '/users');
    await row(page, USER!)
      .locator('p-button[aria-label="Assign Patient Tags"] button:not([disabled])')
      .click();
    const assign = dialog(page, 'Assign Patient Tags');
    await expect(assign).toBeVisible();
    return assign;
  }

  async function save(page: import('@playwright/test').Page, assign: import('@playwright/test').Locator) {
    const [response] = await Promise.all([
      waitForApi(page, 'POST', SYNC),
      assign.getByRole('button', { name: 'Save', exact: true }).click()
    ]);
    expect(response.status(), 'saving the assignment').toBeLessThan(400);
    await expect(assign).toBeHidden();
  }

  test('limiting a user to one tag is saved, shown again, and removed', async ({ page }) => {
    let assign = await openDialog(page);
    try {
      // 1. limit to the first tag
      await assign.getByRole('radio', { name: /Specific patient tags/ }).click();
      await assign.getByRole('checkbox').first().check();
      await expect(assign.getByText(/1 selected/)).toBeVisible();
      await save(page, assign);

      // 2. it is still there after reopening
      assign = await openDialog(page);
      await expect(assign.getByRole('radio', { name: /Specific patient tags/ })).toBeChecked();
      await expect(assign.getByText(/1 selected/)).toBeVisible();
      await assign.getByRole('button', { name: 'Cancel' }).click();
      await expect(assign).toBeHidden();
    } finally {
      // 3. always put the user back to every tag
      assign = await openDialog(page);
      if (!(await assign.getByRole('radio', { name: /All patient tags/ }).isChecked())) {
        await assign.getByRole('radio', { name: /All patient tags/ }).click();
        await save(page, assign);
      } else {
        await assign.getByRole('button', { name: 'Cancel' }).click();
      }
    }

    // 4. "All" is stored as no tag at all
    assign = await openDialog(page);
    await expect(assign.getByRole('radio', { name: /All patient tags/ })).toBeChecked();
    await assign.getByRole('button', { name: 'Cancel' }).click();
  });

  test('two tags can be assigned and cleared with Clear', async ({ page }) => {
    const assign = await openDialog(page);
    await assign.getByRole('radio', { name: /Specific patient tags/ }).click();
    const boxes = assign.getByRole('checkbox');
    test.skip((await boxes.count()) < 2, 'The system has fewer than two patient tags');

    await boxes.nth(0).check();
    await boxes.nth(1).check();
    await expect(assign.getByText(/2 selected/)).toBeVisible();
    await assign.getByRole('button', { name: 'Clear' }).click();
    await expect(assign.getByText(/0 selected|Select at least one tag/)).toBeVisible();
    await assign.getByRole('button', { name: 'Cancel' }).click();
    await expect(assign).toBeHidden();
  });
});
