import type { Locator, Page } from '@playwright/test';
import { expect, test } from '../../support/fixtures';
import { button, changedParams, dataRows, listCallAfter, openList, type ListCall } from '../../support/lists';
import { stubTranslation } from '../../support/people';

/**
 * FILTERS on the big filter panels. For every filter: choose a value, Apply,
 * and check that (1) the value is sent to the API, (2) the API answers without
 * error, (3) the list does not get bigger, then Reset and check the filter is
 * gone from the request. Nothing is saved.
 * Add a filter by adding its label (as written on the screen) to a page's list.
 */
type Panel = { name: string; path: string; labels: string[] };

const PANELS: Panel[] = [
  {
    name: 'Patients',
    path: '/patients',
    labels: [
      'Name',
      'Phone',
      'National ID / Iqama / Passport',
      'Reference No.',
      'Gender',
      'Class',
      'Nationality',
      'Created At',
      'Created By',
      'Patient Tag'
    ]
  },
  {
    name: 'Dispatch Panel',
    path: '/dispatched-orders/dispatch-panel',
    labels: [
      'Request ID', 'Patient ID', 'Phone', 'Patient Name', 'Class', 'Patient Tag', 'Membership ID',
      'Policy Number', 'Approval Number', 'Registered [Range]', 'Source', 'B2B Account',
      'Country', 'Region', 'City', 'District',
      'Follow-Up', 'Mode', 'Readiness', 'Accession Number', 'Coordinator', 'Communication', 'Channel',
      'Due Date Range', 'Scheduled Date Range', 'Response', 'Collection', 'Result', 'Request', 'Visit Type',
      'Phlebotomist', 'Gender', 'Flag', 'Skill', 'Visit / Date Range', 'Shift',
      'Category', 'Client Category', 'Payer', 'Contract'
    ]
  }
];

type Kind = 'text' | 'select' | 'date' | 'time';
type RecordData = Record<string, unknown>;
const PREFERENCE_FILTERS = new Set([
  'Phlebotomist', 'Gender', 'Flag', 'Skill', 'Visit / Date Range', 'Shift'
]);
const SERVICE_FILTERS = new Set(['Category', 'Client Category', 'Payer', 'Contract']);
// The list projection omits class values, so validate its request and result count instead.
const FILTER_FIELDS_NOT_IN_LIST = new Set(['Class']);

function recordsOf(call: ListCall): RecordData[] {
  return recordsFromBody(call.body);
}

function recordsFromBody(body: unknown): RecordData[] {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return [];
  const data = (body as RecordData).data;
  return Array.isArray(data)
    ? data.filter((item): item is RecordData => !!item && typeof item === 'object' && !Array.isArray(item))
    : [];
}

const FIELD_ALIASES: Record<string, string[]> = {
  Name: ['fullName', 'full_name', 'patient_name', 'name'],
  Phone: ['phone', 'full_phone', 'patient_phone'],
  'National ID / Iqama / Passport': ['personal_id_number', 'national_id', 'iqama'],
  'Reference No.': ['patient_reference_no', 'reference_no', 'reference_number'],
  'Request ID': ['request_id', 'request_no', 'id'],
  'Patient ID': ['personal_id_number', 'patient_id', 'id'],
  'Patient Name': ['patient_name', 'fullName', 'name'],
  'Membership ID': ['membership_id'],
  'Policy Number': ['policy_number'],
  'Approval Number': ['approval_number'],
  'Accession Number': ['accession_number']
};

function sampleField(record: RecordData, aliases: string[]): string | undefined {
  const normalized = new Set(aliases.map(alias => alias.toLowerCase().replace(/_/g, '')));
  for (const alias of normalized) {
    const valueForAlias = (value: unknown): string | undefined => {
      if (!value || typeof value !== 'object') return undefined;
      if (Array.isArray(value)) {
        for (const item of value) {
          const found = valueForAlias(item);
          if (found) return found;
        }
        return undefined;
      }
      const object = value as RecordData;
      for (const [key, field] of Object.entries(object)) {
        if (key.toLowerCase().replace(/_/g, '') === alias && (typeof field === 'string' || typeof field === 'number')) {
          const text = String(field).trim();
          if (text) return text;
        }
      }
      for (const field of Object.values(object)) {
        const found = valueForAlias(field);
        if (found) return found;
      }
      return undefined;
    };
    const found = valueForAlias(record);
    if (found) return found;
  }
  return undefined;
}

