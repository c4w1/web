import { expect, test } from '@playwright/test';
import { KNOWN_LIBRARY, path } from './support/site';

test('library search filters the list and keeps the search in the address', async ({ page }) => {
  await page.goto(path('/libraries/'));
  const search = page.locator('#library-q');

  await expect(page.locator('#library-list .library-item').first()).toBeVisible();

  await search.fill('knox');
  await expect(page.locator('#library-list .library-item:visible')).not.toHaveCount(0);
  await expect(page).toHaveURL(/[?&]q=knox/);

  await search.fill('zzzz no such place');
  await expect(page.locator('#library-list .library-item:visible')).toHaveCount(0);
  await expect(page.locator('#library-no-match')).toBeVisible();
});

test('a library in the list opens its page', async ({ page }) => {
  await page.goto(path('/libraries/'));
  await page.locator('#library-list a.library-name').first().click();
  await expect(page).toHaveURL(new RegExp(`/communities/${KNOWN_LIBRARY}/`));
  await expect(page.locator('h1').first()).toBeVisible();
});
