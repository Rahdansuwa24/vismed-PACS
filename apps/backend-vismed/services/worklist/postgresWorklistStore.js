const { readFile } = require("node:fs/promises");
const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const { createWorklistStore } = require("./worklistStore");

const WORKLIST_LOCK = 9243801;
const READ_STATE = `
  SELECT
    COALESCE((SELECT jsonb_agg(o.data || jsonb_build_object('audit',
      COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'at', to_char(a.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'changes', a.changes) ORDER BY a.position)
        FROM audit_logs a WHERE a.order_id = o.id), '[]'::jsonb))
        ORDER BY o.data ->> 'createdAt', o.id) FROM worklist_orders o), '[]'::jsonb) AS orders,
    COALESCE((SELECT jsonb_agg(data ORDER BY procedure_code)
      FROM procedure_mappings), '[]'::jsonb) AS mappings,
    COALESCE((SELECT jsonb_agg(data ORDER BY data ->> 'at' DESC)
      FROM worklist_observations), '[]'::jsonb) AS observations
`;

async function transaction(client, operation) {
  await client.query("BEGIN");
  try {
    const result = await operation();
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

async function writeChanges(client, state, previous = { orders: [], mappings: [], observations: [] }) {
  const orders = new Map(previous.orders.map((order) => [order.orderId, order]));
  for (const order of state.orders) {
    const { audit, ...data } = order;
    const existing = orders.get(order.orderId);
    if (isDeepStrictEqual(order, existing)) continue;
    await client.query(`INSERT INTO worklist_orders (id, data) VALUES ($1, $2)
      ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data`, [order.orderId, data]);
    for (let position = existing?.audit.length || 0; position < audit.length; position += 1) {
      const entry = audit[position];
      await client.query(`INSERT INTO audit_logs (order_id, position, occurred_at, changes)
        VALUES ($1, $2, $3, $4::jsonb)`, [order.orderId, position, entry.at, JSON.stringify(entry.changes)]);
    }
  }
  const mappings = new Map(previous.mappings.map((entry) => [entry.procedureCode, entry]));
  for (const entry of state.mappings) {
    if (isDeepStrictEqual(entry, mappings.get(entry.procedureCode))) continue;
    await client.query(`INSERT INTO procedure_mappings (procedure_code, data) VALUES ($1, $2)
      ON CONFLICT (procedure_code) DO UPDATE SET data = EXCLUDED.data`, [entry.procedureCode, entry]);
  }
  const observations = new Map(previous.observations.map((entry) => [JSON.stringify([entry.protocol, entry.target]), entry]));
  for (const entry of state.observations) {
    if (isDeepStrictEqual(entry, observations.get(JSON.stringify([entry.protocol, entry.target])))) continue;
    await client.query(`INSERT INTO worklist_observations (protocol, target, data) VALUES ($1, $2, $3)
      ON CONFLICT (protocol, target) DO UPDATE SET data = EXCLUDED.data`, [entry.protocol, entry.target, entry]);
  }
}

function createPostgresWorklistStore(pool, { legacyStore = createWorklistStore() } = {}) {
  async function read(executor = pool) {
    return (await executor.query(READ_STATE)).rows[0];
  }

  async function initialize() {
    const client = await pool.connect();
    try {
      await transaction(client, async () => {
        await client.query("SELECT pg_advisory_xact_lock($1)", [WORKLIST_LOCK]);
        await client.query("CREATE TABLE IF NOT EXISTS vismed_migrations (name text PRIMARY KEY)");
        const { rows } = await client.query("SELECT name FROM vismed_migrations");
        const applied = new Set(rows.map(({ name }) => name));
        for (const migration of ["001-worklist", "002-auth"]) {
          if (applied.has(migration)) continue;
          await client.query(await readFile(path.join(__dirname, "../../db", `${migration}.sql`), "utf8"));
          await client.query("INSERT INTO vismed_migrations VALUES ($1)", [migration]);
        }
        if (!applied.has("legacy-worklist-import")) {
          await writeChanges(client, await legacyStore.read());
          await client.query("INSERT INTO vismed_migrations VALUES ($1)", ["legacy-worklist-import"]);
        }
      });
    } finally {
      client.release();
    }
  }

  async function run(operation) {
    const client = await pool.connect();
    let locked = false;
    let releaseError;
    try {
      // Keep the lifecycle serialized while committing its pending state before contacting the gateway.
      await client.query("SELECT pg_advisory_lock($1)", [WORKLIST_LOCK]);
      locked = true;
      let previous = await read(client);
      return await operation(structuredClone(previous), async (state) => {
        await transaction(client, () => writeChanges(client, state, previous));
        previous = structuredClone(state);
      });
    } finally {
      if (locked) {
        try {
          await client.query("SELECT pg_advisory_unlock($1)", [WORKLIST_LOCK]);
        } catch (error) {
          releaseError = error;
        }
      }
      client.release(releaseError);
    }
  }

  return { initialize, read: () => read(), run };
}

module.exports = { createPostgresWorklistStore };
