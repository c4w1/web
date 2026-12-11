import { expect, test, type Page } from '@playwright/test';
import {
  fakeJwt,
  openPortal,
  PASSWORD,
  seedDb,
  serveNetlifyRewrites,
  startBackend,
  users,
  type TestUser,
} from './support/portal';

/**
 * The basic paths a librarian takes, start to finish: starting a library for their county,
 * asking to help with one that exists, and looking after their own. The librarian API and
 * Netlify Identity are stood in for (see support/portal.ts). See docs/technical/user-flows.md.
 */

const newcomer: TestUser = { email: 'newcomer@blountdata.org', roles: [] };
const everyone = [...Object.values(users), newcomer];

async function logIn(page: Page, email: string) {
  const form = page.locator('#login-form');
  await form.getByLabel('Email').fill(email);
  await form.getByLabel('Password').fill(PASSWORD);
  await form.getByRole('button', { name: 'Log in' }).click();
}

async function pickCounty(page: Page, query: string, name: RegExp) {
  await page.locator('#county-search').fill(query);
  await page.getByRole('option', { name }).first().dispatchEvent('mousedown');
}

test.describe('someone starts a library for their county', () => {
  test('create page, log in, register, then see it waiting for approval', async ({
    page,
    baseURL,
  }) => {
    const db = seedDb();
    await startBackend(page, db, everyone);
    await serveNetlifyRewrites(page, baseURL!);

    await page.goto('/web/create-community-library/');
    await page.getByRole('link', { name: 'Register a library' }).click();
    await expect(page).toHaveURL(/\/web\/librarian\/login\/\?next=/);

    await logIn(page, newcomer.email);
    await expect(page).toHaveURL(/\/web\/librarian\/register\/?$/);

    await page.locator('#f-name').fill('Blount County Data Library');
    await expect(page.locator('#f-slug')).toHaveValue('blount-county-data-library');
    await pickCounty(page, 'Blount Tennessee', /Blount County/);
    await page
      .locator('#f-description')
      .fill('Open data for Maryville, Alcoa and the rest of Blount.');
    await page.getByRole('button', { name: 'Register library' }).click();

    await expect(page.locator('#registered')).toBeVisible();
    await expect(page.locator('#registered-text')).toContainText('waiting for the Community Data');
    expect(db.rows.get('blount-county-data-library')?.editors).toEqual([newcomer.email]);

    // From the confirmation straight into editing it.
    await page.getByRole('link', { name: 'Edit details and editors' }).click();
    await expect(page).toHaveURL(/\/web\/librarian\/blount-county-data-library\/edit\/?$/);
    await expect(page.locator('#f-name')).toHaveValue('Blount County Data Library');

    await page.getByRole('link', { name: 'My libraries' }).first().click();
    await expect(page.locator('#library-list')).toContainText('Blount County Data Library');
  });

  test('an admin approves the new library from the dashboard', async ({ page, baseURL }) => {
    const db = seedDb();
    // As the register test leaves it: registered by the newcomer, not yet approved.
    db.rows.set('blount-county-data-library', {
      community: {
        slug: 'blount-county-data-library',
        name: 'Blount County Data Library',
        county_fips: '47009',
        approved: false,
      },
      editors: [newcomer.email],
    });
    await openPortal(page, baseURL!, users.admin, db);
    await page.goto('/web/librarian/');

    const row = page.locator('#pending-list li', { hasText: 'Blount County Data Library' });
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: 'Approve' }).click();
    await expect(page.locator('#portal-status')).toContainText(
      'Approved blount-county-data-library'
    );
    expect(db.rows.get('blount-county-data-library')?.community.approved).toBe(true);
  });

  test('a county that already has a library points to asking to join it', async ({
    page,
    baseURL,
  }) => {
    await page.context().addCookies([{ name: 'nf_jwt', value: fakeJwt(newcomer), url: baseURL! }]);
    await startBackend(page, seedDb(), everyone);
    await page.goto('/web/librarian/register/');

    await page.locator('#f-name').fill('Another Knox Library');
    await pickCounty(page, 'Knox Tennessee', /Knox County/);
    await page.getByRole('button', { name: 'Register library' }).click();

    const join = page.getByRole('link', { name: 'Ask to join Knox County Data Library' });
    await expect(join).toBeVisible();
    await join.click();
    await expect(page).toHaveURL(/\/web\/librarian\/join\/\?slug=knox-county/);
    await expect(page.locator('#join-title')).toHaveText('Ask to join Knox County Data Library');
  });
});

test.describe('someone asks to help with an existing library', () => {
  test("library's contact page, log in, ask to join, then see the request", async ({ page }) => {
    const db = seedDb();
    const { sent } = await startBackend(page, db, everyone);

    await page.goto('/web/communities/knox-county/contact/');
    await page.getByRole('link', { name: 'Ask to become a co-librarian' }).click();
    await expect(page).toHaveURL(/\/web\/librarian\/login\/\?next=/);
    await logIn(page, newcomer.email);

    await expect(page).toHaveURL(/\/web\/librarian\/join\/\?slug=knox-county/);
    await page
      .locator('#f-message')
      .fill('I run the Blount bike counts and can help with Knox too.');
    await page.getByRole('button', { name: 'Ask to join' }).click();

    await expect(page.locator('#sent-title')).toHaveText(
      'Request sent to Knox County Data Library'
    );
    expect(sent.some((email) => email.to.includes(users.editor.email))).toBe(true);

    await page.getByRole('link', { name: 'My libraries' }).first().click();
    await expect(page.locator('#my-requests')).toContainText('Knox County Data Library');
  });
});

test.describe('a librarian looks after their library', () => {
  test('dashboard, edit, save a new description and add an editor', async ({ page, baseURL }) => {
    const db = seedDb();
    await openPortal(page, baseURL!, users.editor, db);
    await serveNetlifyRewrites(page, baseURL!);
    await page.goto('/web/librarian/');

    const knox = page.locator('#library-list li', { hasText: 'Knox County Data Library' });
    await knox.getByRole('link', { name: 'Edit' }).click();
    await expect(page).toHaveURL(/\/web\/librarian\/knox-county\/edit\/?$/);
    await expect(page.locator('#f-name')).toHaveValue('Knox County Data Library');

    await page.locator('#f-description').fill('Local data for Knox County classrooms.');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.locator('#portal-status')).toContainText('Saved.');
    expect(db.rows.get('knox-county')?.community.description).toBe(
      'Local data for Knox County classrooms.'
    );

    await page.locator('#f-new-editor').fill('teacher@knoxschools.org');
    await page.getByRole('button', { name: 'Add editor' }).click();
    await expect(page.locator('#editor-list')).toContainText('teacher@knoxschools.org');
    expect(db.rows.get('knox-county')?.editors).toContain('teacher@knoxschools.org');
  });
});
