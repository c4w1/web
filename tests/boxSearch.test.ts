import { test } from 'node:test';
import assert from 'node:assert/strict';

import type { CoverageEntry } from '../src/lib/data/communityFilter.ts';
import {
  boxFromCorners,
  countiesInBox,
  coverageMatchesBox,
  formatBox,
  parseBox,
  shapeInsideBox,
  shapeTouchesBox,
  type CountyGeometry,
  type CountyShape,
} from '../src/lib/data/boxSearch.ts';

// A made-up grid of square counties, one degree on a side:
//   state 47: 47001 at x 0..1, 47003 at x 1..2 (both y 0..1)
//   state 21: 21001 at x 0..1, y 1..2
const square = (x: number, y: number): CountyGeometry => ({
  type: 'Polygon',
  coordinates: [[[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1], [x, y]]],
});
const counties: CountyShape[] = [
  { geoid: '47001', label: 'Ash County, TN', geometry: square(0, 0) },
  { geoid: '47003', label: 'Birch County, TN', geometry: square(1, 0) },
  { geoid: '21001', label: 'Cedar County, KY', geometry: square(0, 1) },
];

const nation: CoverageEntry = { level: 'nation', geoid: 'US' };
const tn: CoverageEntry = { level: 'state', geoid: '47' };
const ky: CoverageEntry = { level: 'state', geoid: '21' };
const ash: CoverageEntry = { level: 'county', geoid: '47001' };
const birch: CoverageEntry = { level: 'county', geoid: '47003' };
const town: CoverageEntry = { level: 'place', geoid: '4700100', name: 'Ashton city', counties: ['47001'] };
const tract: CoverageEntry = { level: 'tract', geoid: '47003000100' };

test('boxFromCorners orders the corners whichever way the box was dragged', () => {
  assert.deepEqual(boxFromCorners([2, 1], [0, 3]), { west: 0, south: 1, east: 2, north: 3 });
});

test('formatBox and parseBox round-trip, and parseBox turns away bad boxes', () => {
  const box = { west: -84.123456, south: 35.9, east: -83.7, north: 36.1 };
  assert.equal(formatBox(box), '-84.1235,35.9,-83.7,36.1');
  assert.deepEqual(parseBox(formatBox(box)), { west: -84.1235, south: 35.9, east: -83.7, north: 36.1 });
  assert.equal(parseBox(null), null);
  assert.equal(parseBox('1,2,3'), null);
  assert.equal(parseBox('1,2,x,4'), null);
  assert.equal(parseBox('3,0,1,2'), null, 'west must be less than east');
  assert.equal(parseBox('0,0,1,100'), null, 'latitude out of range');
  assert.deepEqual(parseBox('-190, 50, -170, 55'), { west: -190, south: 50, east: -170, north: 55 });
});

test('shapeTouchesBox: edges crossing, a box inside the shape, and a box apart from it', () => {
  const shape = square(0, 0);
  assert.equal(shapeTouchesBox(shape, { west: 0.5, south: 0.5, east: 3, north: 3 }), true, 'corner overlap');
  assert.equal(shapeTouchesBox(shape, { west: 0.2, south: 0.2, east: 0.4, north: 0.4 }), true, 'box inside shape');
  assert.equal(shapeTouchesBox(shape, { west: -1, south: -1, east: 2, north: 2 }), true, 'shape inside box');
  assert.equal(shapeTouchesBox(shape, { west: 2, south: 2, east: 3, north: 3 }), false);
  // An L-shaped county: the box sits in the notch, inside its bounds but not on it.
  const ell: CountyGeometry = {
    type: 'Polygon',
    coordinates: [[[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2], [0, 0]]],
  };
  assert.equal(shapeTouchesBox(ell, { west: 1.2, south: 1.2, east: 1.8, north: 1.8 }), false);
});

test('shapeTouchesBox counts a hole as outside the shape', () => {
  const donut: CountyGeometry = {
    type: 'Polygon',
    coordinates: [
      [[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]],
      [[1, 1], [3, 1], [3, 3], [1, 3], [1, 1]],
    ],
  };
  assert.equal(shapeTouchesBox(donut, { west: 1.5, south: 1.5, east: 2.5, north: 2.5 }), false);
  assert.equal(shapeTouchesBox(donut, { west: 0.2, south: 0.2, east: 0.8, north: 0.8 }), true);
});

