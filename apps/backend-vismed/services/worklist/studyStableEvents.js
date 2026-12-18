const { randomUUID } = require("node:crypto");

function createStudyStableEvents(pool, complete) {
  async function enqueue({ studyId, studyInstanceUid, accessionNumber }) {
    await pool.query(`INSERT INTO study_stable_events (study_id, study_uid, accession_number)
      VALUES ($1, $2, $3) ON CONFLICT (study_id, study_uid) DO NOTHING`,
    [studyId, studyInstanceUid, accessionNumber || null]);
  }

  async function processNext() {
    const lease = randomUUID();
    const { rows: [event] } = await pool.query(`WITH next_event AS (
      SELECT study_id, study_uid FROM study_stable_events
      WHERE outcome IS NULL AND available_at <= now()
      ORDER BY available_at, study_id, study_uid LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE study_stable_events AS e SET attempts = attempts + 1,
      available_at = now() + interval '5 minutes', lease_id = $1
    FROM next_event AS n WHERE e.study_id = n.study_id AND e.study_uid = n.study_uid
    RETURNING e.*`, [lease]);
    if (!event) return false;
    let outcome;
    try {
      outcome = await complete({ studyInstanceUid: event.study_uid, accessionNumber: event.accession_number });
    } catch {
      const delay = Math.min(300, 2 ** Math.min(event.attempts, 9));
      await pool.query(`UPDATE study_stable_events
        SET available_at = now() + make_interval(secs => $2), lease_id = NULL WHERE lease_id = $1`, [lease, delay]);
      console.warn("Stable study completion deferred for retry");
      return true;
    }
    await pool.query(`UPDATE study_stable_events SET outcome = $2, finished_at = now(),
      lease_id = NULL WHERE lease_id = $1`, [lease, outcome]);
    return true;
  }

  function start() {
    async function poll() {
      let delay = 2000;
      try {
        if (await processNext()) delay = 50;
      } catch {
        console.error("Stable study worker cannot reach its event store");
      }
      setTimeout(poll, delay).unref();
    }
    void poll();
  }

  return { enqueue, processNext, start };
}

module.exports = { createStudyStableEvents };
