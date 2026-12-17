// The Veterinary Health Certificate (VHC) on the farmer pages. MAO and buyer
// pages keep the shared labels in livestockDocRequirements.js.
//
// Validation mirrors backend/utils/vhc.js — keep both in sync.
import { API_URL } from "../config";
import { endSession } from "./sessionGuard";
import { documentLabel, formatRequirementMessage } from "./livestockDocRequirements";

export const VHC_LABEL = "Veterinary Health Certificate (VHC)";
export const VHC_FILE_TYPES = ["image/jpeg", "image/png", "application/pdf"];
const VHC_MAX_FILE_BYTES = 5 * 1024 * 1024;

export const EMPTY_VHC = {
  vhcNumber: "",
  vhcVetName: "",
  vhcPrcLicense: "",
  vhcHeadCount: "",
  vhcIssuedOn: "",
  vhcExpiresOn: "",
};

const REQUIRED_MESSAGES = {
  vhcNumber: "Enter the certificate number.",
  vhcVetName: "Enter the issuing veterinarian's name.",
  vhcPrcLicense: "Enter the veterinarian's PRC license number.",
  vhcHeadCount: "Enter how many animals the certificate covers.",
  vhcIssuedOn: "Enter the date issued.",
  vhcExpiresOn: "Enter the expiry date.",
};

// A saved listing's VHC as form values.
export const vhcFromListing = (listing) => ({
  vhcNumber: listing.vhc_number || "",
  vhcVetName: listing.vhc_vet_name || "",
  vhcPrcLicense: listing.vhc_prc_license || "",
  vhcHeadCount: String(listing.vhc_head_count || ""),
  vhcIssuedOn: listing.vhc_issued_on || "",
  vhcExpiresOn: listing.vhc_expires_on || "",
});

export const pickVhc = (form) =>
  Object.fromEntries(Object.keys(EMPTY_VHC).map((key) => [key, String(form[key] ?? "").trim()]));

export const sameVhc = (a, b) => Object.keys(EMPTY_VHC).every((key) => (a[key] || "") === (b[key] || ""));

// Today in the Philippines as YYYY-MM-DD.
export const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());

// What's wrong with the details, by field; empty when they're fine. isNew:
// this certificate is being submitted now, so it must also be current.
export function validateVhc(form, isNew = true, quantity = form.quantity) {
  const vhc = pickVhc(form);
  const errors = {};

  Object.entries(REQUIRED_MESSAGES).forEach(([field, message]) => {
    if (!vhc[field]) errors[field] = message;
  });

  if (vhc.vhcPrcLicense && !/^\d[\d-]*$/.test(vhc.vhcPrcLicense)) {
    errors.vhcPrcLicense = "The PRC license number must contain numbers only.";
  }

  if (vhc.vhcHeadCount && !/^[1-9]\d*$/.test(vhc.vhcHeadCount)) {
    errors.vhcHeadCount = "Enter a whole number of at least 1.";
  } else if (vhc.vhcHeadCount && Number(quantity) > Number(vhc.vhcHeadCount)) {
    errors.vhcHeadCount = `The certificate covers ${vhc.vhcHeadCount}, but the listing offers ${quantity}.`;
  }

  if (isNew && vhc.vhcIssuedOn > today()) {
    errors.vhcIssuedOn = "The date issued can't be in the future.";
  }

  if (vhc.vhcIssuedOn && vhc.vhcExpiresOn) {
    if (vhc.vhcExpiresOn <= vhc.vhcIssuedOn) {
      errors.vhcExpiresOn = "The expiry date must be after the date issued.";
    } else if (isNew && vhc.vhcExpiresOn < today()) {
      errors.vhcExpiresOn = "This certificate has already expired. Please upload a current one.";
    }
  }

  return errors;
}

// An error message for the chosen file, or null.
export function validateVhcFile(file) {
  if (!VHC_FILE_TYPES.includes(file.type)) return "The VHC must be a JPG, PNG, or PDF file.";
  if (file.size > VHC_MAX_FILE_BYTES) {
    return `This file is ${(file.size / 1024 / 1024).toFixed(1)} MB. The maximum size is 5 MB.`;
  }
  return null;
}

// Document names as farmers see them.
export const farmerDocumentLabel = (type) => {
  if (type === "vet_health") return VHC_LABEL;
  // Files from before the VHC was required aren't veterinary certificates.
  if (type === "barangay_health") return "Previous health document";
  return documentLabel(type);
};

export const farmerRequirementMessage = (type, category, missing) =>
  formatRequirementMessage(type, category, missing)?.replace(documentLabel("vet_health"), VHC_LABEL);

export const formatVhcDate = (date) =>
  date
    ? new Date(`${date}T00:00:00`).toLocaleDateString("en-PH", { year: "numeric", month: "short", day: "numeric" })
    : "";

// Sends a form with files, reporting how much has been uploaded (0–100).
// fetch can't report upload progress. Resolves { ok, data }; rejects when
// the server can't be reached.
export const uploadForm = (method, path, body, onProgress) =>
  new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, `${API_URL}${path}`);
    xhr.withCredentials = true;
    xhr.timeout = 5 * 60 * 1000;
    xhr.setRequestHeader("Authorization", `Bearer ${localStorage.getItem("token")}`);

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      let data = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch (error) {
        // Not JSON (e.g. a proxy error page): the caller shows its own message.
      }
      // Same as utils/sessionGuard.js does for fetch.
      if (xhr.status === 401) endSession("expired");
      if (xhr.status === 403 && data.code === "ACCOUNT_DEACTIVATED") endSession("deactivated");
      resolve({ ok: xhr.status >= 200 && xhr.status < 300, data });
    };
    xhr.onerror = () => reject(new Error("Network error"));
    xhr.ontimeout = () => reject(new Error("Timed out"));
    xhr.send(body);
  });
