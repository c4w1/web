/**
 * Netlify Function: map search by shape (/api/geo/search).
 *
 * Matches a drawn box, or a state, county, city, tract or ZCTA, against each catalog
 * dataset's footprint in Netlify Database (PostGIS). Public and read-only. Routes:
 * netlify/lib/geoSearchApi.mjs; tables and how they are filled:
 * docs/technical/geo-shapes-db.md.
 *
 * NETLIFY_DB_URL is provided by Netlify when the site has a database.
 */

import { getDatabase } from '@netlify/database';
import { createGeoDb } from '../lib/geoDb.mjs';
import { createGeoSearchHandler } from '../lib/geoSearchApi.mjs';

let db = null;
function openDb() {
  db ??= createGeoDb(getDatabase().pool);
  return db;
}

export default async (request) => createGeoSearchHandler({ db: process.env.NETLIFY_DB_URL ? openDb : null })(request);

export const config = {
  path: '/api/geo/search',
};
