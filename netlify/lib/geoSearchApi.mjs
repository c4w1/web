/**
 * Map search API (served by netlify/functions/geo-search.mjs): which catalog datasets
 * overlap, or lie inside, a drawn box or a Census area, matched by real shapes in
 * Netlify Database (PostGIS). Public and read-only; no login.
 *
 *   GET /api/geo/search?box=west,south,east,north
 *   GET /api/geo/search?area=county:47093        (state, county, place, tract or zip)
 *
 * Answer: { known, overlap, within, approximate } lists of dataset ids (see
 * src/lib/geo/geoShapes.mjs matchResult). The catalog page uses `known` to decide which
 * datasets it can match by shape; for the rest it keeps matching by county codes.
 */

import { matchResult, parseAreaParam, parseBoxParam } from '../../src/lib/geo/geoShapes.mjs';
import { isMissingSchema } from './geoDb.mjs';

function json(status, payload, cache = 'no-store') {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cache },
  });
}

/**
 * @param {object} deps
 * @param {(() => ReturnType<typeof import('./geoDb.mjs').createGeoDb>) | null} deps.db
 *   null when the site has no database configured.
 */
export function createGeoSearchHandler({ db: openDb }) {
  return async function handle(request) {
    if (request.method !== 'GET') return json(405, { error: 'Method not allowed' });
    if (!openDb) return json(503, { error: 'Shape search is not set up on this site (no database).' });
    const params = new URL(request.url).searchParams;
    const boxText = params.get('box');
    const areaText = params.get('area');
    if ((boxText === null) === (areaText === null)) return json(400, { error: 'Give either box=west,south,east,north or area=level:code.' });

    try {
      const geoDb = openDb();
      if (boxText !== null) {
        const box = parseBoxParam(boxText);
        if (!box) return json(400, { error: 'box must be west,south,east,north in degrees, west before east and south before north.' });
        // Results change only when a build or a seed run changes the tables.
        return json(200, { box, ...matchResult(await geoDb.matchBox(box)) }, 'public, max-age=300');
      }
      const area = parseAreaParam(areaText);
      if (!area) return json(400, { error: 'area must be level:code, e.g. county:47093.' });
      const found = await geoDb.matchArea(area);
      if (!found) return json(404, { error: `No shape is loaded for ${area.level} ${area.geoid}.` });
      return json(200, { area: { ...area, name: found.name }, ...matchResult(found.rows) }, 'public, max-age=300');
    } catch (err) {
      if (isMissingSchema(err)) return json(503, { error: 'Shape search is not set up yet (the database tables are missing).' });
      console.error('geo-search error:', err);
      return json(502, { error: 'Shape search failed. Please try again in a minute.' });
    }
  };
}
