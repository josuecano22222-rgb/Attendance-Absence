import { test, expect, _electron as electron, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

/**
 * End-to-end: add employee -> allocate leave -> apply -> approve -> attendance -> report -> export.
 * Runs the built Electron app through its real window. Every step after sign-in is driven through the UI.
 */
let app: ElectronApplication;
let page: Page;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'hrms-acc-'));
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hrms-out-'));
const NEW_PASSWORD = 'correct-horse-battery';
const ADMIN_PASSWORD = 'Setup-Pass-2027';
const HR_TEMP = 'HR-Temporary-2027';

/** Picks the first option whose text matches; avoids label-only selection so regexes work. */
async function selectBy(select: Locator, text: string | RegExp) {
  const value = await select.locator('option').filter({ hasText: text }).first().getAttribute('value');
  if (!value) throw new Error(`No option matching ${String(text)}`);
  await select.selectOption(value);
}

async function nav(label: string) {
  await page.getByRole('navigation').getByRole('button', { name: label, exact: true }).click();
}

test.beforeAll(async () => {
  app = await electron.launch({
    args: [path.resolve(__dirname, '../../dist/electron/main.cjs'), '--no-sandbox'],
    env: { ...process.env, HRMS_USER_DATA: profile, ELECTRON_DISABLE_SANDBOX: '1' },
  });
  page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
});

test.afterAll(async () => {
  await app.close();
});

test('security settings of the live window match the Electron checklist', async () => {
  const prefs = await app.evaluate(({ BrowserWindow }) => (BrowserWindow.getAllWindows()[0]!.webContents as unknown as { getLastWebPreferences(): Record<string, unknown> }).getLastWebPreferences());
  expect(prefs.contextIsolation).toBe(true);
  expect(prefs.nodeIntegration).toBe(false);
  expect(prefs.sandbox).toBe(true);
  expect(prefs.webSecurity).toBe(true);
  expect(prefs.allowRunningInsecureContent).toBe(false);
  const leaks = await page.evaluate(() => ({ require: typeof (globalThis as any).require, process: typeof (globalThis as any).process, hrms: typeof (window as any).hrms }));
  expect(leaks).toEqual({ require: 'undefined', process: 'undefined', hrms: 'object' });
});

test('first run: the setup screen creates the administrator account and signs in', async () => {
  await expect(page.getByRole('heading', { name: 'Set up the system' })).toBeVisible();
  // Nothing is pre-created: the user chooses the username and password.
  await page.getByLabel('Full name').fill('Ada Admin');
  await page.getByLabel(/^Username/).fill('ada.admin');
  await page.getByLabel('Password', { exact: true }).fill(ADMIN_PASSWORD);
  await page.getByLabel('Confirm password').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Create account and sign in' }).click();
  await expect(page.getByRole('navigation').getByRole('button', { name: 'Users', exact: true })).toBeVisible();
  await expect(page.getByRole('navigation').getByRole('button', { name: 'Employees', exact: true })).toBeVisible();
});

test('setup is closed after the first administrator exists', async () => {
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Set up the system' })).toHaveCount(0);
});

test('the administrator has full access and creates the HR manager; that user must choose a password', async () => {
  await page.getByLabel(/^Username/).fill('ada.admin');
  await page.getByLabel('Password', { exact: true }).fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await nav('Users');
  await page.getByLabel(/^Username/).fill('hr.manager');
  await page.getByLabel(/^Full name/).fill('HR Manager');
  await selectBy(page.getByLabel(/^Role/), 'HR manager');
  await page.getByLabel('Temporary password').fill(HR_TEMP);
  await page.getByRole('button', { name: 'Create user' }).click();
  await expect(page.getByText('User created')).toBeVisible();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.getByLabel(/^Username/).fill('hr.manager');
  await page.getByLabel('Password', { exact: true }).fill(HR_TEMP);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByLabel('Current password').fill(HR_TEMP);
  await page.getByLabel('New password', { exact: false }).first().fill(NEW_PASSWORD);
  await page.getByLabel('Confirm new password').fill(NEW_PASSWORD);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('navigation').getByRole('button', { name: 'Employees', exact: true })).toBeVisible();
});