async function sampleAcrossPages(page: Page, path: string, base: ListCall, aliases: string[]): Promise<string | undefined> {
  const limit = Number(base.params.get('limit'));
  if (!base.total || limit < 1) return undefined;
  const pageCount = Math.ceil(base.total / limit);
  const next = page.locator('.p-paginator-next').last();
  for (let pageNumber = 2; pageNumber <= pageCount; pageNumber += 1) {
    if ((await next.count()) === 0 || (await next.isDisabled())) break;
    const listed = await listCallAfter(page, path, () => next.click());
    for (const record of recordsOf(listed)) {
      const value = sampleField(record, aliases);
      if (value) return value;
    }
  }
  return undefined;
}

async function tableValue(page: Page, label: string): Promise<string | undefined> {
  const headerName: Record<string, string> = {
    Name: 'Patient Name',
    'Reference No.': 'Ref No.',
    'Request ID': 'Request ID'
  };
  const expected = (headerName[label] ?? label).trim().toLowerCase();
  const headers = page.locator('.p-datatable-thead th');
  const rows = dataRows(page);
  for (let index = 0; index < (await headers.count()); index += 1) {
    if ((await headers.nth(index).innerText()).trim().toLowerCase() === expected) {
      for (let rowIndex = 0; rowIndex < (await rows.count()); rowIndex += 1) {
        const value = (await rows.nth(rowIndex).locator('td').nth(index).innerText()).trim();
        if (value && !/^(?:[-—]|n\/a)$/i.test(value)) return value;
      }
    }
  }
  return undefined;
}

function containsScalar(value: unknown, expected: string): boolean {
  if (typeof value === 'string' || typeof value === 'number') return String(value) === expected;
  if (Array.isArray(value)) return value.some(item => containsScalar(item, expected));
  if (value && typeof value === 'object') {
    return Object.values(value as RecordData).some(item => containsScalar(item, expected));
  }
  return false;
}

function dateValue(value: string): string | undefined {
  const iso = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  const localized = value.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  if (!localized) return undefined;
  const [, first, second, year] = localized;
  const day = Number(first) > 12 ? first : second;
  const month = Number(first) > 12 ? second : first;
  return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}

function containsDate(value: unknown, expected: string): boolean {
  const expectedDate = dateValue(expected);
  if (typeof value === 'string') return !!expectedDate && dateValue(value) === expectedDate;
  if (Array.isArray(value)) return value.some(item => containsDate(item, expected));
  if (value && typeof value === 'object') {
    return Object.values(value as RecordData).some(item => containsDate(item, expected));
  }
  return false;
}

function dateParts(call: ListCall): { year: string; month: string; day: string } | undefined {
  for (const record of recordsOf(call)) {
    const value = sampleField(record, ['created_at']);
    const match = value?.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (match) {
      return { year: match[1], month: String(Number(match[2])), day: String(Number(match[3])) };
    }
  }
  return undefined;
}

async function chooseCalendarDate(
  calendar: Locator,
  day: string,
  month: string,
  year: string,
  selectRange: boolean
): Promise<void> {
  const monthNames = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];
  const targetMonth = monthNames[Number(month) - 1];
  if (!targetMonth) throw new Error(`Invalid calendar month: ${month}`);
  const title = calendar.locator('.p-datepicker-title');
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const current = await title.innerText();
    const currentMonth = monthNames.findIndex(name => current.includes(name));
    const currentYear = current.match(/\d{4}/)?.[0];
    if (currentMonth === Number(month) - 1 && currentYear === year) break;
    if (currentMonth < 0 || !currentYear) throw new Error(`Could not read the calendar month from "${current}"`);
    const currentIndex = Number(currentYear) * 12 + currentMonth;
    const targetIndex = Number(year) * 12 + Number(month) - 1;
    const navigation = calendar.locator(
      targetIndex > currentIndex
        ? '.p-datepicker-next-button, .p-datepicker-next'
        : '.p-datepicker-prev-button, .p-datepicker-prev'
    );
    await navigation.click();
  }
  const target = calendar
    .locator('td:not(.p-datepicker-other-month):not(.p-disabled) span')
    .filter({ hasText: new RegExp(`^${day}$`) })
    .first();
  await target.click();
  if (selectRange && (await calendar.isVisible())) {
    const nextDay = String(Number(day) + 1);
    const next = calendar
      .locator('td:not(.p-datepicker-other-month):not(.p-disabled) span')
      .filter({ hasText: new RegExp(`^${nextDay}$`) })
      .first();
    if (await next.isVisible().catch(() => false)) {
      await next.click();
    } else {
      await calendar.locator('.p-datepicker-next-button, .p-datepicker-next').click();
      await calendar
        .locator('td:not(.p-datepicker-other-month):not(.p-disabled) span')
        .filter({ hasText: /^1$/ })
        .first()
        .click();
    }
  }
}

