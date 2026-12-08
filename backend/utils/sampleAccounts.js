// The sample accounts made by scripts/seed.js have ordinary-looking Gmail
// addresses that may belong to real people, so nothing is ever emailed to
// them. The seed script writes their addresses to this file (never
// committed; it only exists where the sample data was added).

const fs = require("fs");
const path = require("path");

const SAMPLE_ACCOUNTS_FILE = path.resolve(__dirname, "..", "scripts", "seed-files", "sample-accounts.json");

const readSampleEmails = () => {
  try {
    return JSON.parse(fs.readFileSync(SAMPLE_ACCOUNTS_FILE, "utf8")).map((email) => String(email).toLowerCase());
  } catch (error) {
    return [];
  }
};

const isSampleEmail = (email) => readSampleEmails().includes(String(email || "").toLowerCase());

module.exports = { SAMPLE_ACCOUNTS_FILE, readSampleEmails, isSampleEmail };
