import { expect, test } from '@playwright/test';
import { onNetlify } from './support/site';

// Checks that each Netlify Function is deployed and routed. These only read:
// a request without a session or body is turned away, which is fine, as long
// as the route exists (anything but a 404).
test.describe('Netlify Functions are routed', () => {
  test.skip(!onNetlify, 'Needs a deployed copy (set E2E_BASE_URL)');

  const routes = ['/api/librarian/libraries', '/api/library-contact', '/.netlify/functions/auth-me'];

  for (const route of routes) {
    test(`${route} exists`, async ({ request }) => {
      const response = await request.get(route, { maxRedirects: 0 });
      expect(response.status(), `GET ${route}`).not.toBe(404);
    });
  }
});
