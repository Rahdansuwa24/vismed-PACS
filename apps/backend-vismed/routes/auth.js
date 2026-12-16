const express = require("express");
const { randomBytes, randomUUID } = require("node:crypto");
const { addStaff, checkPassword, hashPassword, hash, isPassword, isPatientId, isUsername,
  normalizeUsername, STAFF, SESSION, SESSION_MS, VIEWER, VIEWER_PATH } = require("../services/auth");

function createAuthRouter(auth) {
  const router = express.Router();
  let nextCleanup = 0;
  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!auth.pool) return res.status(503).json({ error: "Autentikasi membutuhkan database vismed_app" });
    return next();
  });
  router.use(auth.sameOrigin);
  const handle = (handler) => async (req, res) => {
    try {
      await handler(req, res);
    } catch (error) {
      if (error.code === "23505") return res.status(409).json({ error: "Akun atau pengaitan sudah tersedia" });
      return res.status(error.statusCode || 503).json({
        error: error.statusCode ? error.message : "Layanan akun belum tersedia",
      });
    }
  };

  router.post("/register", handle(async (req, res) => {
    const { patientID, password, confirmation } = req.body || {};
    if (!isPatientId(patientID) || !isPassword(password) || password !== confirmation) {
      return res.status(400).json({ error: "Isi nomor RM dan konfirmasi password yang sama (12–128 karakter)" });
    }
    if (!await auth.consumeLogin(`register:${req.ip}`, 8)) return res.sendStatus(429);
    const key = `patient:${patientID.toLowerCase()}`;
    const registrationCode = randomBytes(12).toString("base64url");
    const { rows: [existing] } = await auth.pool.query(
      "SELECT id, password_hash, active, requested_patient_id FROM users WHERE username = $1", [key]);
    if (existing) {
      const passwordMatches = await checkPassword(password, existing.password_hash);
      if (passwordMatches && !existing.active && existing.requested_patient_id === patientID) {
        await auth.pool.query("UPDATE users SET activation_code_hash = $2 WHERE id = $1 AND NOT active",
          [existing.id, hash(registrationCode)]);
      }
    } else {
      await auth.pool.query(`INSERT INTO users (id, username, password_hash, role, requested_patient_id, activation_code_hash)
        VALUES ($1, $2, $3, 'PATIENT', $4, $5) ON CONFLICT DO NOTHING`,
      [randomUUID(), key, await hashPassword(password), patientID, hash(registrationCode)]);
    }
    return res.status(202).json({ status: "PENDING", registrationCode });
  }));

  router.post("/login", handle(async (req, res) => {
    const { kind, username, password } = req.body || {};
    const normalized = normalizeUsername(username);
    const patient = kind === "patient";
    if ((!patient && kind !== "staff") ||
        !(patient ? isPatientId(normalized) : isUsername(normalized)) ||
        typeof password !== "string" || password.length > 128) return res.sendStatus(401);
    const key = patient ? `patient:${normalized}` : normalized;
    if (auth.clock() >= nextCleanup) {
      nextCleanup = auth.clock() + 60000;
      await auth.pool.query("DELETE FROM auth_limits WHERE expires_at <= now()");
      await auth.pool.query("DELETE FROM auth_sessions WHERE expires_at <= now()");
    }
    if (!await auth.consumeLogin(`ip:${req.ip}`, 35) ||
        !await auth.consumeLogin(`account:${key}`, 8)) return res.sendStatus(429);
    const { rows: [user] } = await auth.pool.query(
      "SELECT id, username, password_hash, active, role, patient_id FROM users WHERE username = $1", [key]);
    if (!await checkPassword(password, user?.password_hash) || !user.active ||
        (patient ? user.role !== "PATIENT" || !user.patient_id : !STAFF.includes(user.role))) {
      return res.status(401).json({ error: "Login tidak berhasil. Akun pasien perlu diaktifkan petugas." });
    }
    const token = randomBytes(32).toString("base64url");
    const previous = req.cookies?.[SESSION];
    if (typeof previous === "string" && previous.length === 43) {
      await auth.pool.query("DELETE FROM auth_sessions WHERE id = $1", [hash(previous)]);
    }
    await auth.pool.query(`INSERT INTO auth_sessions (id, user_id, expires_at)
      VALUES ($1, $2, now() + interval '8 hours')`, [hash(token), user.id]);
    await auth.pool.query("DELETE FROM auth_limits WHERE key = $1", [hash(`account:${key}`)]);
    res.clearCookie(VIEWER, { ...auth.cookie, path: VIEWER_PATH });
    res.cookie(SESSION, token, { ...auth.cookie, path: "/", maxAge: SESSION_MS });
    return res.json({ role: user.role, username: patient ? user.patient_id : user.username });
  }));

  router.get("/session", auth.requireRole(), (req, res) => res.json({
    role: req.user.role, username: req.user.patient_id || req.user.username,
  }));
  router.post("/logout", handle(async (req, res) => {
    const previous = req.cookies?.[SESSION];
    if (typeof previous === "string" && previous.length === 43) {
      await auth.pool.query("DELETE FROM auth_sessions WHERE id = $1", [hash(previous)]);
    }
    res.clearCookie(SESSION, { ...auth.cookie, path: "/" });
    res.clearCookie(VIEWER, { ...auth.cookie, path: VIEWER_PATH });
    res.sendStatus(204);
  }));
  router.get("/patients/pending", auth.requireRole("ADMIN"), handle(async (_req, res) => {
    const { rows } = await auth.pool.query(`SELECT id, requested_patient_id, created_at
      FROM users WHERE role = 'PATIENT' AND NOT active ORDER BY created_at LIMIT 100`);
    res.json(rows);
  }));
  router.post("/patients/:id/activate", auth.requireRole("ADMIN"), handle(async (req, res) => {
    const { patientID, issuer = "", identityVerified, registrationCode } = req.body || {};
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(req.params.id) ||
        !isPatientId(patientID) || ![true, "yes"].includes(identityVerified) ||
        typeof registrationCode !== "string" || !/^[A-Za-z0-9_-]{16}$/.test(registrationCode) ||
        typeof issuer !== "string" || !/^[\x20-\x7e]{0,64}$/.test(issuer)) return res.sendStatus(400);
    const { rowCount } = await auth.pool.query(`UPDATE users SET
      active = true, patient_id = $2, patient_issuer = $3, activated_by = $4, activated_at = now(),
      activation_code_hash = NULL
      WHERE id = $1 AND role = 'PATIENT' AND NOT active AND requested_patient_id = $2 AND activation_code_hash = $5`,
    [req.params.id, patientID, issuer.trim(), req.user.id, hash(registrationCode)]);
    return res.sendStatus(rowCount ? 204 : 404);
  }));
  router.post("/staff", auth.requireRole("ADMIN"), handle(async (req, res) => {
    const { username, password, role } = req.body || {};
    await addStaff(auth.pool, normalizeUsername(username), password, role);
    res.sendStatus(201);
  }));
  return router;
}

module.exports = { createAuthRouter };
