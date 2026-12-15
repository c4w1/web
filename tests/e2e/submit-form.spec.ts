import { expect, test } from '@playwright/test';
import { onNetlify, path, submitForms } from './support/site';

test.describe('Suggest a data resource form', () => {
  test('blocks an empty submission and stays on the page', async ({ page }) => {
    await page.goto(path('/submit/'));
    const form = page.locator('#submit-form');
    await form.locator('button[type="submit"]').first().click();
    await expect(page).toHaveURL(/\/submit\/?$/);
    expect(await form.evaluate((f: HTMLFormElement) => f.checkValidity())).toBe(false);
  });

  test('is set up for Netlify Forms', async ({ page }) => {
    await page.goto(path('/submit/'));
    const form = page.locator('form[name="resource-submission"]');
    await expect(form).toHaveAttribute('method', /post/i);
    await expect(form.locator('input[name="form-name"]')).toHaveValue('resource-submission');
  });

  // The deployed form once returned a 404 after Submit. This posts to the form's own
  // action the way a browser would. The honeypot field is filled, so Netlify should
  // file the entry as spam rather than as a real suggestion.
  test('posting the form does not 404 on Netlify', async ({ page }) => {
    test.skip(!onNetlify, 'Needs a deployed copy (set E2E_BASE_URL)');
    test.skip(!submitForms, 'Sends a real form post (set E2E_SUBMIT_FORMS=1)');

    await page.goto(path('/submit/'));
    const action = await page.locator('#submit-form').getAttribute('action');
    expect(action, 'form action').toBeTruthy();

    const response = await page.request.post(action!, {
      form: {
        'form-name': 'resource-submission',
        'bot-field': 'e2e test, please ignore',
        title: 'E2E test submission',
        description: 'Automated end-to-end test of the suggestion form. Please ignore.',
        url: 'https://example.org/e2e-test.csv',
      },
      maxRedirects: 0,
    });
    expect(response.status(), `POST ${action}`).not.toBe(404);
    expect(response.status()).toBeLessThan(400);
  });
});
