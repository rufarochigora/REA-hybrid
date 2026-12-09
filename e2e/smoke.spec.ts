import { expect, test } from '@playwright/test';

// Needs: npm run setup (DEMO_MODE=true in apps/api/.env) and the dev servers (started automatically).
test('sign in (demo), see the simulation banner, run the live view, save a scenario', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('SIMULATION: values are modelled')).toBeVisible();
  await page.getByLabel('Email').fill('chigorarufaro@gmail.com');
  await page.getByRole('button', { name: /Demo sign-in/ }).click();
  await expect(page.getByRole('heading', { name: 'Live System View' })).toBeVisible();
  await page.getByRole('button', { name: 'Play' }).click();
  await page.waitForTimeout(1500);
  await expect(page.getByRole('img', { name: /Single-line schematic/ })).toBeVisible();
  await page.getByRole('link', { name: 'Scenario Builder' }).click();
  await page.getByRole('button', { name: 'Run simulation' }).click();
  await expect(page.getByText('Energy balance check')).toBeVisible();
  await page.getByRole('button', { name: 'Save scenario' }).click();
  await expect(page.getByText('Saved to Saved Scenarios.')).toBeVisible();
});

test('unknown email cannot sign in', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Email').fill('stranger@example.com');
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByText(/If this address is authorised/)).toBeVisible();
});
