/**
 * Map search against a real Postgres with PostGIS. Skipped unless GEO_TEST_DATABASE_URL
 * points at a throwaway database
 * (its name must contain "test"; the test wipes it), e.g.
 *
 *   createdb geo_test && GEO_TEST_DATABASE_URL=postgres://localhost/geo_test npm run test:functions
 *
 * It applies every migration, syncs the real boundaries and a small catalog, then checks
 * what a few boxes match.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

import { createGeoDb } from '../lib/geoDb.mjs';
import { loadBaseShapes, syncGeoDb } from '../../scripts/sync-geo-db.mjs';
import { matchResult } from '../../src/lib/geo/geoShapes.mjs';

const url = process.env.GEO_TEST_DATABASE_URL;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const KNOX_BOX = { west: -84.3, south: 35.75, east: -83.6, north: 36.2 };
const square = (w, s, e, n) => ({ type: 'MultiPolygon', coordinates: [[[[w, s], [e, s], [e, n], [w, n], [w, s]]]] });

const sources = [
  { id: 'national-data', coverage: [{ level: 'nation', geoid: 'US' }] },
  { id: 'tn-data', coverage: [{ level: 'state', geoid: '47' }] },
  { id: 'knox-data', coverage: [{ level: 'county', geoid: '47093' }] },
  { id: 'shelby-data', coverage: [{ level: 'county', geoid: '47157' }] },
  // A place with no shape loaded: matched by its county, so approximate.
  { id: 'knoxville-data', coverage: [{ level: 'place', geoid: '4740000', counties: ['47093'] }] },
  // Its own shape, smaller than a county (downtown Knoxville), overrides its county code.
  { id: 'downtown-data', coverage: [{ level: 'county', geoid: '47093' }] },
];
const datasetShapes = [{ dataset_id: 'downtown-data', geometry: square(-83.93, 35.95, -83.9, 35.98), source: 'test' }];

test('map search by shape in PostGIS', { skip: !url && 'set GEO_TEST_DATABASE_URL to run' }, async (t) => {
  const pool = new pg.Pool({ connectionString: url });
  t.after(() => pool.end());
  // The test wipes the database, so it only runs on one whose name says it is for tests.
  const { rows: [{ db }] } = await pool.query('SELECT current_database() AS db');
  assert.match(db, /test/, `refusing to wipe database "${db}": its name must contain "test"`);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  const dir = path.join(root, 'netlify/database/migrations');
  for (const name of (await readdir(dir)).sort()) {
    await pool.query(await readFile(path.join(dir, name, 'migration.sql'), 'utf8'));
  }

  const geoDb = createGeoDb(pool);
  const summary = await syncGeoDb(geoDb, { sources, base: await loadBaseShapes(), datasetShapes });
  assert.match(summary, /loaded 3195 state and county shapes/);
  // A second sync leaves the base shapes alone.
  assert.doesNotMatch(await syncGeoDb(geoDb, { sources, base: await loadBaseShapes(), datasetShapes }), /loaded/);

  const knox = matchResult(await geoDb.matchBox(KNOX_BOX));
  assert.deepEqual(knox.overlap, ['downtown-data', 'knox-data', 'knoxville-data', 'national-data', 'tn-data']);
  assert.deepEqual(knox.within, ['downtown-data', 'knox-data', 'knoxville-data']);
  assert.deepEqual(knox.approximate, ['knoxville-data']);

  // A box over west Knoxville touches Knox County but misses downtown's own shape.
  const west = matchResult(await geoDb.matchBox({ west: -84.2, south: 35.85, east: -84.05, north: 35.95 }));
  assert.ok(west.overlap.includes('knox-data'));
  assert.ok(!west.overlap.includes('downtown-data'));
  assert.deepEqual(west.within, []);

  const area = await geoDb.matchArea({ level: 'county', geoid: '47093' });
  assert.equal(area?.name, 'Knox County, TN');
  assert.deepEqual(matchResult(area.rows).within, ['downtown-data', 'knox-data', 'knoxville-data']);
  assert.equal(await geoDb.matchArea({ level: 'place', geoid: '4740000' }), null);

  // A dataset dropped from the catalog drops out of the search.
  await syncGeoDb(geoDb, { sources: sources.filter((s) => s.id !== 'shelby-data'), base: await loadBaseShapes(), datasetShapes: [] });
  const known = matchResult(await geoDb.matchBox(KNOX_BOX)).known;
  assert.ok(!known.includes('shelby-data'));
  assert.ok(known.includes('downtown-data'));
});