test('shapeInsideBox needs every part of a multipolygon inside', () => {
  const islands: CountyGeometry = { type: 'MultiPolygon', coordinates: [square(0, 0).coordinates, square(5, 5).coordinates] };
  assert.equal(shapeInsideBox(islands, { west: -1, south: -1, east: 2, north: 2 }), false);
  assert.equal(shapeInsideBox(islands, { west: -1, south: -1, east: 7, north: 7 }), true);
  assert.equal(shapeTouchesBox(islands, { west: 5.5, south: 5.5, east: 8, north: 8 }), true);
});

test('countiesInBox lists touched counties nearest the center first, and whole states', () => {
  const area = countiesInBox(counties, { west: 0.1, south: 0.1, east: 1.4, north: 0.9 });
  assert.deepEqual([...area.touched], ['47001', '47003']);
  assert.deepEqual([...area.inside], []);
  assert.deepEqual([...area.statesTouched], ['47']);
  assert.equal(area.label, 'Ash County, TN and 1 more county');

  const all = countiesInBox(counties, { west: -1, south: -1, east: 3, north: 3 });
  assert.deepEqual([...all.statesInside].sort(), ['21', '47']);
  assert.equal(all.touched.size, 3);

  // Holds both Tennessee counties; only grazes Kentucky's along the shared border.
  const tnOnly = countiesInBox(counties, { west: -0.5, south: -0.5, east: 2.5, north: 1 });
  assert.deepEqual([...tnOnly.statesInside], ['47']);
  assert.equal(tnOnly.statesTouched.has('21'), true);

  assert.equal(countiesInBox(counties, { west: 10, south: 10, east: 11, north: 11 }).label, 'no counties');
});

test('coverageMatchesBox overlap: any entry that touches the box', () => {
  const area = countiesInBox(counties, { west: 0.2, south: 0.2, east: 0.8, north: 0.8 }); // inside Ash only
  assert.equal(coverageMatchesBox([nation], area, 'overlap'), true);
  assert.equal(coverageMatchesBox([tn], area, 'overlap'), true);
  assert.equal(coverageMatchesBox([ky], area, 'overlap'), false);
  assert.equal(coverageMatchesBox([ash], area, 'overlap'), true);
  assert.equal(coverageMatchesBox([birch], area, 'overlap'), false);
  assert.equal(coverageMatchesBox([town], area, 'overlap'), true);
  assert.equal(coverageMatchesBox([tract], area, 'overlap'), false);
  assert.equal(coverageMatchesBox([ky, ash], area, 'overlap'), true);
  assert.equal(coverageMatchesBox([], area, 'overlap'), false, 'no coverage drops out');
});

test('coverageMatchesBox within: every entry lies inside the box', () => {
  const small = countiesInBox(counties, { west: 0.2, south: 0.2, east: 0.8, north: 0.8 });
  assert.equal(coverageMatchesBox([nation], small, 'within'), false);
  assert.equal(coverageMatchesBox([ash], small, 'within'), false, 'Ash is only partly inside');
  assert.equal(coverageMatchesBox([town], small, 'within'), true, 'a town counts by its county');

  const big = countiesInBox(counties, { west: -0.5, south: -0.5, east: 2.5, north: 1 });
  assert.equal(coverageMatchesBox([tn], big, 'within'), true);
  assert.equal(coverageMatchesBox([ash, birch], big, 'within'), true);
  assert.equal(coverageMatchesBox([ash, { level: 'county', geoid: '21001' }], big, 'within'), false);
  assert.equal(coverageMatchesBox([ky], big, 'within'), false);
});

test('a box over open water touches nothing, so national datasets drop out too', () => {
  const area = countiesInBox(counties, { west: 10, south: 10, east: 11, north: 11 });
  assert.equal(coverageMatchesBox([nation], area, 'overlap'), false);
});
