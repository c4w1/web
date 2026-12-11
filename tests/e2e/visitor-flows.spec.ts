import { expect, test } from '@playwright/test';

/**
 * The basic paths a visitor takes through the public site, start to finish, the way a
 * person clicks through them. Each test starts on the home page or a page a visitor
 * would land on, not at the page under test. See docs/technical/user-flows.md.
 */

test.describe('a visitor finds data in the complete catalog', () => {
  test('home, catalog, search, then the data preview for one dataset', async ({ page }) => {
    await page.goto('/web/');
    await page.getByRole('link', { name: 'Explore the data catalog' }).click();
    await expect(page).toHaveURL(/\/web\/complete-catalog\/?/);
    await expect(page.getByRole('heading', { level: 1, name: 'Complete Catalog' })).toBeVisible();

    const search = page.getByRole('searchbox', { name: 'Search the catalog' });
    await search.fill('Property Assessor');
    await search.press('Enter');

    const match = page.locator('a.preview-link', { hasText: 'Knox County Property Assessor Data' });
    await expect(match).toBeVisible();
    await expect(
      page.locator('a.preview-link', { hasText: 'NaNDA: Weather by County' })
    ).toBeHidden();

    await match.click();
    await expect(page).toHaveURL(/\/web\/data-preview\/?\?source=/);
    // The card's audience is filled in by the page's script, never left as the placeholder.
    expect(page.url()).not.toContain('AUDIENCE_PLACEHOLDER');
    await expect(page.locator('#source-title')).toHaveText('Knox County Property Assessor Data');
    await expect(page.getByRole('link', { name: /Complete Catalog/ }).first()).toBeVisible();
  });
});

test.describe('a visitor uses their community library', () => {
  test('find the library, choose a role, browse its catalog and switch roles', async ({ page }) => {
    await page.goto('/web/');
    await page.locator('footer').getByRole('link', { name: 'Find a Community Library' }).click();
    await expect(page).toHaveURL(/\/web\/libraries\/?/);

    await page.locator('#library-q').fill('Knoxville');
    const knox = page.getByRole('link', { name: 'Knox County Data Library' });
    await expect(knox).toBeVisible();
    await knox.click();

    await expect(page).toHaveURL(/\/web\/communities\/knox-county\/?$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Knox County, TN Community Data Library' })
    ).toBeVisible();

    // "I am a..." : the three role cards.
    await expect(page.locator('a.role-panel')).toHaveCount(3);
    await page.locator('a.role-panel[data-audience="teacher"]').click();
    await expect(page).toHaveURL(/\/communities\/knox-county\/catalog\/\?audience=teacher/);

    const teacher = page.locator('.view-btn[data-audience="teacher"]');
    const student = page.locator('.view-btn[data-audience="student"]');
    await expect(teacher).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.dataset-card').first()).toBeVisible();

    await student.click();
    await expect(student).toHaveAttribute('aria-pressed', 'true');
    await expect(teacher).toHaveAttribute('aria-pressed', 'false');
    // Every card left showing is one marked for students.
    const shown = page.locator('.dataset-card:visible');
    await expect(shown.first()).toBeVisible();
    for (const audiences of await shown.evaluateAll((cards) =>
      cards.map((c) => (c as HTMLElement).dataset.audiences ?? '')
    )) {
      expect(audiences.split(' ')).toContain('student');
    }
  });

  test('open a dataset from the community catalog', async ({ page }) => {
    await page.goto('/web/communities/knox-county/catalog/?audience=community');
    const first = page.locator('.dataset-card:visible a.detail-link').first();
    const title = (await first.innerText()).trim();
    await first.click();
    await expect(page).toHaveURL(/\/web\/data-preview\/?\?source=.*community=knox-county/);
    await expect(page.locator('#source-title')).toHaveText(title);
  });

  test('a visitor who wants to help finds the co-librarian link', async ({ page }) => {
    await page.goto('/web/communities/knox-county/');
    await page.getByRole('link', { name: 'Contact the Librarian' }).first().click();
    await expect(page).toHaveURL(/\/communities\/knox-county\/contact\/?/);
    const join = page.getByRole('link', { name: 'Ask to become a co-librarian' });
    await expect(join).toHaveAttribute('href', /\/librarian\/join\/\?slug=knox-county/);
  });
});

test.describe('a visitor suggests a dataset', () => {
  /** Netlify Forms takes the POST in production; here we answer it the way Netlify does. */
  async function catchSubmission(page: import('@playwright/test').Page) {
    const posted: string[] = [];
    await page.route('**/web/submit?submitted=true', async (route) => {
      if (route.request().method() === 'POST') {
        posted.push(route.request().postData() ?? '');
        return route.continue({ method: 'GET', postData: undefined });
      }
      return route.continue();
    });
    return posted;
  }

  async function fillRequired(page: import('@playwright/test').Page, level: string) {
    await page.locator('#title').fill('Knox County Bike Counts');
    await page.locator('#description').fill('Hourly bike counts at six greenway counters.');
    await page.locator('#url').fill('https://example.org/bike-counts.csv');
    await page.getByRole('radio', { name: level }).check();
    await page.locator('#category').selectOption('dataset');
  }

  test('from the home page, fill in the form and see the thank-you', async ({ page }) => {
    const posted = await catchSubmission(page);
    await page.goto('/web/');
    await page.getByRole('link', { name: 'Suggest a dataset' }).first().click();
    await expect(page).toHaveURL(/\/web\/submit\/?/);

    await fillRequired(page, 'County');
    await page.getByRole('button', { name: 'Submit Dataset' }).click();

    await expect(page.getByText('Submission received')).toBeVisible();
    expect(posted).toHaveLength(1);
    const form = new URLSearchParams(posted[0]);
    expect(form.get('form-name')).toBe('resource-submission');
    expect(form.get('title')).toBe('Knox County Bike Counts');
    expect(form.get('geography_level')).toBe('county');
  });

  test('a national-only dataset is stopped with a reason before it is sent', async ({ page }) => {
    const posted = await catchSubmission(page);
    await page.goto('/web/submit/');
    await fillRequired(page, 'National totals only (no state or local breakdown)');
    await page.getByRole('button', { name: 'Submit Dataset' }).click();

    await expect(page).toHaveURL(/\/web\/submit\/?$/);
    await expect(page.getByText('Submission received')).toHaveCount(0);
    expect(posted).toHaveLength(0);
  });
});
