const express = require("express");
const axios = require("axios");
const { pipeline } = require("node:stream/promises");
const { getConfig } = require("../config/env");
const { safeMethods } = require("../services/auth");
const { hasUniqueStudy } = require("../services/integrations/orthancClient");

const UID = /^(0|[1-9]\d*)(\.(0|[1-9]\d*))+$/;
const isUid = (value) => typeof value === "string" && value.length <= 64 && UID.test(value);
const STAFF = ["DOCTOR", "RADIOGRAPHER"];
const QIDO_SUFFIXES = new Set(["", "series", "instances"]);
const VARIANTS = new Set(["metadata", "rendered", "thumbnail"]);
const PATIENT_PREFIX = "/pacs/patient-dicomweb";

function studyPath(pathname) {
  const parts = pathname.split("/").slice(1);
  if (parts.at(-1) === "") parts.pop();
  if (parts.shift() !== "studies") return null;
  if (!parts.length) return { search: true, collection: true };
  const uid = parts.shift();
  if (!isUid(uid)) return null;
  const resource = parts.join("/");
  if (/^bulkdata\/[a-f0-9]{8}$/i.test(resource)) return { uid };
  if (QIDO_SUFFIXES.has(resource) || VARIANTS.has(resource)) {
    return { uid, search: resource === "series" || resource === "instances", metadata: resource === "metadata",
      resource: resource === "" };
  }
  if (parts.shift() !== "series" || !isUid(parts.shift())) return null;
  if (!parts.length) return { uid, resource: true };
  if (parts.length === 2 && parts[0] === "bulkdata" && /^[a-f0-9]{8}$/i.test(parts[1])) return { uid };
  if (parts.length === 1 && (parts[0] === "instances" || VARIANTS.has(parts[0]))) {
    return { uid, search: parts[0] === "instances", metadata: parts[0] === "metadata" };
  }
  if (parts.shift() !== "instances" || !isUid(parts.shift())) return null;
  if (!parts.length) return { uid, resource: true };
  if (parts.length === 1 && VARIANTS.has(parts[0])) return { uid, metadata: parts[0] === "metadata" };
  if (parts.shift() === "frames" && /^\d+(?:,\d+)*$/.test(parts[0] || "") &&
      (parts.length === 1 || (parts.length === 2 && ["rendered", "thumbnail"].includes(parts[1])))) {
    return { uid };
  }
  if (/^bulk(?:data)?\/(?:[a-f0-9]{8}|\d+)(?:\/(?:[a-f0-9]{8}|\d+))*$/i.test(resource.split("/").slice(4).join("/"))) {
    return { uid };
  }
  return null;
}

function rewriteUri(value, uid, pathname) {
  if (typeof value !== "string" || !uid) return undefined;
  let parsed;
  try {
    const base = value.startsWith("series/") ? `/dicom-web/studies/${uid}/` : `/dicom-web${pathname}`;
    parsed = new URL(value, `http://dicom.invalid${base}`);
  } catch {
    return undefined;
  }
  if (!["http:", "https:"].includes(parsed.protocol) || parsed.search || parsed.hash ||
      !parsed.pathname.startsWith("/dicom-web/")) return undefined;
  const target = parsed.pathname.slice("/dicom-web".length);
  return studyPath(target)?.uid === uid ? PATIENT_PREFIX + target : undefined;
}

function rewriteDataset(value, uid, path) {
  if (Array.isArray(value)) return value.map((entry) => rewriteDataset(entry, uid, path));
  if (!value || typeof value !== "object") return value;
  const fields = [];
  for (const [key, data] of Object.entries(value)) {
    if (key === "BulkDataURI") {
      const uri = rewriteUri(data, uid, path);
      if (uri) fields.push([key, uri]);
    } else if (key.toUpperCase() === "00081190" && Array.isArray(data?.Value)) {
      const urls = data.Value.map((entry) => rewriteUri(entry, uid, path)).filter(Boolean);
      if (urls.length) fields.push([key, { vr: data.vr, Value: urls }]);
    } else {
      fields.push([key, rewriteDataset(data, uid, path)]);
    }
  }
  return Object.fromEntries(fields);
}

