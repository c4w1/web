import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildBoundaryIndex, type CoverageEntry } from '../src/lib/data/coverageMap.ts';
import {
  coverageMatchesPlace,
  findPlace,
  placeKind,
  placeOptions,
  type PlaceOption,
} from '../src/lib/data/placeSearch.ts';

const index = buildBoundaryIndex(
  [
    { geoid: '47', name: 'Tennessee', state: 'TN' },
    { geoid: '21', name: 'Kentucky', state: 'KY' },
  ],
  [
    { geoid: '47093', name: 'Knox County', state: 'TN' },
    { geoid: '47105', name: 'Loudon County', state: 'TN' },
    { geoid: '47009', name: 'Blount County', state: 'TN' },
    { geoid: '21111', name: 'Jefferson County', state: 'KY' },
  ]
);

const knoxville: CoverageEntry = { level: 'place', geoid: '4740000', name: 'Knoxville city', counties: ['47093'] };
const farragut: CoverageEntry = { level: 'place', geoid: '4725760', name: 'Farragut town', counties: ['47093', '47105'] };
const nation: CoverageEntry = { level: 'nation', geoid: 'US' };
const tennessee: CoverageEntry = { level: 'state', geoid: '47' };
const kentucky: CoverageEntry = { level: 'state', geoid: '21' };
const knox: CoverageEntry = { level: 'county', geoid: '47093' };
const blount: CoverageEntry = { level: 'county', geoid: '47009' };
const jefferson: CoverageEntry = { level: 'county', geoid: '21111' };
const knoxTract: CoverageEntry = { level: 'tract', geoid: '47093004600', counties: ['47093'] };
// ZCTA 37801 (Maryville) crosses from Blount County into Monroe County.
const maryvilleZip: CoverageEntry = { level: 'zip', geoid: '37801', counties: ['47009', '47123'] };
const knoxZip: CoverageEntry = { level: 'zip', geoid: '37919', counties: ['47093'] };

const options = placeOptions(index, [[knoxville, knox], [farragut], [knoxville]]);
const option = (label: string) => {
  const found = options.find((o) => o.label === label);
  assert.ok(found, `no option ${label}`);
  return found as PlaceOption;
};

test('placeOptions lists states, counties and the cities that datasets cover, by label', () => {
  assert.deepEqual(
    options.map((o) => o.label),
    [
      'Blount County, TN',
      'Farragut town, TN',
      'Jefferson County, KY',
      'Kentucky',
      'Knox County, TN',
      'Knoxville city, TN',
      'Loudon County, TN',
      'Tennessee',
    ]
  );
  assert.deepEqual(option('Farragut town, TN'), {
    kind: 'place',
    geoid: '4725760',
    label: 'Farragut town, TN',
    counties: ['47093', '47105'],
  });
  assert.deepEqual(option('Knox County, TN').counties, ['47093']);
});

test('placeKind reads the kind from the code length', () => {
  assert.equal(placeKind('47'), 'state');
  assert.equal(placeKind('47093'), 'county');
  assert.equal(placeKind('4740000'), 'place');
  assert.equal(placeKind('47093004600'), null);
  assert.equal(placeKind('knox'), null);
});

test('findPlace prefers an exact label, then a label that starts with the text, then one that contains it', () => {
  assert.equal(findPlace(options, 'knox county, tn')?.geoid, '47093');
  assert.equal(findPlace(options, 'Knoxville')?.geoid, '4740000');
  assert.equal(findPlace(options, 'Knox')?.geoid, '47093');
  assert.equal(findPlace(options, 'loudon')?.geoid, '47105');
  assert.equal(findPlace(options, 'TN')?.label, 'Blount County, TN');
  assert.equal(findPlace(options, '  '), null);
  assert.equal(findPlace(options, 'Atlantis'), null);
});

const matches = (coverage: CoverageEntry[], label: string, scope: 'overlap' | 'within' = 'overlap') =>
  coverageMatchesPlace(coverage, option(label), scope);

test('a state overlaps the nation, itself, and every county, city, tract and ZIP in it', () => {
  for (const coverage of [[nation], [tennessee], [knox], [knoxville], [knoxTract], [maryvilleZip]]) {
    assert.equal(matches(coverage, 'Tennessee'), true, JSON.stringify(coverage));
  }
  for (const coverage of [[kentucky], [jefferson], []]) {
    assert.equal(matches(coverage, 'Tennessee'), false, JSON.stringify(coverage));
  }
});

test('a county overlaps its state, itself, and the cities, tracts and ZIPs that list it', () => {
  for (const coverage of [[nation], [tennessee], [knox], [knoxville], [farragut], [knoxTract], [knoxZip]]) {
    assert.equal(matches(coverage, 'Knox County, TN'), true, JSON.stringify(coverage));
  }
  for (const coverage of [[kentucky], [blount], [maryvilleZip], [jefferson]]) {
    assert.equal(matches(coverage, 'Knox County, TN'), false, JSON.stringify(coverage));
  }
  // Farragut lies partly in Loudon County.
  assert.equal(matches([farragut], 'Loudon County, TN'), true);
});

test('a city overlaps whole areas that contain it and itself, not tracts or ZIPs it may not touch', () => {
  for (const coverage of [[nation], [tennessee], [knox], [knoxville]]) {
    assert.equal(matches(coverage, 'Knoxville city, TN'), true, JSON.stringify(coverage));
  }
  for (const coverage of [[farragut], [knoxTract], [knoxZip], [blount], [kentucky]]) {
    assert.equal(matches(coverage, 'Knoxville city, TN'), false, JSON.stringify(coverage));
  }
  assert.equal(matches([{ level: 'county', geoid: '47105' }], 'Farragut town, TN'), true);
});

test('within a state: no national data, and every entry is in that state', () => {
  assert.equal(matches([tennessee], 'Tennessee', 'within'), true);
  assert.equal(matches([knox, knoxville, knoxTract, maryvilleZip], 'Tennessee', 'within'), true);
  assert.equal(matches([nation], 'Tennessee', 'within'), false);
  assert.equal(matches([knox, jefferson], 'Tennessee', 'within'), false);
});

test('within a county: every entry is that county or lies only in it', () => {
  assert.equal(matches([knox], 'Knox County, TN', 'within'), true);
  assert.equal(matches([knoxville, knoxTract, knoxZip], 'Knox County, TN', 'within'), true);
  assert.equal(matches([farragut], 'Knox County, TN', 'within'), false);
  assert.equal(matches([tennessee], 'Knox County, TN', 'within'), false);
  assert.equal(matches([knox, blount], 'Knox County, TN', 'within'), false);
});

test('within a city: only data for that city', () => {
  assert.equal(matches([knoxville], 'Knoxville city, TN', 'within'), true);
  assert.equal(matches([knox], 'Knoxville city, TN', 'within'), false);
  assert.equal(matches([knoxville, farragut], 'Knoxville city, TN', 'within'), false);
});

test('a dataset with no coverage never matches a place', () => {
  assert.equal(matches([], 'Knox County, TN'), false);
  assert.equal(matches([], 'Knox County, TN', 'within'), false);
});
