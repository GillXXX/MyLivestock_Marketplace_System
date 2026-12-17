// Supporting documents a live-animal listing needs for MAO review.
//
// Every live animal needs a Veterinary Health Certificate from the
// Municipal or Provincial Veterinarian. Large animals (cattle, carabao,
// horses) also need proof of ownership: the Certificate of Ownership /
// Transfer of Large Cattle (CTLC) from the Municipal Treasurer. Backyard
// farm products (eggs, fruits, vegetables, ...) need no document.
//
// Each document is stored with its type: [{ type: "vet_health", url }, ...].
// Listings posted before this kept plain URLs holding one barangay health
// certificate; those read back as type "barangay_health".
//
// Mirrors backend/utils/livestockDocRequirements.js — keep both in sync.
import { getCategory } from "./productCatalog";

export const DOCUMENT_TYPES = {
  vet_health: {
    label: "Veterinary health certificate",
    issuer: "Municipal or Provincial Veterinarian",
    hint: "Shows the animal was examined and is free from disease.",
  },
  ownership: {
    label: "Certificate of ownership / transfer of large cattle",
    issuer: "Municipal Treasurer's Office (CTLC)",
    hint: "Proves the animal is yours to sell. Required for cattle, carabao and horses.",
  },
  supporting: {
    label: "Supporting document",
    issuer: "Any permit or certificate",
    hint: "Optional for farm products.",
  },
  barangay_health: {
    label: "Barangay health certificate",
    issuer: "Barangay",
    hint: "Accepted on older listings only.",
    legacy: true,
  },
};

const LARGE_ANIMALS = ["cattle", "carabao", "horse"];

export const isLargeAnimal = (type) => LARGE_ANIMALS.includes(String(type || "").trim().toLowerCase());

// The document types a listing must have, in upload order, or null when
// none is required.
export function getDocumentRequirement(type, category) {
  if (getCategory(type, category) !== "livestock") return null;
  return { documents: isLargeAnimal(type) ? ["vet_health", "ownership"] : ["vet_health"] };
}

// A listing's stored documents as [{ type, url }], whatever form they were
// saved in.
export function normalizeDocuments(stored) {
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
export function getMissingDocuments(type, category, documents) {
  const requirement = getDocumentRequirement(type, category);
  if (!requirement) return [];
  const have = new Set(normalizeDocuments(documents).map((d) => d.type));
  return requirement.documents.filter((key) => !have.has(key));
}

export const documentLabel = (key) =>
  DOCUMENT_TYPES[key] ? DOCUMENT_TYPES[key].label : "Supporting document";

// "Requires the Veterinary health certificate." /
// "Requires the Veterinary health certificate and the Certificate of ...".
export function formatRequirementMessage(type, category, missing) {
  const requirement = getDocumentRequirement(type, category);
  if (!requirement) return null;
  const keys = missing && missing.length ? missing : requirement.documents;
  const names = keys.map((key) => `the ${documentLabel(key)}`);
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
  return `Requires ${list}.`;
}

// Short name of what a listing type needs, for tables:
// "Veterinary health certificate" or "Veterinary health certificate + ownership".
export function describeRequirement(type, category) {
  const requirement = getDocumentRequirement(type, category);
  if (!requirement) return null;
  return requirement.documents.length > 1
    ? `${documentLabel("vet_health")} + proof of ownership`
    : documentLabel("vet_health");
}
