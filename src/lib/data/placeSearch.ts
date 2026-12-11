/**
 * Pure logic for the complete catalog's place search: pick a state, county, or city or
 * town by name, then list the datasets whose coverage overlaps it, or lies within it.
 *
 * Like data.gov's geographic filter, but with Census codes instead of shapes. Every
 * coverage entry resolves to a state, to counties, or to a place (city or town) that
 * lists its counties, so overlap is worked out from codes alone:
 *
 *   overlap (default): the dataset covers any part of the chosen area
 *     state S   -> nation, S itself, or any county, place, tract or ZIP in S
 *     county C  -> nation, C's state, C itself, or a place, tract or ZIP that lists C
 *     place P   -> nation, P's state, a county P lies in, or P itself. Tracts, ZIPs and
 *                  other places in the same county are left out, because without shapes
 *                  there's no telling whether they touch P.
 *   within: every coverage entry lies inside the chosen area
 *     state S   -> no nation entry, and every entry is S or inside S
 *     county C  -> every entry is C, or a place, tract or ZIP whose only county is C
 *     place P   -> every entry is P
 *
 * A dataset with no coverage matches nothing once a place is chosen, as on data.gov.
 *
 * No Astro or Vite imports, so it runs in the browser bundle and under Node's test
 * runner (see tests/placeSearch.test.ts).
 */

import { entryCounties, type CoverageEntry } from './communityFilter.ts';
import { placeName, type BoundaryIndex } from './coverageMap.ts';

export type PlaceKind = 'state' | 'county' | 'place';
export type PlaceScope = 'overlap' | 'within';

export interface PlaceOption {
  kind: PlaceKind;
  /** 2-digit state FIPS, 5-digit county FIPS or 7-digit Census place GEOID. */
  geoid: string;
  /** What the search box shows, e.g. "Tennessee", "Knox County, TN", "Knoxville city, TN". */
  label: string;
  /** County FIPS codes the area lies in (a county lists itself; a state lists none). */
  counties: string[];
}

const KIND_BY_LENGTH: Record<number, PlaceKind> = { 2: 'state', 5: 'county', 7: 'place' };
const KIND_ORDER: Record<PlaceKind, number> = { state: 0, county: 1, place: 2 };

/** The kind of area a code names, from its length, or null for anything else. */
export function placeKind(geoid: string): PlaceKind | null {
  return /^\d+$/.test(geoid) ? KIND_BY_LENGTH[geoid.length] ?? null : null;
}

/**
 * Everything the search box offers: every state and county in the boundary data, and
 * every city or town that some dataset covers. Sorted by label.
 */
export function placeOptions(index: BoundaryIndex, coverages: CoverageEntry[][]): PlaceOption[] {
  const options: PlaceOption[] = [];
  for (const state of index.states.values()) {
    options.push({ kind: 'state', geoid: state.geoid, label: state.name, counties: [] });
  }
  for (const county of index.counties.values()) {
    options.push({
      kind: 'county',
      geoid: county.geoid,
      label: `${county.name}, ${county.state}`,
      counties: [county.geoid],
    });
  }
  const places = new Map<string, PlaceOption>();
  for (const coverage of coverages) {
    for (const entry of coverage) {
      if (entry.level !== 'place' || places.has(entry.geoid)) continue;
      places.set(entry.geoid, {
        kind: 'place',
        geoid: entry.geoid,
        label: placeName(entry, index),
        counties: entryCounties(entry),
      });
    }
  }
  options.push(...places.values());
  return options.sort((a, b) => a.label.localeCompare(b.label) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
}

/**
 * The option a typed name means: an exact label first (case ignored), then the first
 * label that starts with the text, then the first that contains it. Null when nothing
 * fits or the text is blank.
 */
export function findPlace(options: PlaceOption[], text: string): PlaceOption | null {
  const query = text.trim().toLowerCase();
  if (!query) return null;
  const lower = options.map((option) => option.label.toLowerCase());
  const at =
    [lower.indexOf(query), lower.findIndex((l) => l.startsWith(query)), lower.findIndex((l) => l.includes(query))].find(
      (i) => i >= 0
    ) ?? -1;
  return at >= 0 ? options[at] : null;
}

const stateOf = (geoid: string) => geoid.slice(0, 2);

function overlaps(entry: CoverageEntry, place: PlaceOption): boolean {
  if (entry.level === 'nation') return true;
  if (entry.level === 'state') return entry.geoid === stateOf(place.geoid);
  if (place.kind === 'state') {
    if (entry.level === 'place') return stateOf(entry.geoid) === place.geoid;
    return entryCounties(entry).some((county) => stateOf(county) === place.geoid);
  }
  if (place.kind === 'county') return entryCounties(entry).includes(place.geoid);
  // A city or town: whole counties it lies in, or the place itself.
  if (entry.level === 'county') return place.counties.includes(entry.geoid);
  if (entry.level === 'place') return entry.geoid === place.geoid;
  return false;
}

function within(entry: CoverageEntry, place: PlaceOption): boolean {
  if (entry.level === 'nation') return false;
  if (place.kind === 'state') {
    if (entry.level === 'state' || entry.level === 'place') return stateOf(entry.geoid) === place.geoid;
    const counties = entryCounties(entry);
    return counties.length > 0 && counties.every((county) => stateOf(county) === place.geoid);
  }
  if (place.kind === 'county') {
    if (entry.level === 'state') return false;
    const counties = entryCounties(entry);
    return counties.length > 0 && counties.every((county) => county === place.geoid);
  }
  return entry.level === 'place' && entry.geoid === place.geoid;
}

/** Whether a dataset's coverage overlaps, or lies within, the chosen area. */
export function coverageMatchesPlace(coverage: CoverageEntry[], place: PlaceOption, scope: PlaceScope): boolean {
  if (coverage.length === 0) return false;
  return scope === 'within'
    ? coverage.every((entry) => within(entry, place))
    : coverage.some((entry) => overlaps(entry, place));
}
