const { randomUUID } = require("node:crypto");
const { getBodyValue } = require("../../utils/requestHelpers");
const { REQUIRED_MWL_FIELDS, validateModality } = require("../../controllers/worklistController");
const { createWorklistStore } = require("./worklistStore");
const { createMwlInGateway, deleteMwlInGateway, runMwlHousekeeping } = require("../integrations/gatewayClient");

const DEMOGRAPHICS = ["patientID", "patientName", "birthDate", "sex"];
const SCHEDULING = ["accessionNumber", "procedureCode", "modality", "aet", "room",
  "procedureDesc", "scheduleDate", "scheduleTime", "radiologist"];
const ACTIONS = {
  schedule: ["PENDING"],
  reschedule: ["SCHEDULED"],
  demographics: ["PENDING", "SCHEDULED"],
  regenerate: ["SCHEDULED"],
  cancel: ["PENDING", "SCHEDULED"],
  complete: ["SCHEDULED"],
};
const RESULT_STATUS = { schedule: "SCHEDULED", cancel: "CANCELLED", complete: "COMPLETED" };

function fail(statusCode, message) {
  throw Object.assign(new Error(message), { statusCode });
}

function fields(body, keys) {
  return Object.fromEntries(keys.filter((key) => Object.hasOwn(body, key))
    .map((key) => [key, getBodyValue(body, key)]));
}

function applyMapping(mappings, order, input) {
  if (!order.procedureCode) return order;
  const mapping = mappings.find(({ procedureCode }) => procedureCode === order.procedureCode);
  if (!mapping) fail(400, "Master Mapping untuk kode tindakan belum tersedia");
  const { modality, stationAet, room, procedureDesc } = mapping;
  return { ...order, modality, aet: stationAet, room, procedureDesc, ...input };
}

