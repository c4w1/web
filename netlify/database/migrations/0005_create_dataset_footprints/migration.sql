-- Where each catalog dataset has data, and one footprint shape per dataset that the
-- map search matches a drawn box against. See docs/technical/geo-shapes-db.md.

-- The catalog's coverage codes (backend data/exports/catalog.json), replaced by
-- scripts/sync-geo-db.mjs on every build that has a database.
CREATE TABLE dataset_coverage (
  dataset_id text NOT NULL CHECK (dataset_id ~ '^[a-z0-9][a-z0-9_-]*$' AND length(dataset_id) <= 200),
  level      text NOT NULL CHECK (level IN ('nation', 'state', 'county', 'place', 'tract', 'zip')),
  geoid      text NOT NULL CHECK (length(geoid) <= 11),
  -- The counties a place, tract or ZCTA lies in (from the export); empty for other levels.
  counties   text[] NOT NULL DEFAULT '{}',
  PRIMARY KEY (dataset_id, level, geoid)
);

-- A dataset's own coverage shape, for areas no Census code names (a park, a
-- watershed, a study area smaller than a county). Optional. When present it is the
-- dataset's footprint, instead of its coverage codes. Loaded from the backend's
-- data/shapes/<dataset id>.geojson by the same sync.
CREATE TABLE dataset_shapes (
  dataset_id text PRIMARY KEY CHECK (dataset_id ~ '^[a-z0-9][a-z0-9_-]*$' AND length(dataset_id) <= 200),
  geom       geometry(MultiPolygon, 4326) NOT NULL CHECK (ST_IsValid(geom)),
  source     text CHECK (length(source) <= 300),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX dataset_shapes_geom ON dataset_shapes USING gist (geom);

-- One row per dataset:
--   nation  the dataset covers the whole country (it overlaps every area, and is
--           never inside one), unless it has its own shape
--   geom    its own shape, or else the union of its coverage areas. A place, tract or
--           ZCTA with no shape loaded yet counts as the counties it lies in.
--   exact   false when any county stood in for a missing smaller shape
-- Refresh after changing geo_shapes, dataset_coverage or dataset_shapes:
--   REFRESH MATERIALIZED VIEW dataset_footprints;
CREATE MATERIALIZED VIEW dataset_footprints AS
WITH entries AS (
  SELECT
    c.dataset_id,
    c.level,
    own.geom IS NOT NULL AS exact,
    CASE
      WHEN c.level = 'nation' THEN NULL
      WHEN own.geom IS NOT NULL THEN own.geom
      ELSE (
        SELECT ST_Union(county.geom)
        FROM geo_shapes county
        WHERE county.level = 'county' AND county.geoid = ANY (c.counties)
      )
    END AS geom
  FROM dataset_coverage c
  LEFT JOIN geo_shapes own ON own.level = c.level AND own.geoid = c.geoid
),
by_codes AS (
  SELECT
    dataset_id,
    bool_or(level = 'nation') AS nation,
    ST_Multi(ST_Union(geom)) AS geom,
    bool_and(level = 'nation' OR exact) AS exact,
    bool_or(level <> 'nation' AND geom IS NULL) AS missing
  FROM entries
  GROUP BY dataset_id
)
SELECT
  dataset_id,
  (s.geom IS NULL AND coalesce(b.nation, false)) AS nation,
  coalesce(s.geom, b.geom) AS geom,
  (s.geom IS NOT NULL OR (b.exact AND NOT b.missing)) AS exact
FROM by_codes b
FULL JOIN dataset_shapes s USING (dataset_id);

CREATE UNIQUE INDEX dataset_footprints_id ON dataset_footprints (dataset_id);
CREATE INDEX dataset_footprints_geom ON dataset_footprints USING gist (geom);

-- Every dataset the map search can place, and whether it overlaps `area` (covers any
-- part of it) or lies inside it (all of its footprint is in the area), like data.gov's
-- INTERSECTS and WITHIN. A dataset with no footprint is left out, so the page falls
-- back to its county-code matching for it.
CREATE FUNCTION match_datasets(area geometry)
RETURNS TABLE (dataset_id text, overlap boolean, inside boolean, exact boolean)
LANGUAGE sql STABLE
AS $$
  SELECT
    f.dataset_id,
    f.nation OR ST_Intersects(f.geom, area),
    NOT f.nation AND ST_CoveredBy(f.geom, area),
    f.exact
  FROM dataset_footprints f
  WHERE f.nation OR f.geom IS NOT NULL
$$;
