/**
 * Pure logic for the complete catalog's map search: draw a box on the map, then list the
 * datasets whose coverage overlaps the box, or lies within it. This is data.gov's
 * draw-a-box filter, worked out from county shapes instead of each dataset's own shape:
 *
 *   1. countiesInBox finds the counties the box touches, and those it holds whole, from
 *      the county boundaries the /maps page already draws.
 *   2. coverageMatchesBox checks each dataset's coverage codes against those counties.
 *
 *   overlap (default): any coverage entry touches the box
 *     nation        -> yes, if the box touches any county
 *     state S       -> the box touches a county in S
 *     county C      -> the box touches C
 *     place, tract or ZIP -> the box touches a county it lies in
 *   within: every coverage entry lies inside the box
 *     nation        -> never
 *     state S       -> the box holds every county in S
 *     county C      -> the box holds all of C
 *     place, tract or ZIP -> the box touches every county it lies in. Without their own
 *                      shapes, a county is the closest we can get.
 *
 * A dataset with no coverage matches nothing once a box is drawn, as on data.gov.
 *
 * Coordinates are GeoJSON order, [longitude, latitude]. No Astro, Vite or Leaflet
 * imports, so it runs in the browser bundle and under Node's test runner
 * (see tests/boxSearch.test.ts).
 */

import { entryCounties, type CoverageEntry } from './communityFilter.ts';
import type { PlaceScope } from './placeSearch.ts';

export interface Box {
  west: number;
  south: number;
  east: number;
  north: number;
}

type Position = number[];
export type CountyGeometry =
  | { type: 'Polygon'; coordinates: Position[][] }
  | { type: 'MultiPolygon'; coordinates: Position[][][] };

export interface CountyShape {
  /** 5-digit county FIPS. */
  geoid: string;
  /** e.g. "Knox County, TN". */
  label: string;
  geometry: CountyGeometry | null;
}

export interface BoxArea {
  box: Box;
  /** Counties the box touches, nearest the box's center first. */
  touched: Set<string>;
  /** Counties the box holds whole. */
  inside: Set<string>;
  /** States with at least one county the box touches. */
  statesTouched: Set<string>;
  /** States whose every county the box holds whole. */
  statesInside: Set<string>;
  /** Short name for the chip, e.g. "Knox County, TN and 4 more counties". */
  label: string;
  /** Datasets matched by shape in the database, when that search answered. */
  shapes?: ShapeMatches | null;
}

/** What /api/geo/search returns for a box: dataset ids, matched by their shapes. */
export interface ShapeMatches {
  /** Datasets the database can place; any other dataset falls back to county codes. */
  known: Set<string>;
  /** Datasets whose area overlaps the box (national data always does). */
  overlap: Set<string>;
  /** Datasets whose area lies wholly inside the box. */
  within: Set<string>;
}

/** The box two corners make, whichever way they were dragged. */
export function boxFromCorners(a: [number, number], b: [number, number]): Box {
  return {
    west: Math.min(a[0], b[0]),
    south: Math.min(a[1], b[1]),
    east: Math.max(a[0], b[0]),
    north: Math.max(a[1], b[1]),
  };
}

const round = (n: number) => Math.round(n * 1e4) / 1e4;

/** "west,south,east,north" to 4 decimal places (about 10 m), for the URL. */
export function formatBox(box: Box): string {
  return [box.west, box.south, box.east, box.north].map(round).join(',');
}

/** Read "west,south,east,north"; null unless it's four numbers that make a real box. */
export function parseBox(text: string | null | undefined): Box | null {
  const parts = (text ?? '').split(',').map((part) => part.trim());
  if (parts.length !== 4 || parts.some((part) => part === '')) return null;
  const [west, south, east, north] = parts.map(Number);
  if (![west, south, east, north].every(Number.isFinite)) return null;
  if (west >= east || south >= north) return null;
  // Longitudes run past -180 because the map shifts the Aleutians west of it.
  if (west < -360 || east > 360 || south < -90 || north > 90) return null;
  return { west, south, east, north };
}

const polygonsOf = (geometry: CountyGeometry): Position[][][] =>
  geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;

const pointInBox = ([x, y]: Position, box: Box) =>
  x >= box.west && x <= box.east && y >= box.south && y <= box.north;

