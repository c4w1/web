-- Real boundaries for map search (PostGIS). The site still checks codes against
-- src/data/geo-vocabulary.json; these shapes are only for matching a drawn area
-- against dataset coverage. See docs/technical/geo-shapes-db.md.
CREATE EXTENSION IF NOT EXISTS postgis;

-- One shape per Census area: states and counties (loaded from the committed 1:20m
-- TopoJSON on every build that finds them missing), and the cities and towns
-- (place), census tracts and ZCTAs (zip) that dataset coverage names, loaded by hand
-- with `npm run db:seed:shapes` from the Census cartographic boundary files.
CREATE TABLE geo_shapes (
  level      text NOT NULL CHECK (level IN ('state', 'county', 'place', 'tract', 'zip')),
  geoid      text NOT NULL,
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  -- NULL only for ZCTAs, which can cross state lines.
  state_fips char(2) CHECK (state_fips ~ '^[0-9]{2}$'),
  vintage    smallint NOT NULL,
  resolution text NOT NULL CHECK (length(resolution) <= 10),
  geom       geometry(MultiPolygon, 4326) NOT NULL CHECK (ST_IsValid(geom)),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (level, geoid),
  CHECK (
    geoid ~ CASE level
      WHEN 'state' THEN '^[0-9]{2}$'
      WHEN 'county' THEN '^[0-9]{5}$'
      WHEN 'place' THEN '^[0-9]{7}$'
      WHEN 'tract' THEN '^[0-9]{11}$'
      ELSE '^[0-9]{5}$'
    END
  ),
  CHECK (level = 'zip' OR state_fips IS NOT NULL)
);

CREATE INDEX geo_shapes_geom ON geo_shapes USING gist (geom);