function appliedFilterParams(panel: Panel, base: URLSearchParams, after: URLSearchParams): string[] {
  return changedParams(base, after).filter(key => !(panel.name === 'Patients' && key === 'country_id[]'));
}

async function filterIsDisabled(wrapper: Locator): Promise<boolean> {
  return (
    (await wrapper
      .locator(
        [
          'input:disabled',
          'input[aria-disabled="true"]',
          'p-select[disabled]',
          'p-multiselect[disabled]',
          'p-dropdown[disabled]',
          'p-datepicker[disabled]',
          'p-calendar[disabled]',
          '.p-select[aria-disabled="true"]',
          '.p-multiselect[aria-disabled="true"]',
          '.p-dropdown[aria-disabled="true"]',
          '.p-select.p-disabled',
          '.p-multiselect.p-disabled',
          '.p-dropdown.p-disabled'
        ].join(', ')
      )
      .count()) > 0
  );
}

/** The wrapper of one filter: the nearest container of its label that holds its control. */
function visibleLabel(page: Page, label: string): Locator {
  return page
    .locator('label:visible')
    .filter({ hasText: new RegExp(`^\\s*${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`) })
    .first();
}

function wrapperOf(page: Page, label: string): Locator {
  return visibleLabel(page, label)
    .locator('xpath=ancestor::*[.//input or .//p-select or .//p-multiselect or .//p-datepicker][1]');
}

async function expandFilterSection(page: Page, label: string): Promise<void> {
  if ((await visibleLabel(page, label).count()) > 0) return;
  const sectionName = PREFERENCE_FILTERS.has(label)
    ? 'PREFERRENCES'
    : SERVICE_FILTERS.has(label)
      ? 'SERVICES'
      : undefined;
  if (!sectionName) return;
  await page
    .locator('button.sec-hdr:visible')
    .filter({ hasText: new RegExp(`${sectionName}$`, 'i') })
    .click();
}

async function kindOf(wrapper: Locator, label: string): Promise<Kind> {
  if ((await wrapper.locator('p-multiselect:visible, p-select:visible, p-dropdown:visible').count()) > 0) {
    return 'select';
  }
  if (
    (await wrapper
      .locator('p-datepicker:visible, p-calendar:visible, input[readonly]:visible, input[aria-haspopup="dialog"]:visible')
      .count()) > 0
  ) {
    return /time/i.test(label) && !/date|range/i.test(label) ? 'time' : 'date';
  }
  return 'text';
}

