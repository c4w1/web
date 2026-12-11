import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createGeoSearchHandler } from '../netlify/lib/geoSearchApi.mjs';
import geoSearch, { config } from '../netlify/functions/geo-search.mjs';

const rows = [
  { dataset_id: 'national', overlap: true, inside: false, exact: true },
  { dataset_id: 'knox', overlap: true, inside: true, exact: true },
  { dataset_id: 'memphis', overlap: false, inside: false, exact: true },
];

function fakeDb(overrides: Record<string, unknown> = {}) {
  const calls: unknown[] = [];
  const db = {
    async matchBox(box: unknown) {
      calls.push(['box', box]);
      return rows;
    },
    async matchArea(area: { geoid: string }) {
      calls.push(['area', area]);
      return area.geoid === '47093' ? { name: 'Knox County, TN', rows } : null;
    },
    ...overrides,
  };
  return { open: () => db, calls };
}

const get = (query: string, method = 'GET') => new Request(`https://cdl.example/api/geo/search${query}`, { method });

test('a box answers with dataset ids matched by shape', async () => {
  const { open, calls } = fakeDb();
  const res = await createGeoSearchHandler({ db: open })(get('?box=-84.3,35.75,-83.6,36.2'));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Cache-Control'), 'public, max-age=300');
  assert.deepEqual(await res.json(), {
    box: { west: -84.3, south: 35.75, east: -83.6, north: 36.2 },
    known: ['knox', 'memphis', 'national'],
    overlap: ['knox', 'national'],
    within: ['knox'],
    approximate: [],
  });
  assert.deepEqual(calls, [['box', { west: -84.3, south: 35.75, east: -83.6, north: 36.2 }]]);
});

test('an area answers with its name, and 404 when no shape is loaded', async () => {
  const { open } = fakeDb();
  const handle = createGeoSearchHandler({ db: open });
  const ok = await handle(get('?area=county:47093'));
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.deepEqual(body.area, { level: 'county', geoid: '47093', name: 'Knox County, TN' });
  assert.deepEqual(body.within, ['knox']);
  assert.equal((await handle(get('?area=county:47157'))).status, 404);
});

test('bad requests get 400 or 405 before the database is touched', async () => {
  const { open, calls } = fakeDb();
  const handle = createGeoSearchHandler({ db: open });
  for (const query of ['', '?box=1,2,3', '?area=nation:US', '?box=0,0,1,1&area=county:47093']) {
    assert.equal((await handle(get(query))).status, 400, query);
  }
  assert.equal((await handle(get('?box=0,0,1,1', 'POST'))).status, 405);
  assert.deepEqual(calls, []);
});

test('no database, missing tables and other errors each say so', async () => {
  assert.equal((await createGeoSearchHandler({ db: null })(get('?box=0,0,1,1'))).status, 503);
  const missing = fakeDb({
    async matchBox() {
      throw Object.assign(new Error('relation "dataset_footprints" does not exist'), { code: '42P01' });
    },
  });
  assert.equal((await createGeoSearchHandler({ db: missing.open })(get('?box=0,0,1,1'))).status, 503);
  const broken = fakeDb({
    async matchBox() {
      throw new Error('connection reset');
    },
  });
  const origError = console.error;
  console.error = () => {};
  try {
    assert.equal((await createGeoSearchHandler({ db: broken.open })(get('?box=0,0,1,1'))).status, 502);
  } finally {
    console.error = origError;
  }
});

test('the function is served at /api/geo/search', () => {
  assert.equal(config.path, '/api/geo/search');
  assert.equal(typeof geoSearch, 'function');
});