test('create a department and an employee with an auto-generated ID', async () => {
  await nav('Departments');
  await page.getByLabel(/^Name/).fill('Engineering');
  await page.getByRole('button', { name: 'Create department' }).click();
  await expect(page.getByText('Department created')).toBeVisible();

  await nav('Employees');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByLabel(/First name/).fill('Zoe');
  await page.getByLabel(/Last name/).fill('Flow');
  await page.getByLabel(/Date of joining/).fill('2026-01-05');
  await selectBy(page.getByLabel(/^Department/), 'Engineering');
  await selectBy(page.getByLabel(/Leave approver/), /HR Manager|hr\.manager/);
  await page.getByRole('button', { name: 'Create employee' }).click();
  await expect(page.getByRole('cell', { name: 'EMP-0001' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Zoe Flow' })).toBeVisible();
});

test('employee cards show the new employee, and the reporting structure lists them', async () => {
  await nav('Employees');
  await page.getByRole('button', { name: 'Cards', exact: true }).click();
  await expect(page.getByRole('button', { name: /Zoe Flow EMP-0001/ })).toBeVisible();
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await expect(page.getByRole('cell', { name: 'EMP-0001' })).toBeVisible();

  await nav('Departments');
  await page.getByRole('button', { name: 'Reporting structure', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Reporting structure' })).toContainText('Zoe Flow');
});

test('allocate leave, apply, and approve', async () => {
  await nav('Leave');
  await page.getByRole('button', { name: 'Setup & allocation' }).click();
  await page.getByLabel(/^Name/).first().fill('Annual');
  await page.getByRole('button', { name: 'Create leave type' }).click();
  await expect(page.getByText('Leave type created')).toBeVisible();

  const period = page.locator('section').filter({ hasText: 'Leave period' }).filter({ hasText: 'Create period' });
  await period.getByLabel(/^Name/).fill('2027');
  await period.getByLabel(/^From/).fill('2027-01-01');
  await period.getByLabel(/^To/).fill('2027-12-31');
  await period.getByRole('button', { name: 'Create period' }).click();
  await expect(page.getByText('Leave period created')).toBeVisible();

  const allocation = page.locator('section').filter({ hasText: 'Allocate leave to one employee' });
  await selectBy(allocation.getByLabel(/Employee/), /Zoe Flow/);
  await selectBy(allocation.getByLabel(/Leave type/), 'Annual');
  await allocation.getByLabel(/Period from/).fill('2027-01-01');
  await allocation.getByLabel(/Period to/).fill('2027-12-31');
  await allocation.getByLabel(/New leaves/).fill('10');
  await allocation.getByRole('button', { name: 'Allocate', exact: true }).click();
  await expect(page.getByText('Allocation created')).toBeVisible();

  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await selectBy(page.getByLabel(/Employee/).first(), /Zoe Flow/);
  await page.getByRole('button', { name: 'Show balances' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Annual' }).first()).toContainText('10');
  await selectBy(page.getByLabel(/Leave type \*/), 'Annual');
  await page.getByLabel(/^From/).fill('2027-03-22');
  await page.getByLabel(/^To/).fill('2027-03-24');
  await page.getByLabel(/Reason/).fill('Family trip');
  await page.getByRole('button', { name: 'Submit for approval' }).click();
  await expect(page.getByText('Application submitted for approval')).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'Annual' }).first()).toContainText('7');

  await page.getByRole('button', { name: /Approvals/ }).click();
  await page.getByRole('button', { name: 'Approve', exact: true }).first().click();
  await expect(page.getByText('Approved', { exact: true })).toBeVisible();
});

test('attendance records show the approved leave days', async () => {
  await nav('Attendance');
  await page.getByRole('button', { name: 'Records', exact: true }).click();
  const rows = page.getByRole('row').filter({ hasText: 'EMP-0001' }).filter({ hasText: 'on_leave' });
  await expect(rows).toHaveCount(3);
});

test('Ctrl+K finds the employee and opens the record', async () => {
  await page.keyboard.press('Control+K');
  await page.getByPlaceholder(/Search employees or pages/).fill('Zoe');
  await page.getByRole('button', { name: /Zoe Flow EMP-0001/ }).click();
  await expect(page.getByRole('heading', { name: /EMP-0001 — Zoe Flow/ })).toBeVisible();
});

test('monthly sheet matches the records and exports to XLSX through the wizard', async () => {
  const target = path.join(outDir, 'march-2027.xlsx');
  await app.evaluate(({ dialog }, file) => {
    (dialog as unknown as { showSaveDialog: unknown }).showSaveDialog = async () => ({ canceled: false, filePath: file });
  }, target);

  await nav('Reports');
  await page.locator('select').first().selectOption('monthly_attendance');
  await page.getByLabel('Month', { exact: true }).fill('2027-03');
  await page.getByRole('button', { name: 'Run report' }).click();
  const row = page.getByRole('row').filter({ hasText: 'EMP-0001' });
  await expect(row).toContainText('L');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Export XLSX' }).click();
  await expect(page.getByText(/Exported \d+ row\(s\) to march-2027.xlsx/)).toBeVisible();
  const bytes = fs.readFileSync(target);
  expect(bytes.subarray(0, 2).toString()).toBe('PK');
});

test('Arabic switches the whole window to right-to-left and back', async () => {
  await page.getByRole('button', { name: 'Switch language' }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await page.getByRole('button', { name: 'Switch language' }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
});