function createDicomwebRouter({ auth, scoped = false, configProvider = getConfig, http = axios, verifyStudy = hasUniqueStudy }) {
  const router = express.Router();
  router.use(auth.requireRole(...(scoped ? ["PATIENT"] : STAFF)));
  router.use(auth.sameOrigin);
  router.use(async (req, res) => {
    const read = safeMethods.has(req.method);
    if (!read && (scoped || req.user.role !== "RADIOGRAPHER" ||
        !["POST", "PUT", "DELETE"].includes(req.method))) return res.sendStatus(403);
    // Express keeps the received path separate from the parsed query. Accept only DICOM path components.
    const [pathname, rawQuery] = req.url.split(/\?(.*)/s);
    if (!/^\/[A-Za-z0-9.,/-]+$/.test(pathname) || pathname.includes("//")) return res.sendStatus(403);
    const route = studyPath(pathname);
    if (!route || (!read && !route.resource && !route.collection) ||
        (req.method === "POST" && !(route.collection || pathname === `/studies/${route.uid}`)) ||
        (req.method !== "POST" && !read && route.collection)) return res.sendStatus(403);
    if (req.method === "POST" && !/^multipart\/related\s*;/i.test(req.get("content-type") || "")) {
      return res.sendStatus(415);
    }
    const query = new URLSearchParams(rawQuery);
    let uid = route.uid;
    let scope;
    if (scoped) {
      scope = auth.viewerScope(req);
      if (!scope) return res.sendStatus(401);
      if (route.collection) {
        const uids = [...query].filter(([name]) => /^(StudyInstanceUID|0020000D)$/i.test(name));
        if (uids.length > 1) return res.sendStatus(403);
        uid = uids.length ? uids[0][1] : scope.allowed_study_uids[0];
        if (!isUid(uid) || !scope.allowed_study_uids.includes(uid)) return res.sendStatus(403);
        for (const [name] of uids) query.delete(name);
        query.set("StudyInstanceUID", uid);
      } else if (!scope.allowed_study_uids.includes(uid)) {
        return res.sendStatus(403);
      }
      const allowedQuery = route.collection ? ["StudyInstanceUID", "includefield", "limit", "offset"]
        : route.search ? ["includefield", "limit", "offset"] : [];
      if ([...query.keys()].some((name) => !allowedQuery.includes(name))) return res.sendStatus(403);
    }

    const json = scoped && (route.search || route.metadata);
    const headers = {};
    for (const name of ["accept", "range", "content-type", "content-length"]) {
      if (req.get(name)) headers[name] = req.get(name);
    }
    if (json) {
      headers.accept = "application/dicom+json";
      delete headers.range;
    }
    try {
      const config = configProvider();
      if (scoped && !await verifyStudy(uid, scope.orthancId, req.user.patient_id, config)) return res.sendStatus(403);
      const search = query.toString();
      const upstream = await http.request({
        method: req.method, url: `${config.orthancUrl}/dicom-web${pathname}${search ? `?${search}` : ""}`,
        headers, auth: config.orthancAuth, data: read ? undefined : req, maxRedirects: 0,
        timeout: 120000, maxBodyLength: Infinity, maxContentLength: 32 * 1024 * 1024,
        responseType: json ? "json" : "stream", validateStatus: () => true,
      });
      if (upstream.status < 200 || upstream.status >= 300) {
        upstream.data?.destroy?.();
        return res.sendStatus(upstream.status >= 400 && upstream.status < 500 && upstream.status !== 401
          ? upstream.status : 502);
      }
      res.status(upstream.status);
      if (req.method === "HEAD" || upstream.status === 204) {
        for (const name of ["content-type", "content-length", "accept-ranges"]) {
          if (upstream.headers[name]) res.set(name, upstream.headers[name]);
        }
        upstream.data?.destroy?.();
        return res.end();
      }
      if (json) {
        if (!Array.isArray(upstream.data)) return res.sendStatus(502);
        const rows = upstream.data.filter((row) => {
          const studyUid = row?.["0020000D"]?.Value?.[0];
          return route.collection ? studyUid === uid : !studyUid || studyUid === uid;
        });
        return res.type("application/dicom+json").json(rewriteDataset(rows, uid, pathname));
      }
      if (scoped && !/^(?:application\/(?:dicom|octet-stream|pdf)|multipart\/related|image\/(?:jpe?g|png|jp2|gif)|video\/(?:mp4|mpeg|quicktime))(?:;|$)/i
        .test(upstream.headers["content-type"] || "")) {
        upstream.data?.destroy?.();
        return res.sendStatus(502);
      }
      res.set("X-Content-Type-Options", "nosniff");
      for (const name of ["content-type", "content-range", "accept-ranges"]) {
        if (upstream.headers[name]) res.set(name, upstream.headers[name]);
      }
      await pipeline(upstream.data, res);
    } catch {
      if (!res.headersSent) return res.sendStatus(502);
      res.destroy();
    }
  });
  return router;
}

module.exports = { createDicomwebRouter, isUid };
