const { getConfig } = require("../../config/env");

/**
 * Create an optional MySQL simulation client for RIS worklist persistence.
 * Logs a warning and stays inactive when the mysql2 driver is not installed.
 */
function createSimDbClient({
  dbConfig = getConfig().simDb,
  driverLoader = () => require("mysql2"),
  logger = console,
} = {}) {
  let connection = null;

  try {
    const mysql = driverLoader();
    connection = mysql.createConnection({
      host: dbConfig.host,
      user: dbConfig.user,
      password: dbConfig.password,
      database: dbConfig.database,
    });
  } catch (err) {
    logger.warn("MYSQL SIMULASI NONAKTIF:", err.message);
  }

  function savePatient(record) {
    if (!connection) {
      return Promise.resolve({ skipped: true });
    }

    return new Promise((resolve) => {
      connection.query(
        `INSERT INTO pasien
          (patient_id, nama, birth_date, sex, accession_number, procedure_desc, schedule_date, schedule_time)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          record.patientID,
          record.patientName,
          record.birthDate,
          record.sex,
          record.accessionNumber,
          record.procedureDesc,
          record.scheduleDate,
          record.scheduleTime,
        ],
        (err) => {
          if (err) {
            logger.error("MYSQL SIMULASI ERROR:", err.message);
            return resolve({ error: err.message });
          }
          return resolve({ saved: true });
        }
      );
    });
  }

  return {
    isEnabled: Boolean(connection),
    savePatient,
  };
}

module.exports = {
  createSimDbClient,
};
