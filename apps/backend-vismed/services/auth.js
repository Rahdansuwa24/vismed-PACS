const { createHash, createHmac, randomBytes, randomUUID, scrypt, timingSafeEqual } = require("node:crypto");
const { promisify } = require("node:util");

const derive = promisify(scrypt);
const SCRYPT = { N: 2 ** 17, r: 8, p: 1, maxmem: 144 * 1024 ** 2 };
const SESSION = "vismed_session";
const VIEWER = "vismed_viewer";
const VIEWER_PATH = "/pacs/patient-dicomweb";
const SESSION_MS = 8 * 60 * 60 * 1000;
const VIEWER_MS = 5 * 60 * 1000;
const STAFF = ["ADMIN", "RADIOGRAPHER", "DOCTOR"];
const anonymousSalt = randomBytes(16);
let passwordsInFlight = 0;

const hash = (value) => createHash("sha256").update(value).digest("hex");
const isPassword = (value) => typeof value === "string" && value.length >= 12 && value.length <= 128;
const isPatientId = (value) => typeof value === "string" && /^[A-Za-z0-9._-]{1,64}$/.test(value);
const isUsername = (value) => typeof value === "string" && /^[a-z0-9._@-]{3,80}$/.test(value);
const normalizeUsername = (value) => typeof value === "string" ? value.trim().toLowerCase() : "";
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const safeMethods = new Set(["GET", "HEAD"]);

async function passwordKey(password, salt) {
  if (passwordsInFlight >= 2) {
    throw Object.assign(new Error("Autentikasi sedang sibuk"), { statusCode: 503 });
  }
  passwordsInFlight += 1;
  try {
    return await derive(password, salt, 32, SCRYPT);
  } finally {
    passwordsInFlight -= 1;
  }
}

async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await passwordKey(password, salt);
  return `${salt.toString("hex")}:${key.toString("hex")}`;
}

async function checkPassword(password, stored) {
  const [salt, expected] = (stored || "").split(":");
  const actual = await passwordKey(password, salt ? Buffer.from(salt, "hex") : anonymousSalt);
  return /^[a-f0-9]{64}$/.test(expected || "") && timingSafeEqual(actual, Buffer.from(expected, "hex"));
}

function createAuth(pool, { secret, origin, secure = true, clock = Date.now } = {}) {
  if (pool && Buffer.byteLength(secret || "") < 32) throw new Error("VISMED_VIEWER_SECRET minimal 32 byte");
  const cookie = { httpOnly: true, secure, sameSite: "strict" };
  const hmac = (encoded) => createHmac("sha256", secret).update(encoded).digest();
  const configuredOrigin = origin ? new URL(origin).origin : null;

  function sameOrigin(req, res, next) {
    if (safeMethods.has(req.method)) return next();
    const expected = configuredOrigin || `${secure ? "https" : "http"}://${req.get("host")}`;
    if (req.get("origin") !== expected) return res.sendStatus(403);
    return next();
  }

  async function loadSession(req) {
    const token = req.cookies?.[SESSION];
    if (!pool || typeof token !== "string" || !tokenPattern.test(token)) return null;
    const { rows: [user] } = await pool.query(`SELECT u.id, u.username, u.role, u.patient_id,
      u.patient_issuer, s.id AS session_id, s.expires_at
      FROM auth_sessions s JOIN users u ON s.user_id = u.id
      WHERE s.id = $1 AND s.expires_at > now() AND u.active AND u.password_hash IS NOT NULL`, [hash(token)]);
    return user || null;
  }

  function requireRole(...roles) {
    return async (req, res, next) => {
      try {
        res.set("Cache-Control", "no-store");
        req.user = await loadSession(req);
        if (!req.user) return res.sendStatus(401);
        if (roles.length && !roles.includes(req.user.role)) return res.sendStatus(403);
        return next();
      } catch {
        return res.sendStatus(503);
      }
    };
  }

  function signViewer(user, studyUid, orthancId) {
    const now = clock();
    const exp = Math.min(now + VIEWER_MS, new Date(user.expires_at).getTime());
    const body = Buffer.from(JSON.stringify({
      aud: "vismed-patient-dicomweb", sid: user.session_id, patientID: user.patient_id,
      role: "PATIENT", allowed_study_uids: [studyUid], orthancId, exp,
    })).toString("base64url");
    return { token: `${body}.${hmac(body).toString("base64url")}`, exp };
  }

  function viewerScope(req) {
    const token = req.cookies?.[VIEWER];
    if (typeof token !== "string" || token.length > 3800) return null;
    const [body, signature, extra] = token.split(".");
    if (!body || !tokenPattern.test(signature || "") || extra !== undefined) return null;
    if (!timingSafeEqual(hmac(body), Buffer.from(signature, "base64url"))) return null;
    try {
      const claims = JSON.parse(Buffer.from(body, "base64url").toString());
      if (claims.aud === "vismed-patient-dicomweb" && claims.sid === req.user.session_id &&
          claims.patientID === req.user.patient_id && claims.role === req.user.role &&
          Number.isFinite(claims.exp) && claims.exp > clock() && Array.isArray(claims.allowed_study_uids)) return claims;
    } catch {
      return null;
    }
    return null;
  }

  function setViewer(res, user, studyUid, orthancId) {
    const { token, exp } = signViewer(user, studyUid, orthancId);
    res.cookie(VIEWER, token, { ...cookie, path: VIEWER_PATH, maxAge: Math.max(0, exp - clock()) });
    return new Date(exp).toISOString();
  }

  async function consumeLogin(key, max) {
    const { rows } = await pool.query(`INSERT INTO auth_limits (key, attempts, expires_at)
      VALUES ($1, 1, now() + interval '15 minutes')
      ON CONFLICT (key) DO UPDATE SET
        attempts = CASE WHEN auth_limits.expires_at <= now() THEN 1 ELSE auth_limits.attempts + 1 END,
        expires_at = CASE WHEN auth_limits.expires_at <= now() THEN EXCLUDED.expires_at ELSE auth_limits.expires_at END
      WHERE auth_limits.expires_at <= now() OR auth_limits.attempts < $2
      RETURNING attempts`, [hash(key), max]);
    return rows.length > 0;
  }

  return { pool, requireRole, sameOrigin, signViewer, viewerScope, setViewer, cookie, consumeLogin, clock };
}

async function addStaff(pool, username, password, role) {
  if (!isUsername(username) || !isPassword(password) || !STAFF.includes(role)) {
    throw Object.assign(new Error("Username, role pegawai, atau password tidak valid (12–128 karakter)"), { statusCode: 400 });
  }
  await pool.query(`INSERT INTO users (id, username, password_hash, role, active)
    VALUES ($1, $2, $3, $4, true)`, [randomUUID(), username, await hashPassword(password), role]);
}

module.exports = {
  createAuth, addStaff, checkPassword, hashPassword, hash, isPassword, isPatientId, isUsername,
  normalizeUsername, STAFF, SESSION, SESSION_MS, VIEWER, VIEWER_PATH, safeMethods,
};
