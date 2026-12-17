// Supporting documents a live-animal listing needs for MAO review.
//
// Every live animal needs a Veterinary Health Certificate from the
// Municipal or Provincial Veterinarian. Large animals (cattle, carabao,
// horses) also need proof of ownership: the Certificate of Ownership /
// Transfer of Large Cattle (CTLC) from the Municipal Treasurer, which the
// Anti-Cattle Rustling Law requires before they can be sold. Backyard farm
// products (eggs, fruits, vegetables, ...) need no document.
//
// Each uploaded document is stored with its type, as
// [{ type: "vet_health", url }, { type: "ownership", url }]. Listings
// posted before this kept a plain list of URLs holding one barangay health
// certificate; those read back as type "barangay_health", which no longer
// meets the requirement on its own.
//
// Mirrors frontend/src/utils/livestockDocRequirements.js — keep both in sync.
const { getCategory } = require("./productCatalog");

const DOCUMENT_TYPES = {
  vet_health: {
    label: "Veterinary health certificate",
    issuer: "Municipal or Provincial Veterinarian",
  },
  ownership: {
    label: "Certificate of ownership / transfer of large cattle",
    issuer: "Municipal Treasurer's Office (CTLC)",
  },
  // Optional, for farm products (a permit or certificate the farmer has).
  supporting: {
    label: "Supporting document",
    issuer: "Any permit or certificate",
  },
  barangay_health: {
    label: "Barangay health certificate",
    issuer: "Barangay",
    legacy: true,
  },
};

const LARGE_ANIMALS = ["cattle", "carabao", "horse"];

const isLargeAnimal = (type) => LARGE_ANIMALS.includes(String(type || "").trim().toLowerCase());

// The document types a listing must have, in upload order, or null when
// none is required.
function getDocumentRequirement(type, category) {
  if (getCategory(type, category) !== "livestock") return null;
  return { documents: isLargeAnimal(type) ? ["vet_health", "ownership"] : ["vet_health"] };
}

// A listing's stored documents as [{ type, url }], whatever form they were
// saved in. Unknown entries are dropped.
function normalizeDocuments(stored) {
  let list = stored;
  if (typeof stored === "string") {
    try {
      list = JSON.parse(stored);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];

  return list
    .map((entry) => {
      if (typeof entry === "string") return { type: "barangay_health", url: entry };
      if (entry && typeof entry.url === "string" && DOCUMENT_TYPES[entry.type]) {
        return { type: entry.type, url: entry.url };
      }
      return null;
    })
    .filter(Boolean);
}

// Required document types the listing doesn't have yet.
function getMissingDocuments(type, category, documents) {
  const requirement = getDocumentRequirement(type, category);
  if (!requirement) return [];
  const have = new Set(normalizeDocuments(documents).map((d) => d.type));
  return requirement.documents.filter((key) => !have.has(key));
}

const documentLabel = (key) => (DOCUMENT_TYPES[key] ? DOCUMENT_TYPES[key].label : "Supporting document");

function formatRequirementMessage(type, category, missing) {
  const requirement = getDocumentRequirement(type, category);
  if (!requirement) return null;
  const keys = missing && missing.length ? missing : requirement.documents;
  const names = keys.map((key) => `the ${documentLabel(key)}`);
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
  return `${type} listings require ${list} — please attach ${keys.length > 1 ? "each one" : "it"}.`;
}

module.exports = {
  DOCUMENT_TYPES,
  isLargeAnimal,
  getDocumentRequirement,
  normalizeDocuments,
  getMissingDocuments,
  documentLabel,
  formatRequirementMessage,
};
