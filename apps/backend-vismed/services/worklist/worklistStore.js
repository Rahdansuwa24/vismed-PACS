const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

function createWorklistStore(directory = process.env.MWL_STORE_DIR || path.join(__dirname, "../../tmp/mwl")) {
  const file = path.join(directory, "worklist.json");
  let queue = Promise.resolve();

  async function read() {
    try {
      return JSON.parse(await fs.readFile(file, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      return { orders: [], mappings: [], observations: [] };
    }
  }

  async function save(state) {
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    const temporary = path.join(directory, `${randomUUID()}.tmp`);
    try {
      await fs.writeFile(temporary, JSON.stringify(state), { flag: "wx", mode: 0o600 });
      await fs.rename(temporary, file);
    } finally {
      await fs.rm(temporary, { force: true });
    }
  }

  function run(operation) {
    const result = queue.then(async () => operation(await read(), save));
    queue = result.catch(() => {});
    return result;
  }

  return { read, run };
}

module.exports = { createWorklistStore };
