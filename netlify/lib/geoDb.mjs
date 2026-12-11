/**
 * Shapes and dataset footprints in Netlify Database (PostGIS), for the map search.
 * Tables: netlify/database/migrations/0004_create_geo_shapes and
 * 0005_create_dataset_footprints. Guide: docs/technical/geo-shapes-db.md.
 *
 * Takes a pg-style pool (`query(text, params)` and `connect()`), which is what
 * @netlify/database's getDatabase().pool is in both its drivers.
 */

/** Postgres "undefined_table" / "undefined_function": the migrations haven't run yet. */
export function isMissingSchema(err) {
  return err?.code === '42P01' || err?.code === '42883';
}

/** GeoJSON text -> a valid MultiPolygon in WGS 84 (lon/lat, SRID 4326). */
const geomFrom = (column) => `ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(${column}), 4326)), 3))`;

// Rows go in as one JSON array per statement, so a few thousand shapes are a few
// round trips to the database, not thousands.
const BATCH = 200;

const UPSERT_SHAPES = `INSERT INTO geo_shapes (level, geoid, name, state_fips, vintage, resolution, geom)
SELECT x.level, x.geoid, x.name, x.state_fips, $2, $3, ${geomFrom('x.geometry::text')}
FROM jsonb_to_recordset($1::jsonb) AS x(level text, geoid text, name text, state_fips text, geometry jsonb)
ON CONFLICT (level, geoid) DO UPDATE SET
  name = EXCLUDED.name, state_fips = EXCLUDED.state_fips, vintage = EXCLUDED.vintage,
  resolution = EXCLUDED.resolution, geom = EXCLUDED.geom, updated_at = now()`;

const INSERT_COVERAGE = `INSERT INTO dataset_coverage (dataset_id, level, geoid, counties)
SELECT x.dataset_id, x.level, x.geoid, ARRAY(SELECT jsonb_array_elements_text(x.counties))
FROM jsonb_to_recordset($1::jsonb) AS x(dataset_id text, level text, geoid text, counties jsonb)`;

const INSERT_DATASET_SHAPES = `INSERT INTO dataset_shapes (dataset_id, source, geom)
SELECT x.dataset_id, x.source, ${geomFrom('x.geometry::text')}
FROM jsonb_to_recordset($1::jsonb) AS x(dataset_id text, source text, geometry jsonb)`;

function* batches(rows) {
  for (let i = 0; i < rows.length; i += BATCH) yield rows.slice(i, i + BATCH);
}

/** @param {{ query: Function, connect: Function }} pool */
export function createGeoDb(pool) {
  async function transaction(fn) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const value = await fn((text, params = []) => client.query(text, params).then((r) => r.rows));
      await client.query('COMMIT');
      return value;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  return {
    /** How many shapes of each level are loaded, e.g. { state: 51, county: 3144 }. */
    async shapeCounts() {
      const { rows } = await pool.query('SELECT level, count(*)::int AS n FROM geo_shapes GROUP BY level');
      return Object.fromEntries(rows.map((r) => [r.level, r.n]));
    },

    /** Insert or replace shapes ({ level, geoid, name, state_fips, geometry }), in one transaction. */
    async upsertShapes(shapes, { vintage, resolution }) {
      return transaction(async (query) => {
        for (const batch of batches(shapes)) {
          const rows = batch.map((s) => ({ level: s.level, geoid: s.geoid, name: s.name, state_fips: s.state_fips ?? null, geometry: s.geometry }));
          await query(UPSERT_SHAPES, [JSON.stringify(rows), vintage, resolution]);
        }
        return shapes.length;
      });
    },

    /** Coverage codes already in the database for a level, to know which shapes to load. */
    async coverageGeoids(level) {
      const { rows } = await pool.query('SELECT DISTINCT geoid FROM dataset_coverage WHERE level = $1 ORDER BY geoid', [level]);
      return rows.map((r) => r.geoid);
    },

    /**
     * Make the database match the catalog: replace every coverage row and every dataset
     * shape, then refresh the footprints. One transaction, so a failed sync changes nothing.
     *
     * @param {{ dataset_id: string, level: string, geoid: string, counties: string[] }[]} coverage
     * @param {{ dataset_id: string, source: string, geometry: object }[]} shapes
     */
    async replaceCatalog(coverage, shapes) {
      return transaction(async (query) => {
        await query('DELETE FROM dataset_coverage');
        for (const batch of batches(coverage)) await query(INSERT_COVERAGE, [JSON.stringify(batch)]);
        await query('DELETE FROM dataset_shapes');
        for (const batch of batches(shapes)) {
          const rows = batch.map((s) => ({ dataset_id: s.dataset_id, source: s.source ?? null, geometry: s.geometry }));
          await query(INSERT_DATASET_SHAPES, [JSON.stringify(rows)]);
        }
        await query('REFRESH MATERIALIZED VIEW dataset_footprints');
        return { coverage: coverage.length, shapes: shapes.length };
      });
    },

    async refreshFootprints() {
      await pool.query('REFRESH MATERIALIZED VIEW dataset_footprints');
    },

    /** match_datasets() for a box (west, south, east, north in degrees). */
    async matchBox({ west, south, east, north }) {
      const { rows } = await pool.query('SELECT * FROM match_datasets(ST_MakeEnvelope($1, $2, $3, $4, 4326))', [west, south, east, north]);
      return rows;
    },

    /** match_datasets() for a loaded shape, or null when that shape isn't loaded. */
    async matchArea({ level, geoid }) {
      const { rows: found } = await pool.query('SELECT name FROM geo_shapes WHERE level = $1 AND geoid = $2', [level, geoid]);
      if (found.length === 0) return null;
      const { rows } = await pool.query(
        'SELECT m.* FROM geo_shapes g, match_datasets(g.geom) m WHERE g.level = $1 AND g.geoid = $2',
        [level, geoid]
      );
      return { name: found[0].name, rows };
    },
  };
}