/** Chooses a value from the list data or available options. */
async function setValue(
  page: Page,
  wrapper: Locator,
  kind: Kind,
  label: string,
  base: ListCall
): Promise<string | undefined> {
  if (kind === 'text') {
    const records = recordsOf(base);
    const aliases = FIELD_ALIASES[label];
    let value: string | undefined;
    if (aliases && (label === 'Request ID' || label === 'Accession Number')) {
      for (const record of records) {
        const directValue = aliases
          .map(alias => record[alias])
          .find(
            (field): field is string | number =>
              (typeof field === 'string' || typeof field === 'number') && !!String(field).trim()
          );
        if (directValue !== undefined) {
          value = String(directValue).trim();
          break;
        }
      }
      if (!value) value = await tableValue(page, label);
    } else if (aliases && (label === 'Name' || label === 'Patient Name')) {
      for (const record of records) {
        value = sampleField(record, aliases);
        if (value) break;
      }
    }
    value ??= await tableValue(page, label);
    if (value && (label === 'Name' || label === 'Patient Name')) value = value.split(/\s+/)[0];
    if (!value && aliases && label !== 'Accession Number') {
      for (const record of records) {
        value = sampleField(record, aliases);
        if (value) break;
      }
    }
    if (!value && label === 'Accession Number') return undefined;
    if (!value && label === 'Approval Number' && aliases) {
      value = await sampleAcrossPages(page, '/dispatched-orders/dispatch-panel', base, aliases);
    }
    if (!value) {
      throw new Error(`Could not find a valid ${label} value in the current list`);
    }
    await wrapper.locator('input:visible').first().fill(value);
    return value;
  }
  if (kind === 'select') {
    const control = wrapper.locator('p-multiselect:visible, p-select:visible, p-dropdown:visible').first();
    await control.click();
    const overlay = page.locator('.p-select-overlay:visible, .p-multiselect-overlay:visible').last();
    const option = overlay.locator('li[role="option"], li.p-select-option, li.p-multiselect-option').first();
    if (!(await option.isVisible({ timeout: 5_000 }).catch(() => false))) return undefined;
    const selected = (await option.innerText()).trim();
    await option.click();
    await page.keyboard.press('Escape');
    return selected;
  }
  const input = wrapper.locator('input:visible').first();
  await input.click();
  const calendar = page.locator('.p-datepicker-panel:visible').last();
  const days = calendar.locator('td:not(.p-datepicker-other-month):not(.p-disabled) span');
  if (!(await days.first().isVisible({ timeout: 5_000 }).catch(() => false))) return undefined;
  const targetDate = label === 'Created At' ? dateParts(base) : undefined;
  const selectRange = /range/i.test(label) || label === 'Created At';
  if (targetDate) {
    await chooseCalendarDate(calendar, targetDate.day, targetDate.month, targetDate.year, selectRange);
  } else {
    const firstDay = (await days.first().innerText()).trim();
    const titleText = await calendar.locator('.p-datepicker-title').innerText();
    const monthIndex = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December'
    ].findIndex(monthName => titleText.includes(monthName));
    const year = titleText.match(/\d{4}/)?.[0];
    if (monthIndex < 0 || !year) throw new Error(`Could not read the calendar month from "${titleText}"`);
    await chooseCalendarDate(calendar, firstDay, String(monthIndex + 1), year, selectRange);
  }
  const applyDate = page.locator('button:visible').filter({ hasText: /^\s*Apply\s*$/i }).last();
  if (await applyDate.isVisible().catch(() => false)) {
    await applyDate.click();
  } else {
    await page.keyboard.press('Escape');
  }
  const selected = (await input.inputValue()).trim();
  if (!selected) throw new Error(`The calendar did not set a value for "${label}"`);
  return selected;
}

