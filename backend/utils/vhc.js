// The Veterinary Health Certificate (VHC) of a live-animal listing, as the
// farmer enters and sees it. Its file is the listing's "vet_health"
// document; its details are the vhc_* columns (migration 0034).
//
// Validation mirrors frontend/src/utils/vhc.js — keep both in sync.
const { normalizeDocuments, getMissingDocuments, documentLabel } = require("./livestockDocRequirements");
const { getCategory } = require("./productCatalog");
const { withSignedDocuments } = require("./privateFiles");

const VHC_LABEL = "Veterinary Health Certificate (VHC)";
const VHC_MAX_FILE_BYTES = 5 * 1024 * 1024;
const VHC_MIME_TYPES = ["image/jpeg", "image/png", "application/pdf"];

// [request field, column, label, longest text (dates have none)]
const VHC_FIELDS = [
  ["vhcNumber", "vhc_number", "Certificate number", 50],
  ["vhcVetName", "vhc_vet_name", "Issuing veterinarian name", 100],
  ["vhcPrcLicense", "vhc_prc_license", "Veterinarian PRC license number", 20],
  ["vhcHeadCount", "vhc_head_count", "Number of animals covered", 5],
  ["vhcIssuedOn", "vhc_issued_on", "Date issued"],
  ["vhcExpiresOn", "vhc_expires_on", "Expiry date"],
];
const VHC_COLUMNS = VHC_FIELDS.map(([, column]) => column);

// A DATE column as YYYY-MM-DD. mysql2 returns it as local midnight, so
// sending it as JSON directly would shift it by a day.
const toDateString = (value) => {
  if (!value) return null;
  if (typeof value === "string") return value.slice(0, 10);
  const pad = (n) => String(n).padStart(2, "0");
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
};

// Today in the Philippines, whatever time zone the server runs in.
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());

const isRealDate = (text) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
};

const storedVhc = (row) =>
  Object.fromEntries(
    VHC_COLUMNS.map((column) => [
      column,
      column.endsWith("_on") ? toDateString(row[column]) : row[column] == null ? null : String(row[column]),
    ])
  );

// The VHC details sent by the form as columns, blank ones as null.
const readVhc = (body) =>
  Object.fromEntries(VHC_FIELDS.map(([field, column]) => [column, String(body[field] ?? "").trim() || null]));

const vhcChanged = (before, after) => VHC_COLUMNS.some((column) => before[column] !== after[column]);

// An error message, or null when the details are valid.
const validateVhc = (vhc) => {
  for (const [, column, label, max] of VHC_FIELDS) {
    if (!vhc[column]) return `${label} is required for the ${VHC_LABEL}`;
    if (max && vhc[column].length > max) return `${label} must be ${max} characters or fewer`;
    if (!max && !isRealDate(vhc[column])) return `${label} must be a valid date`;
  }
  if (!/^\d[\d-]*$/.test(vhc.vhc_prc_license)) {
    return "Veterinarian PRC license number must contain numbers only";
  }
  if (!/^[1-9]\d*$/.test(vhc.vhc_head_count)) return "Number of animals covered must be a whole number of at least 1";
  if (vhc.vhc_expires_on <= vhc.vhc_issued_on) return "Expiry date must be after the date issued";
  return null;
};

// Extra rules for a certificate being submitted now (not for one already
// saved, so an expired one doesn't block fixing a listing's other details).
const validateNewVhc = (vhc) => {
  const error = validateVhc(vhc);
  if (error) return error;
  if (vhc.vhc_issued_on > today()) return "Date issued can't be in the future";
  if (vhc.vhc_expires_on < today()) return "This certificate has already expired — please upload a current VHC";
  return null;
};

// A listing can't offer more animals than its certificate covers.
const validateHeadCount = (vhc, quantity) =>
  vhc.vhc_head_count && Number(quantity) > Number(vhc.vhc_head_count)
    ? `The ${VHC_LABEL} covers ${vhc.vhc_head_count} animal(s), but the listing offers ${quantity}`
    : null;

const isVhcExpired = (listing) => {
  const expires = toDateString(listing.vhc_expires_on);
  return Boolean(expires) && expires < today();
};

const validateVhcFile = (file) => {
  if (!VHC_MIME_TYPES.includes(file.mimetype)) return `The ${VHC_LABEL} must be a JPG, PNG, or PDF file`;
  if (file.size > VHC_MAX_FILE_BYTES) return `The ${VHC_LABEL} file is too large. Maximum size is 5MB.`;
  return null;
};

// MAO reviews the listing as a whole, so the VHC's status follows the
// listing's. null for farm products. "Missing": no VHC was ever uploaded
// (a listing posted before it was required).
const getVhcStatus = (listing) => {
  if (getCategory(listing.livestock_type, listing.category) !== "livestock") return null;
  if (listing.status === "Rejected" || listing.status === "Flagged") return "Rejected";
  if (!normalizeDocuments(listing.documents).some((doc) => doc.type === "vet_health")) return "Missing";
  const expires = toDateString(listing.vhc_expires_on);
  if (expires && expires < today()) return "Expired";
  return listing.status === "Available" || listing.status === "Sold" ? "Approved" : "Pending";
};

// Why a live animal can't be sold yet, or null when its health documents
// are complete: every required document on file (the VHC, plus the CTLC for
// large animals), every VHC detail filled in, the VHC not expired, and the
// listing not offering more animals than the VHC covers. Checked when MAO
// approves a listing and when a buyer starts a deal. Farm products: null.
const healthDocumentsProblem = (listing) => {
  if (getCategory(listing.livestock_type, listing.category) !== "livestock") return null;
  const missing = getMissingDocuments(listing.livestock_type, listing.category, listing.documents);
  if (missing.length) {
    const names = missing.map((key) => (key === "vet_health" ? `the ${VHC_LABEL}` : `the ${documentLabel(key)}`));
    return `This ${String(listing.livestock_type).toLowerCase()} listing is missing ${names.join(" and ")}`;
  }
  const vhc = storedVhc(listing);
  const detailError = validateVhc(vhc);
  if (detailError) return `The ${VHC_LABEL} is incomplete: ${detailError}`;
  if (isVhcExpired(listing)) return `The ${VHC_LABEL} expired on ${vhc.vhc_expires_on}`;
  return listing.quantity == null ? null : validateHeadCount(vhc, listing.quantity);
};

// A listing row as its farmer sees it: dates as YYYY-MM-DD, plus vhc_status.
const withVhc = (listing, documentsRequired = true) => {
  const status = getVhcStatus(listing);
  return {
    ...listing,
    ...("documents" in listing ? { documents: withSignedDocuments(listing.documents) } : {}),
    ...storedVhc(listing),
    vhc_status: status === "Missing" && !documentsRequired ? null : status,
  };
};

module.exports = {
  healthDocumentsProblem,
  VHC_LABEL,
  VHC_COLUMNS,
  today,
  VHC_MIME_TYPES,
  VHC_MAX_FILE_BYTES,
  storedVhc,
  readVhc,
  vhcChanged,
  validateVhc,
  validateNewVhc,
  validateVhcFile,
  validateHeadCount,
  isVhcExpired,
  getVhcStatus,
  withVhc,
};