/** Whether the segment p-q crosses or lies in the box (Liang-Barsky clipping). */
function segmentTouchesBox(p: Position, q: Position, box: Box): boolean {
  const dx = q[0] - p[0];
  const dy = q[1] - p[1];
  let t0 = 0;
  let t1 = 1;
  const edges: [number, number][] = [
    [-dx, p[0] - box.west],
    [dx, box.east - p[0]],
    [-dy, p[1] - box.south],
    [dy, box.north - p[1]],
  ];
  for (const [step, room] of edges) {
    if (step === 0) {
      if (room < 0) return false;
      continue;
    }
    const t = room / step;
    if (step < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
  }
  return true;
}

/** Even-odd rule over every ring, so holes count as outside. */
function pointInPolygon([x, y]: Position, rings: Position[][]): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/** Whether a county's shape and the box share any ground. */
export function shapeTouchesBox(geometry: CountyGeometry, box: Box): boolean {
  for (const rings of polygonsOf(geometry)) {
    for (const ring of rings) {
      for (let i = 1; i < ring.length; i++) {
        if (segmentTouchesBox(ring[i - 1], ring[i], box)) return true;
      }
    }
    // No edge reaches the box, so the box is either wholly inside this polygon or apart from it.
    if (pointInPolygon([box.west, box.south], rings)) return true;
  }
  return false;
}

/** Whether the box holds a county's whole shape. The box is convex, so every corner is enough. */
export function shapeInsideBox(geometry: CountyGeometry, box: Box): boolean {
  return polygonsOf(geometry).every((rings) => rings[0].every((point) => pointInBox(point, box)));
}

function bounds(geometry: CountyGeometry): Box {
  const box = { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity };
  for (const rings of polygonsOf(geometry)) {
    for (const [x, y] of rings[0]) {
      if (x < box.west) box.west = x;
      if (x > box.east) box.east = x;
      if (y < box.south) box.south = y;
      if (y > box.north) box.north = y;
    }
  }
  return box;
}

const boxesMeet = (a: Box, b: Box) => a.west <= b.east && b.west <= a.east && a.south <= b.north && b.south <= a.north;

const stateOf = (geoid: string) => geoid.slice(0, 2);
const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

/** The counties a drawn box touches and holds, and the states that follow from them. */
export function countiesInBox(counties: CountyShape[], box: Box): BoxArea {
  const center: Position = [(box.west + box.east) / 2, (box.south + box.north) / 2];
  const touched: { county: CountyShape; distance: number }[] = [];
  const inside = new Set<string>();
  const countiesPerState = new Map<string, number>();
  const insidePerState = new Map<string, number>();

  for (const county of counties) {
    const state = stateOf(county.geoid);
    countiesPerState.set(state, (countiesPerState.get(state) ?? 0) + 1);
    if (!county.geometry) continue;
    const extent = bounds(county.geometry);
    if (!boxesMeet(extent, box) || !shapeTouchesBox(county.geometry, box)) continue;
    const distance = pointInPolygon(center, polygonsOf(county.geometry).flat())
      ? 0
      : Math.hypot((extent.west + extent.east) / 2 - center[0], (extent.south + extent.north) / 2 - center[1]);
    touched.push({ county, distance });
    if (shapeInsideBox(county.geometry, box)) {
      inside.add(county.geoid);
      insidePerState.set(state, (insidePerState.get(state) ?? 0) + 1);
    }
  }

  touched.sort((a, b) => a.distance - b.distance || a.county.label.localeCompare(b.county.label));
  const statesInside = new Set(
    [...insidePerState].filter(([state, n]) => n === countiesPerState.get(state)).map(([state]) => state)
  );
  const first = touched[0]?.county.label;
  const label = !first
    ? 'no counties'
    : touched.length === 1
      ? first
      : `${first} and ${plural(touched.length - 1, 'more county', 'more counties')}`;

  return {
    box,
    touched: new Set(touched.map(({ county }) => county.geoid)),
    inside,
    statesTouched: new Set(touched.map(({ county }) => stateOf(county.geoid))),
    statesInside,
    label,
  };
}

function overlaps(entry: CoverageEntry, area: BoxArea): boolean {
  if (entry.level === 'nation') return area.touched.size > 0;
  if (entry.level === 'state') return area.statesTouched.has(entry.geoid);
  return entryCounties(entry).some((county) => area.touched.has(county));
}

function within(entry: CoverageEntry, area: BoxArea): boolean {
  if (entry.level === 'nation') return false;
  if (entry.level === 'state') return area.statesInside.has(entry.geoid);
  if (entry.level === 'county') return area.inside.has(entry.geoid);
  const counties = entryCounties(entry);
  return counties.length > 0 && counties.every((county) => area.touched.has(county));
}

/** Whether a dataset's coverage overlaps, or lies within, the drawn box. */
export function coverageMatchesBox(coverage: CoverageEntry[], area: BoxArea, scope: PlaceScope): boolean {
  if (coverage.length === 0) return false;
  return scope === 'within'
    ? coverage.every((entry) => within(entry, area))
    : coverage.some((entry) => overlaps(entry, area));
}
