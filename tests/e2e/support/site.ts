/** Settings for the browser tests of the public pages. */

/** True when the tests run against a deployed copy (E2E_BASE_URL is set). */
export const onNetlify = !!process.env.E2E_BASE_URL;

/**
 * True only when real form posts are allowed (E2E_SUBMIT_FORMS=1).
 * Off by default so a test run never adds entries to Netlify Forms.
 */
export const submitForms = process.env.E2E_SUBMIT_FORMS === '1';

/** Every page lives under /web/ (astro.config.mjs base; netlify.toml rewrites it). */
export const path = (p: string) => `/web${p.startsWith('/') ? p : `/${p}`}`;

/** A library that exists in src/content/communities. */
export const KNOWN_LIBRARY = 'knox-county';
