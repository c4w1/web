/**
 * Pure helpers for the shapes in Netlify Database (see docs/technical/geo-shapes-db.md):
 * turning the committed TopoJSON and the catalog export into table rows, and reading
 * a map search request and its result.
 *
 * No database or network access here, so the build scripts, the geo-search function
 * and the tests share the same rules.
 */

import { feature } from 'topojson-client';

/** The levels geo_shapes holds (nation has no shape: it overlaps everything). */
export const SHAPE_LEVELS = ['state', 'county', 'place', 'tract', 'zip'];

const GEOID_PATTERN = {
  nation: /^US$/,
  state: /^\d{2}$/,
  county: /^\d{5}$/,
  place: /^\d{7}$/,
  tract: /^\d{11}$/,
  zip: /^\d{5}$/,
};

const DATASET_ID = /^[a-z0-9][a-z0-9_-]*$/;

/** Polygon or MultiPolygon GeoJSON geometry, or null for anything else. */
export function polygonal(geometry) {
  if (!geometry || typeof geometry !== 'object') return null;
  if (geometry.type === 'Polygon' && Array.isArray(geometry.coordinates)) return geometry;
  if (geometry.type === 'MultiPolygon' && Array.isArray(geometry.coordinates)) return geometry;
  return null;
}

/**
 * State and county rows from the committed boundaries TopoJSON
 * (public/geo/boundaries/us-<vintage>-<resolution>.topo.json, objects "states" and "counties").
 *
 * @returns {{ level: string, geoid: string, name: string, state_fips: string, geometry: object }[]}
 */
export function topoShapes(topo) {
  const rows = [];
  for (const [object, level] of [
    ['states', 'state'],
    ['counties', 'county'],
  ]) {
    if (!topo?.objects?.[object]) throw new Error(`The boundaries file has no "${object}" object.`);
    const collection = feature(topo, topo.objects[object]);
    for (const f of collection.features) {
      const geoid = String(f.id ?? '');
      const geometry = polygonal(f.geometry);
      if (!GEOID_PATTERN[level].test(geoid) || !geometry) continue;
      const name = level === 'county' && f.properties?.state ? `${f.properties.name}, ${f.properties.state}` : f.properties?.name;
      rows.push({ level, geoid, name: String(name ?? geoid), state_fips: geoid.slice(0, 2), geometry });
    }
  }
  return rows;
}

/**
 * dataset_coverage rows from catalog sources ({ id, coverage }), skipping entries
 * whose code doesn't fit its level. Place, tract and ZIP entries keep their counties.
 */
export function coverageRows(sources) {
  const rows = [];
  const seen = new Set();
  for (const source of sources ?? []) {
    const id = String(source?.id ?? '');
    if (!DATASET_ID.test(id)) continue;
    for (const entry of Array.isArray(source.coverage) ? source.coverage : []) {
      const level = String(entry?.level ?? '');
      const geoid = String(entry?.geoid ?? '');
      if (!GEOID_PATTERN[level]?.test(geoid)) continue;
      const key = `${id}|${level}|${geoid}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const counties = ['place', 'tract', 'zip'].includes(level)
        ? (Array.isArray(entry.counties) ? entry.counties : []).map(String).filter((c) => /^\d{5}$/.test(c))
        : [];
      rows.push({ dataset_id: id, level, geoid, counties });
    }
  }
  return rows;
}

/**
 * A dataset's own shape from a GeoJSON file: a Feature, FeatureCollection or bare
 * geometry, all polygons. Returns one MultiPolygon, or throws with what is wrong.
 */
export function datasetShape(geojson) {
  const geometries = [];
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'FeatureCollection') return (node.features ?? []).forEach(visit);
    if (node.type === 'Feature') return visit(node.geometry);
    if (node.type === 'GeometryCollection') return (node.geometries ?? []).forEach(visit);
    const geometry = polygonal(node);
    if (!geometry) throw new Error(`only polygons can be a coverage shape, not ${node.type ?? 'nothing'}`);
    geometries.push(geometry);
  };
  visit(geojson);
  if (geometries.length === 0) throw new Error('the file has no polygons');
  return {
    type: 'MultiPolygon',
    coordinates: geometries.flatMap((g) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates)),
  };
}

/** "west,south,east,north" (the ?box= the catalog page uses) -> numbers, or null. */
export function parseBoxParam(text) {
  const parts = String(text ?? '').split(',').map((part) => part.trim());
  if (parts.length !== 4 || parts.some((part) => part === '')) return null;
  const [west, south, east, north] = parts.map(Number);
  if (![west, south, east, north].every(Number.isFinite)) return null;
  if (west >= east || south >= north) return null;
  // Longitudes run past -180 because the map shifts the Aleutians west of it.
  if (west < -360 || east > 360 || south < -90 || north > 90) return null;
  return { west, south, east, north };
}

/** "county:47093" -> { level, geoid }, or null. */
export function parseAreaParam(text) {
  const match = /^([a-z]+):(\w+)$/.exec(String(text ?? '').trim());
  if (!match) return null;
  const [, level, geoid] = match;
  if (!SHAPE_LEVELS.includes(level) || !GEOID_PATTERN[level].test(geoid)) return null;
  return { level, geoid };
}

/**
 * match_datasets() rows -> the JSON the catalog page reads. Every dataset the database
 * can place is in `known`; the page uses county codes for the rest.
 */
export function matchResult(rows) {
  const sorted = [...rows].sort((a, b) => String(a.dataset_id).localeCompare(String(b.dataset_id)));
  const ids = (keep) => sorted.filter(keep).map((r) => String(r.dataset_id));
  return {
    known: ids(() => true),
    overlap: ids((r) => r.overlap === true),
    within: ids((r) => r.inside === true),
    approximate: ids((r) => r.exact !== true),
  };
}
