import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
  coverageRows,
  datasetShape,
  matchResult,
  parseAreaParam,
  parseBoxParam,
  topoShapes,
} from '../src/lib/geo/geoShapes.mjs';
import { censusShapes } from '../scripts/seed-geo-shapes.mjs';

const square = (x: number, y: number) => ({
  type: 'Polygon',
  coordinates: [[[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1], [x, y]]],
});

test('topoShapes turns the committed boundaries into every state and county', async () => {
  const topo = JSON.parse(await readFile(new URL('../public/geo/boundaries/us-2025-20m.topo.json', import.meta.url), 'utf8'));
  const rows = topoShapes(topo);
  assert.equal(rows.filter((r) => r.level === 'state').length, 51);
  assert.equal(rows.filter((r) => r.level === 'county').length, 3144);
  const knox = rows.find((r) => r.level === 'county' && r.geoid === '47093');
  assert.equal(knox?.name, 'Knox County, TN');
  assert.equal(knox?.state_fips, '47');
  assert.match(knox?.geometry.type ?? '', /Polygon$/);
});

test('topoShapes says which object is missing', () => {
  assert.throws(() => topoShapes({ type: 'Topology', objects: {}, arcs: [] }), /no "states" object/);
});

test('coverageRows keeps valid codes once and drops the rest', () => {
  const rows = coverageRows([
    {
      id: 'knox-data',
      coverage: [
        { level: 'county', geoid: '47093' },
        { level: 'county', geoid: '47093' },
        { level: 'county', geoid: '4709' },
        { level: 'place', geoid: '4740000', counties: ['47093', 'x'] },
        { level: 'nation', geoid: 'US' },
      ],
    },
    { id: 'Bad Id', coverage: [{ level: 'state', geoid: '47' }] },
  ]);
  assert.deepEqual(rows, [
    { dataset_id: 'knox-data', level: 'county', geoid: '47093', counties: [] },
    { dataset_id: 'knox-data', level: 'place', geoid: '4740000', counties: ['47093'] },
    { dataset_id: 'knox-data', level: 'nation', geoid: 'US', counties: [] },
  ]);
});

test('datasetShape merges polygons into one MultiPolygon and refuses anything else', () => {
  const shape = datasetShape({
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: {}, geometry: square(0, 0) },
      { type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: [square(2, 0).coordinates] } },
    ],
  });
  assert.equal(shape.type, 'MultiPolygon');
  assert.equal(shape.coordinates.length, 2);
  assert.throws(() => datasetShape({ type: 'Point', coordinates: [0, 0] }), /only polygons/);
  assert.throws(() => datasetShape({ type: 'FeatureCollection', features: [] }), /no polygons/);
});

test('parseBoxParam and parseAreaParam read the query string', () => {
  assert.deepEqual(parseBoxParam('-84.3,35.75,-83.6,36.2'), { west: -84.3, south: 35.75, east: -83.6, north: 36.2 });
  assert.deepEqual(parseBoxParam('-190,51,-170,53'), { west: -190, south: 51, east: -170, north: 53 });
  for (const bad of ['', '1,2,3', '1,2,0,3', '0,3,1,2', 'a,b,c,d', '0,-91,1,0']) assert.equal(parseBoxParam(bad), null, bad);
  assert.deepEqual(parseAreaParam('county:47093'), { level: 'county', geoid: '47093' });
  assert.deepEqual(parseAreaParam('zip:37902'), { level: 'zip', geoid: '37902' });
  for (const bad of ['county:4709', 'nation:US', 'county', 'county:47093;drop']) assert.equal(parseAreaParam(bad), null, bad);
});

test('matchResult sorts ids into known, overlap, within and approximate', () => {
  const result = matchResult([
    { dataset_id: 'b', overlap: true, inside: true, exact: true },
    { dataset_id: 'a', overlap: true, inside: false, exact: false },
    { dataset_id: 'c', overlap: false, inside: false, exact: true },
  ]);
  assert.deepEqual(result, { known: ['a', 'b', 'c'], overlap: ['a', 'b'], within: ['b'], approximate: ['a'] });
});

test('censusShapes names places and ZIPs and keeps only the codes asked for', () => {
  const collection = {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: { GEOID: '4740000', NAMELSAD: 'Knoxville city', STUSPS: 'TN', STATEFP: '47' }, geometry: square(0, 0) },
      { type: 'Feature', properties: { GEOID: '4700100', NAMELSAD: 'Adams city', STUSPS: 'TN', STATEFP: '47' }, geometry: square(1, 0) },
    ],
  };
  const rows = censusShapes(collection, 'place', new Set(['4740000']));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, 'Knoxville city, TN');
  const zips = censusShapes(
    { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { ZCTA5CE20: '37902' }, geometry: square(0, 0) }] },
    'zip'
  );
  assert.deepEqual(zips.map((r) => [r.name, r.state_fips]), [['ZIP 37902', null]]);
});
