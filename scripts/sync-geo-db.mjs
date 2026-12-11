/**
 * Keep the map search's shapes in Netlify Database in step with the catalog
 * (docs/technical/geo-shapes-db.md). Runs in prebuild, after sync:catalog.
 *
 *   1. Loads state and county shapes from the committed boundaries TopoJSON, if the
 *      database doesn't have them all yet (the first build after the migrations ran,
 *      or a new vintage).
 *   2. Replaces dataset_coverage with the catalog's coverage codes, and dataset_shapes
 *      with the backend's data/shapes/<dataset id>.geojson files.
 *   3. Refreshes dataset_footprints.
 *
 * Without NETLIFY_DB_URL (local builds, CI, GitHub Pages) it does nothing. A failure
 * only warns: the catalog page then matches drawn boxes by county codes, as before.
 * City, tract and ZCTA shapes are loaded by hand: npm run db:seed:shapes.
 *
 * Usage:
 *   npm run sync:geo-db
 *   npm run sync:geo-db -- --connection postgres://...   # a database other than NETLIFY_DB_URL
 */

import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { coverageRows, datasetShape, topoShapes } from '../src/lib/geo/geoShapes.mjs';
import { createGeoDb, isMissingSchema } from '../netlify/lib/geoDb.mjs';
import { getCanonicalBackendRoot, webRootPath } from './backend-paths.mjs';
import { loadCatalogSources } from './sync-catalog-from-backend.mjs';

const vocabularyPath = path.join(webRootPath, 'src/data/geo-vocabulary.json');

/** The committed boundaries file named by the vocabulary's vintage and resolution. */
export async function loadBaseShapes() {
  const vocabulary = JSON.parse(await readFile(vocabularyPath, 'utf8'));
  const file = path.join(webRootPath, `public/geo/boundaries/us-${vocabulary.vintage}-${vocabulary.resolution}.topo.json`);
  const shapes = topoShapes(JSON.parse(await readFile(file, 'utf8')));
  return { shapes, vintage: vocabulary.vintage, resolution: vocabulary.resolution, file };
}

/**
 * Dataset shapes from the first data/shapes folder that exists: the canonical backend,
 * then the web repo's backend mirror. File name = dataset id.
 */
export async function loadDatasetShapes(dirs = [path.join(getCanonicalBackendRoot(), 'data/shapes'), path.join(webRootPath, 'backend/data/shapes')]) {
  for (const dir of dirs) {
    let names;
    try {
      names = (await readdir(dir)).filter((name) => name.endsWith('.geojson')).sort();
    } catch {
      continue;
    }
    const shapes = [];
    for (const name of names) {
      const dataset_id = name.slice(0, -'.geojson'.length);
      try {
        shapes.push({ dataset_id, source: `data/shapes/${name}`, geometry: datasetShape(JSON.parse(await readFile(path.join(dir, name), 'utf8'))) });
      } catch (err) {
        throw new Error(`${path.join(dir, name)}: ${err.message}`);
      }
    }
    return { shapes, dir };
  }
  return { shapes: [], dir: null };
}

/** Do the sync against an open geoDb; returns a summary line. */
export async function syncGeoDb(geoDb, { sources, base, datasetShapes }) {
  const counts = await geoDb.shapeCounts();
  const want = { state: 0, county: 0 };
  for (const s of base.shapes) want[s.level] += 1;
  let loaded = 0;
  if ((counts.state ?? 0) < want.state || (counts.county ?? 0) < want.county) {
    loaded = await geoDb.upsertShapes(base.shapes, { vintage: base.vintage, resolution: base.resolution });
  }
  const coverage = coverageRows(sources);
  const ids = new Set(sources.map((s) => s.id));
  const unknown = datasetShapes.filter((s) => !ids.has(s.dataset_id)).map((s) => s.dataset_id);
  if (unknown.length > 0) throw new Error(`Shapes for datasets not in the catalog: ${unknown.join(', ')}`);
  const result = await geoDb.replaceCatalog(coverage, datasetShapes);
  return (
    `${loaded > 0 ? `loaded ${loaded} state and county shapes; ` : ''}` +
    `${result.coverage} coverage codes for ${ids.size} datasets, ${result.shapes} dataset shape(s)`
  );
}

function warn(lines) {
  const bar = '='.repeat(78);
  console.warn([bar, ...lines.map((line) => `WARNING: ${line}`), bar].join('\n'));
}

async function main() {
  const { values } = parseArgs({ options: { connection: { type: 'string' } } });
  const connectionString = values.connection ?? process.env.NETLIFY_DB_URL;
  if (!connectionString) {
    console.log('sync:geo-db: no NETLIFY_DB_URL, so map search shapes were not synced (fine for local and CI builds).');
    return;
  }
  const { getDatabase } = await import('@netlify/database');
  const { pool } = getDatabase({ connectionString });
  try {
    const [{ sources }, base, { shapes: datasetShapes }] = await Promise.all([loadCatalogSources(), loadBaseShapes(), loadDatasetShapes()]);
    console.log(`sync:geo-db: ${await syncGeoDb(createGeoDb(pool), { sources, base, datasetShapes })}.`);
  } catch (err) {
    if (isMissingSchema(err)) {
      warn([
        'Netlify Database has no map search tables yet (migrations run when a deploy is',
        'published, after this build). The next build syncs them. Until then the catalog',
        'matches drawn boxes by county codes.',
      ]);
    } else {
      warn([`Could not sync map search shapes to Netlify Database: ${err.message ?? err}`, 'The catalog matches drawn boxes by county codes until a build syncs them.']);
    }
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.message ?? err);
    process.exit(1);
  });
}
