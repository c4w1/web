/**
 * Load city and town (place), census tract and ZCTA (zip) shapes into Netlify Database
 * for the map search (docs/technical/geo-shapes-db.md). States and counties load by
 * themselves during the build (scripts/sync-geo-db.mjs); these smaller shapes are too
 * big to keep in the repo, so they come from the Census cartographic boundary files.
 *
 * By default it loads only the places, tracts and ZCTAs that dataset coverage names
 * (run the build's sync first, or `npm run sync:geo-db`). --state loads every place and
 * tract in a state, so a whole state can be searched at city or tract level.
 *
 * Usage:
 *   NETLIFY_DB_URL=postgres://... npm run db:seed:shapes
 *   npm run db:seed:shapes -- --connection postgres://... --level place --state 47
 *   npm run db:seed:shapes -- --from ~/Downloads/census     # zips downloaded by hand
 *   npm run db:seed:shapes -- --dry-run                     # list the files and codes only
 *
 * The production connection string is on the site's Data & Storage > Database page.
 * Re-running is safe: shapes are upserted by level and code.
 */

import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { polygonal } from '../src/lib/geo/geoShapes.mjs';
import { createGeoDb } from '../netlify/lib/geoDb.mjs';

export const VINTAGE = 2025;
export const RESOLUTION = '500k';
// ZCTAs are only drawn for decennial census years.
export const ZCTA_VINTAGE = 2020;

const GEOID_LENGTH = { place: 7, tract: 11, zip: 5 };

/** The Census zip for a level (and, for tracts, a state). */
export function censusZip(level, state = null) {
  if (level === 'place') return { name: `cb_${VINTAGE}_us_place_${RESOLUTION}.zip`, vintage: VINTAGE };
  if (level === 'tract') {
    if (!/^\d{2}$/.test(state ?? '')) throw new Error('Tract files are one per state.');
    return { name: `cb_${VINTAGE}_${state}_tract_${RESOLUTION}.zip`, vintage: VINTAGE };
  }
  if (level === 'zip') return { name: `cb_${ZCTA_VINTAGE}_us_zcta520_${RESOLUTION}.zip`, vintage: ZCTA_VINTAGE };
  throw new Error(`No Census file for level ${level}`);
}

export const censusUrl = ({ name, vintage }) => `https://www2.census.gov/geo/tiger/GENZ${vintage}/shp/${name}`;

/** Shift Alaska's Aleutians west of -180, as the committed county file does, so boxes drawn on the map line up. */
function shiftAleutians(geometry) {
  const shift = (coords) => (typeof coords[0] === 'number' ? (coords[0] > 0 ? [coords[0] - 360, coords[1]] : coords) : coords.map(shift));
  return { ...geometry, coordinates: shift(geometry.coordinates) };
}

/**
 * geo_shapes rows from a Census GeoJSON FeatureCollection (GEOID, NAMELSAD or NAME,
 * STUSPS, STATEFP properties), keeping only `keep` codes when given.
 */
export function censusShapes(collection, level, keep = null) {
  const rows = [];
  for (const f of collection?.features ?? []) {
    const p = f.properties ?? {};
    const geoid = String(p.GEOID ?? p.GEOID20 ?? p.ZCTA5CE20 ?? '');
    if (geoid.length !== GEOID_LENGTH[level] || !/^\d+$/.test(geoid)) continue;
    if (keep && !keep.has(geoid)) continue;
    let geometry = polygonal(f.geometry);
    if (!geometry) continue;
    const state = level === 'zip' ? null : String(p.STATEFP ?? geoid.slice(0, 2));
    if (state === '02') geometry = shiftAleutians(geometry);
    const label = level === 'zip' ? `ZIP ${geoid}` : String(p.NAMELSAD ?? p.NAME ?? geoid);
    const name = p.STUSPS && level !== 'zip' ? `${label}, ${p.STUSPS}` : label;
    rows.push({ level, geoid, name, state_fips: state, geometry });
  }
  return rows;
}