function createWorklistLifecycle({
  store = createWorklistStore(),
  publish = createMwlInGateway,
  remove = deleteMwlInGateway,
  housekeeping = runMwlHousekeeping,
  now = () => new Date().toISOString(),
} = {}) {
  function create(body) {
    return store.run(async (state, save) => {
      const input = fields(body, [...DEMOGRAPHICS, ...SCHEDULING]);
      const order = {
        ...applyMapping(state.mappings, input, input),
        orderId: randomUUID(),
        status: "PENDING",
        createdAt: now(),
        audit: [],
      };
      state.orders.push(order);
      await save(state);
      return order;
    });
  }

  function change(orderId, action, body) {
    return store.run((state, save) => applyChange(state, save, orderId, action, body));
  }

  async function applyChange(state, save, orderId, action, body) {
    const index = state.orders.findIndex((order) => order.orderId === orderId);
    if (index < 0) fail(404, "Order tidak ditemukan");
    const order = state.orders[index];
    if (!Object.hasOwn(ACTIONS, action)) fail(404, "Aksi order tidak ditemukan");
    if (order.pending && order.pending.action !== action) {
      fail(409, "Ulangi operasi tertunda sebelum menjalankan aksi lain");
    }
    if (order.status === RESULT_STATUS[action] && ["cancel", "complete"].includes(action)) return order;
    if (!ACTIONS[action].includes(order.status)) fail(409, "Aksi tidak tersedia untuk status order ini");

    const input = fields(body, action === "demographics" ? DEMOGRAPHICS :
      ["schedule", "reschedule"].includes(action) ? SCHEDULING : []);
    let { next, publishFile, deleteFile } = order.pending || {};
    if (!next) {
      next = { ...order, ...input, status: RESULT_STATUS[action] || order.status };
      if (input.procedureCode !== undefined && input.procedureCode !== order.procedureCode) {
        next = applyMapping(state.mappings, next, input);
      }
      if (order.status === "SCHEDULED" && next.accessionNumber !== order.accessionNumber) {
        fail(400, "Accession Number terkunci setelah Schedule");
      }
      if (action === "demographics") {
        const changes = Object.keys(input).filter((key) => order[key] !== next[key])
          .map((key) => ({ field: key, before: order[key] ?? "", after: next[key] }));
        if (changes.length) next.audit = [...order.audit, { at: now(), changes }];
      }
      publishFile = next.status === "SCHEDULED";
      deleteFile = order.status === "SCHEDULED" && ["cancel", "complete"].includes(action);
      if (publishFile) {
        const missing = [...REQUIRED_MWL_FIELDS, "modality"].filter((key) => !next[key]);
        if (missing.length) fail(400, `Lengkapi atribut wajib: ${missing.join(", ")}`);
        next.modality = validateModality(next.modality);
        next.studyInstanceUid ||= `2.25.${BigInt(`0x${randomUUID().replaceAll("-", "")}`)}`;
        if (state.orders.some((other) => other.orderId !== orderId &&
          [other.status === "SCHEDULED" && other.accessionNumber, other.pending?.next.accessionNumber]
            .some((value) => value && value.toLowerCase() === next.accessionNumber.toLowerCase()))) {
          fail(409, "Accession Number sedang digunakan order lain");
        }
      }
    }
    if ((publishFile || deleteFile) && !order.pending) {
      state.orders[index] = { ...order, pending: { action, next, publishFile, deleteFile } };
      await save(state);
    }
    try {
      if (publishFile) {
        const result = await publish(next);
        if (result?.status !== "OK" || !result.studyInstanceUid) fail(502, "Gateway belum mengonfirmasi file MWL");
        next.studyInstanceUid = result.studyInstanceUid;
      }
      if (deleteFile && (await remove(order.accessionNumber))?.status !== "OK") {
        fail(502, "Gateway belum mengonfirmasi penghapusan MWL");
      }
    } catch (error) {
      if ([400, 409].includes(error.response?.status)) {
        state.orders[index] = { ...order };
        delete state.orders[index].pending;
        await save(state);
      }
      throw error;
    }
    state.orders[index] = next;
    await save(state);
    return next;
  }

  function completeStable({ studyInstanceUid, accessionNumber }) {
    return store.run(async (state, save) => {
      const order = state.orders.find((entry) =>
        entry.status === "SCHEDULED" && entry.studyInstanceUid === studyInstanceUid);
      const normalize = (value) => value?.trim().toLowerCase();
      if (order) {
        if (accessionNumber && normalize(order.accessionNumber) !== normalize(accessionNumber)) return "IGNORED";
        await applyChange(state, save, order.orderId, "complete", {});
        return "COMPLETED";
      }
      if (state.orders.some((entry) => entry.pending?.action === "schedule" &&
          entry.pending.next.studyInstanceUid === studyInstanceUid)) {
        fail(409, "Jadwal order masih tertunda");
      }
      return state.orders.some((entry) =>
        entry.status === "COMPLETED" && entry.studyInstanceUid === studyInstanceUid &&
        (!accessionNumber || normalize(entry.accessionNumber) === normalize(accessionNumber))) ? "COMPLETED" : "IGNORED";
    });
  }

  function saveMapping(procedureCode, body) {
    return store.run(async (state, save) => {
      const mapping = { procedureCode, ...fields(body, ["modality", "stationAet", "room", "procedureDesc"]) };
      if (["procedureCode", "modality", "stationAet", "room", "procedureDesc"].some((key) => !mapping[key])) {
        fail(400, "Kode tindakan, modalitas, AET, ruangan, dan deskripsi wajib diisi");
      }
      if (!/^[\x20-\x7e]{1,16}$/.test(mapping.stationAet) || /[\\[\]]/.test(mapping.stationAet)) {
        fail(400, "Station AET harus berisi 1–16 karakter AE yang valid");
      }
      mapping.modality = validateModality(mapping.modality);
      state.mappings = [...state.mappings.filter((entry) => entry.procedureCode !== procedureCode), mapping];
      await save(state);
      return mapping;
    });
  }

  function recordObservation(observation) {
    return store.run(async (state, save) => {
      const observations = [...state.observations, observation];
      const latest = observations.sort((a, b) => b.at.localeCompare(a.at));
      state.observations = latest.filter((entry, index) => latest.findIndex((item) =>
        item.target === entry.target && item.protocol === entry.protocol) === index);
      await save(state);
      return observation;
    });
  }

  return { create, change, saveMapping, read: store.read, recordObservation, completeStable,
    complete: (orderId) => change(orderId, "complete", {}),
    housekeeping: () => store.run(() => housekeeping()),
  };
}

module.exports = { createWorklistLifecycle };
