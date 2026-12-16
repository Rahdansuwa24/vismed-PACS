const { createWorklistLifecycle } = require("./worklistLifecycle");
const { createPostgresWorklistStore } = require("./postgresWorklistStore");
const { createStudyStableEvents } = require("./studyStableEvents");

function createWorklistRuntime(env = process.env) {
  const usePostgres = env.MWL_STORE_BACKEND === "postgres" || Boolean(env.DATABASE_URL);
  const autoComplete = env.VISMED_AUTO_COMPLETE === "true";
  if (autoComplete && (!usePostgres || !env.VISMED_STUDY_HOOK_TOKEN?.trim())) {
    throw new Error("VISMED_AUTO_COMPLETE membutuhkan PostgreSQL dan VISMED_STUDY_HOOK_TOKEN");
  }
  if (!usePostgres) return { lifecycle: createWorklistLifecycle(), start: async () => {} };

  const { Pool } = require("pg");
  const pool = new Pool({
    connectionString: env.DATABASE_URL || undefined,
    host: env.PGHOST,
    database: env.PGDATABASE,
    user: env.PGUSER,
    password: env.PGPASSWORD,
    port: env.PGPORT ? Number(env.PGPORT) : undefined,
    connectionTimeoutMillis: 5000,
    statement_timeout: 120000,
  });
  pool.on("error", () => console.error("Lost idle PostgreSQL connection"));
  const store = createPostgresWorklistStore(pool);
  const lifecycle = createWorklistLifecycle({ store });
  const events = autoComplete ? createStudyStableEvents(pool, lifecycle.completeStable) : undefined;
  return {
    lifecycle, events, pool, token: env.VISMED_STUDY_HOOK_TOKEN,
    async start() {
      const { rows: [connection] } = await pool.query("SELECT current_database() AS database");
      if (connection.database !== "vismed_app") {
        throw new Error("Database untuk Worklist Manager harus vismed_app");
      }
      await store.initialize();
      if (events) events.start();
    },
  };
}

module.exports = { createWorklistRuntime };