/** Read a shapefile zip into GeoJSON with mapshaper (WGS 84). */
async function readZip(workDir, zip) {
  const { default: mapshaper } = await import('mapshaper');
  const out = path.join(workDir, `${path.basename(zip, '.zip')}.geojson`);
  await mapshaper.runCommands(`-i "${zip}" -proj wgs84 -o format=geojson "${out}"`);
  return JSON.parse(await readFile(out, 'utf8'));
}

async function exists(file) {
  return stat(file).then(
    () => true,
    () => false
  );
}

async function fetchZip(file, workDir, from) {
  if (from) {
    const local = path.join(from, file.name);
    if (!(await exists(local))) throw new Error(`Not found: ${local}. Download ${censusUrl(file)} into ${from}.`);
    return local;
  }
  const dest = path.join(workDir, file.name);
  const response = await fetch(censusUrl(file), { signal: AbortSignal.timeout(300_000) });
  if (!response.ok) {
    throw new Error(`Download failed (HTTP ${response.status}): ${censusUrl(file)}. Download it by hand and re-run with --from <folder>.`);
  }
  await writeFile(dest, Buffer.from(await response.arrayBuffer()));
  return dest;
}

async function main() {
  const { values } = parseArgs({
    options: {
      connection: { type: 'string' },
      level: { type: 'string', multiple: true, default: [] },
      state: { type: 'string', multiple: true, default: [] },
      from: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
    },
  });
  const levels = values.level.length > 0 ? values.level.flatMap((l) => l.split(',')) : ['place', 'tract', 'zip'];
  for (const level of levels) if (!GEOID_LENGTH[level]) throw new Error(`--level must be place, tract or zip, not ${level}`);
  for (const state of values.state) if (!/^\d{2}$/.test(state)) throw new Error(`--state takes a 2-digit state FIPS code, e.g. 47, not ${state}`);

  const connectionString = values.connection ?? process.env.NETLIFY_DB_URL;
  if (!connectionString) throw new Error('Pass --connection or set NETLIFY_DB_URL.');
  const { getDatabase } = await import('@netlify/database');
  const { pool } = getDatabase({ connectionString });
  const geoDb = createGeoDb(pool);
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'cdl-shapes-'));
  try {
    for (const level of levels) {
      const wholeStates = level === 'zip' ? [] : values.state;
      const coded = new Set(await geoDb.coverageGeoids(level));
      // Codes to load: what coverage names, plus every code in the --state states.
      const keep = (geoid) => coded.has(geoid) || wholeStates.some((s) => geoid.startsWith(s));
      const states =
        level === 'tract' ? [...new Set([...[...coded].map((g) => g.slice(0, 2)), ...wholeStates])].sort() : [null];
      if (level !== 'tract' && coded.size === 0 && wholeStates.length === 0) {
        console.log(`${level}: no dataset coverage names one, nothing to load.`);
        continue;
      }
      for (const state of states) {
        if (level === 'tract' && !state) continue;
        const file = censusZip(level, state);
        if (values['dry-run']) {
          console.log(`${level}${state ? ` ${state}` : ''}: ${censusUrl(file)}`);
          continue;
        }
        const collection = await readZip(workDir, await fetchZip(file, workDir, values.from));
        const shapes = censusShapes(collection, level).filter((s) => keep(s.geoid));
        await geoDb.upsertShapes(shapes, { vintage: file.vintage, resolution: RESOLUTION });
        console.log(`${level}${state ? ` ${state}` : ''}: loaded ${shapes.length} shape(s) from ${file.name}.`);
      }
    }
    if (!values['dry-run']) {
      await geoDb.refreshFootprints();
      console.log('Refreshed dataset footprints.');
    }
  } finally {
    await rm(workDir, { recursive: true, force: true });
    await pool.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.message ?? err);
    process.exit(1);
  });
}