for (const panel of PANELS) {
  test.describe(`@filters ${panel.name}`, () => {
    test.describe.configure({ timeout: 150_000 });

    for (const label of panel.labels) {
      test(`${label}: is sent to the API, narrows the list, and Reset clears it`, async ({ page, apiFailures }) => {
        if (label === 'Name' || label === 'Patient Name') await stubTranslation(page);
        const base = await openList(page, panel.path);
        test.skip(!base, 'The page did not load a paged list');
        expect(base!.status, `initial list call ${base!.url}`).toBeLessThan(400);

        await expandFilterSection(page, label);
        const wrapper = wrapperOf(page, label);
        test.skip((await wrapper.count()) === 0, `Filter "${label}" is not on this page`);
        test.skip(await filterIsDisabled(wrapper), `Filter "${label}" is disabled until another filter is chosen`);
        const kind = await kindOf(wrapper, label);
        test.skip(kind === 'time', `"${label}" is a time-only picker: needs its own step`);

        const chosen = await setValue(page, wrapper, kind, label, base!);
        test.skip(!chosen, `Filter "${label}" has nothing to choose`);

        // apply
        const after = await listCallAfter(page, panel.path, () => button(page, /^\s*Apply Filters\s*$/i).click());
        expect(after.status, `list call ${after.url}`).toBeLessThan(400);
        const added = appliedFilterParams(panel, base!.params, after.params);
        expect(added, `"${label}" sent nothing to the API: ${after.url}`).not.toEqual([]);
        test.info().annotations.push({ type: 'sent', description: added.join(', ') });
        const returned = recordsOf(after);
        const displayedRows = await dataRows(page).allInnerTexts();
        expect(after.body, `"${label}" returned an invalid list response`).toHaveProperty('data');
        if (kind === 'text') {
          expect(
            added.some(key => after.params.getAll(key).includes(chosen!)),
            `"${label}" value was not sent unchanged`
          ).toBe(true);
          expect(
            returned.some(record => containsScalar(record, chosen!)) ||
              displayedRows.some(rowText => rowText.includes(chosen!)),
            `"${label}" response did not contain the source record value`
          ).toBe(true);
        } else if (
          returned.length > 0 &&
          !FILTER_FIELDS_NOT_IN_LIST.has(label) &&
          label !== 'Created At' &&
          !/range/i.test(label)
        ) {
          for (const key of added) {
            const values = after.params.getAll(key);
            expect(
              returned.every(record =>
                values.some(value => (kind === 'date' ? containsDate(record, value) : containsScalar(record, value)))
              ),
              `"${label}" returned a record that does not match ${key}`
            ).toBe(true);
          }
        }
        if (label === 'Created At') {
          const sourceDate = dateParts(base!);
          expect(sourceDate, 'the base response has no Created At date to filter').toBeTruthy();
          const expectedDate = `${sourceDate!.year}-${sourceDate!.month.padStart(2, '0')}-${sourceDate!.day.padStart(2, '0')}`;
          expect(
            returned.some(record => containsDate(record, expectedDate)),
            'Created At response did not contain a record from the selected calendar date'
          ).toBe(true);
        }
        if (base!.total != null && after.total != null) {
          expect(after.total, `"${label}" made the list bigger`).toBeLessThanOrEqual(base!.total);
        }

        // reset
        const reset = await listCallAfter(page, panel.path, () => button(page, /^\s*Reset\s*$/i).click());
        expect(reset.status, `reset call ${reset.url}`).toBeLessThan(400);
        if (kind === 'date') {
          const inputs = wrapper.locator('input:visible');
          for (let index = 0; index < (await inputs.count()); index += 1) {
            await expect(inputs.nth(index), `"${label}" input ${index + 1} was not cleared by Reset`).toHaveValue('');
          }
        }
        for (const key of added) {
          expect(reset.params.getAll(key).join(','), `"${key}" is still sent after Reset`).toBe(
            base!.params.getAll(key).join(',')
          );
        }
        expect(apiFailures.filter(f => f.status >= 500)).toEqual([]);
      });
    }

    test('two filters together are both sent', async ({ page }) => {
      if (panel.labels.includes('Name') || panel.labels.includes('Patient Name')) await stubTranslation(page);
      const base = await openList(page, panel.path);
      test.skip(!base, 'The page did not load a paged list');
      expect(base!.status, `initial list call ${base!.url}`).toBeLessThan(400);

      const picked: Array<{ label: string; value: string }> = [];
      for (const label of panel.labels) {
        if (picked.length === 2) break;
        await expandFilterSection(page, label);
        const wrapper = wrapperOf(page, label);
        if ((await wrapper.count()) === 0) continue;
        if (await filterIsDisabled(wrapper)) continue;
        const kind = await kindOf(wrapper, label);
        if (kind !== 'select' && kind !== 'text') continue;
        const value = await setValue(page, wrapper, kind, label, base!);
        if (value) picked.push({ label, value });
      }
      test.skip(picked.length < 2, 'Could not choose two filters');

      const after = await listCallAfter(page, panel.path, () => button(page, /^\s*Apply Filters\s*$/i).click());
      expect(after.status).toBeLessThan(400);
      const added = appliedFilterParams(panel, base!.params, after.params);
      expect(added.length, `both ${picked.map(item => item.label).join(' + ')} must be sent`).toBeGreaterThanOrEqual(2);
      for (const filter of picked) {
        expect(
          added.some(key => after.params.getAll(key).includes(filter.value)),
          `${filter.label} value was not sent unchanged`
        ).toBe(true);
      }
      const returned = recordsOf(after);
      const displayedRows = await dataRows(page).allInnerTexts();
      expect(after.body, 'combined filters returned an invalid list response').toHaveProperty('data');
      expect(
        returned.some(record => picked.every(filter => containsScalar(record, filter.value))) ||
          displayedRows.some(rowText => picked.every(filter => rowText.includes(filter.value))),
        'combined-filter response did not contain a record matching both values'
      ).toBe(true);
    });
  });
}
