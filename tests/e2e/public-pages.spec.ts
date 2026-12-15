import { expect, test } from '@playwright/test';
import { KNOWN_LIBRARY, path } from './support/site';

// Each public page opens without an error and shows its heading.
const pages: Array<[string, RegExp]> = [
  ['/', /Community Data Libraries/],
  ['/libraries/', /Find a community library/],
  ['/create-community-library/', /Create a community library/],
  ['/data-resources/', /Find the right path for data work/],
  ['/complete-catalog/', /Complete Catalog/],
  ['/maps/', /Coverage Map/],
  ['/submit/', /Submit a Dataset/],
  [`/communities/${KNOWN_LIBRARY}/`, /.+/],
  [`/communities/${KNOWN_LIBRARY}/catalog/`, /Data for/],
];

for (const [url, heading] of pages) {
  test(`${url} loads`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));

    const response = await page.goto(path(url));
    expect(response?.status(), `status for ${url}`).toBeLessThan(400);
    await expect(page.locator('h1').first()).toHaveText(heading);
    expect(errors, `script errors on ${url}`).toEqual([]);
  });
}

test('an unknown page shows the 404 page', async ({ page }) => {
  const response = await page.goto(path('/this-page-does-not-exist/'));
  expect(response?.status()).toBe(404);
  await expect(page.locator('h1').first()).toHaveText('404');
});
