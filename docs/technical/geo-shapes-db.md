# Map search by shape (Netlify Database + PostGIS)

The complete catalog's "Search on map" box used to match datasets by county codes only (see
[coverage-and-boundaries.md](coverage-and-boundaries.md#search-on-map-draw-a-box)). With the
tables here, it matches each dataset by a real shape instead: the box either overlaps the
dataset's area ("Cover any part of it") or holds all of it ("Cover only places inside it").

The county math stays as the fallback. The page asks `/api/geo/search` first, and uses the
county codes for any dataset the database doesn't know, or for all of them when the search
isn't there (local `astro dev`, a site with no database, an error).

## Where geographic identifiers live

| What | Where | Who writes it |
|---|---|---|
| A library's county (`county_fips`) | `communities` table (since Nov) | librarian portal, `db:seed` |
| A dataset's coverage codes (nation, state, county, place, tract, ZCTA) | backend `data/exports/catalog.json`, and now `dataset_coverage` | backend pipeline; `sync:geo-db` copies it on each build |
| State and county shapes | `public/geo/boundaries/us-2025-20m.topo.json`, and now `geo_shapes` | `geo:boundaries`; `sync:geo-db` loads it once |
| City, tract and ZCTA shapes | `geo_shapes` | `db:seed:shapes` (by hand) |
| A dataset's own shape, for areas smaller than a county or not on Census lines | backend `data/shapes/<dataset id>.geojson`, and `dataset_shapes` | whoever adds the file; `sync:geo-db` copies it |

## Tables

Migrations `0004_create_geo_shapes` and `0005_create_dataset_footprints`.

- **`geo_shapes`** (`level`, `geoid`) primary key; `level` is state, county, place, tract or
  zip; `geom` is a WGS 84 MultiPolygon with a GiST index. Alaska's Aleutians sit west of -180,
  as on the map, so a box drawn there matches.
- **`dataset_coverage`** one row per coverage code. Place, tract and ZIP rows keep the
  counties they lie in, for when their own shape isn't loaded.
- **`dataset_shapes`** a dataset's own shape. It replaces the shape its codes would give.
- **`dataset_footprints`** (materialized view) one shape per dataset: its own shape, or the
  union of its codes' shapes. `exact` is false when a city, tract or ZIP had no shape and its
  counties stood in. National data has no shape: it overlaps every box and is never inside one.
- **`match_datasets(area)`** returns `dataset_id`, `overlap`, `inside`, `exact` for every
  dataset the search can place.

`sync:geo-db` refreshes the view after each catalog sync; `db:seed:shapes` refreshes it too.

## API

`GET /api/geo/search?box=west,south,east,north` or `?area=county:47093` (state, county,
place, tract or zip). Answer: `{ known, overlap, within, approximate }`, lists of dataset ids.
Public, read-only, cached for 5 minutes. 503 when there is no database or the tables are
missing, 400 for a bad box or area, 404 for an area with no shape loaded.

Code: `netlify/functions/geo-search.mjs`, `netlify/lib/geoSearchApi.mjs`,
`netlify/lib/geoDb.mjs`, `src/lib/geo/geoShapes.mjs`.

## Builds and seeding

- **Every build** runs `npm run sync:geo-db` (in `prebuild`, after `sync:catalog`). Without
  `NETLIFY_DB_URL` it does nothing. With it, it loads the state and county shapes if they are
  missing, then replaces the coverage and dataset shapes with the current catalog's. Errors only
  warn, so a database problem never fails a deploy; the map search then falls back to counties.
- **First deploy with these migrations:** the build runs before the migrations, so it warns
  that the tables are missing. The next deploy fills them.
- **City, tract and ZCTA shapes** (Census cartographic boundary files, 1:500,000):

  ```bash
  NETLIFY_DB_URL='<connection string>' npm run db:seed:shapes
  NETLIFY_DB_URL='<connection string>' npm run db:seed:shapes -- --level tract --state 47
  ```

  It downloads from census.gov (or reads `--from <dir>` with the zips already downloaded) and
  loads only the codes some dataset uses, plus every shape in the states named with `--state`.
- **A dataset's own shape:** add `data/shapes/<dataset id>.geojson` to the backend (polygons
  only, WGS 84). The next build loads it. The build fails the sync, with a warning, if the file
  names a dataset that isn't in the catalog.

## Testing

- `tests/geoShapes.test.ts` and `tests/geoSearchApi.test.ts` run in `npm test`.
- `netlify/tests/geoDb.pg.test.mjs` runs the migrations and real searches against Postgres with
  PostGIS. It is skipped unless `GEO_TEST_DATABASE_URL` is set, and it wipes that database, so
  the database's name must contain "test":

  ```bash
  createdb geo_test
  GEO_TEST_DATABASE_URL=postgres://localhost/geo_test npm run test:functions
  ```

## Costs

Shapes are small: all states and counties take about 2 MB in the database. Each box search
wakes the database if it is asleep (about 0.83 credits for a 5-minute wake, shared with
everything else in that window; see [community-store.md](community-store.md#costs)). Each build
with `NETLIFY_DB_URL` set wakes it once more. Deploy previews write to their own database
branch, not production.

## Not checked yet

- That Netlify Database allows `CREATE EXTENSION postgis`. It runs on Neon, which offers
  PostGIS, but the migrations have only run on a local Postgres 16 with PostGIS 3.4.
- That the Census download addresses in `scripts/seed-geo-shapes.mjs` are right for 2025.
