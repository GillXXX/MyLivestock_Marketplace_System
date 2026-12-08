// Automatic checks on the documents farmers submit. The system reads each
// document and checks it, then, depending on System Settings:
//
// - Recommend only (the default): nothing is approved or rejected by the
//   system. MAO is told what it recommends — approve when every check
//   passed, reject (with the reason) when a clear problem was found — and
//   makes the decision.
// - Automatic: a clear problem rejects the submission with a reason, and one
//   that passes every check is approved. MAO is notified of every automatic
//   approval.
//
// The checks can't tell a well-made fake from a real document, and the
// system never overrules a decision MAO made.
//
// A check that breaks must not block a farmer: it leaves the submission
// waiting for MAO.

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { PUBLIC_UPLOAD_DIR } = require("./storage");
const db = require("../config/db");
const { VHC_COLUMNS, storedVhc, today, validateHeadCount } = require("./vhc");
const { normalizeDocuments, documentLabel, isLargeAnimal } = require("./livestockDocRequirements");
const { getCategory } = require("./productCatalog");
const { readDocument } = require("./readDocument");
const { privateFilePath } = require("./privateFiles");
const match = require("./documentMatch");
const { createNotification } = require("./notify");
const { getSystemSettings } = require("./systemSettings");

const AUTO_REJECT_PREFIX = "Automatic check: ";
const LISTING_DOC_TYPES = ["vet_health", "ownership", "supporting"];
// Statuses in which another farmer's document counts as being in use.
const IN_USE = ["Pending", "Available", "Sold"];

// message is for the farmer, detail (never shown to farmers) for MAO.
const check = (label, result, message, detail) => ({ label, result, message, ...(detail ? { detail } : {}) });

const has = (checks, result) => checks.some((c) => c.result === result);

// Whether the system itself approves and rejects (Automatic), or only
// recommends to MAO (the default). Recommend only if the setting can't be read.
const decidesAutomatically = async () => {
  try {
    return Number((await getSystemSettings()).auto_document_decisions) === 1;
  } catch (error) {
    return false;
  }
};

// Recommend only: tells MAO what the checks found, so they can re-check it.
const recommend = (type, title, message, relatedId) =>
  createNotification(type, title, message, relatedId).then(() => ({ recommended: true }));

// Checks that mean someone else's document may have been used. From then on
// only MAO can approve that farmer: otherwise cropping the copied picture
// would be enough to get past the comparison.
const isSuspicious = (checks) => checks.some((c) => c.result === "failed" && c.detail);

const summarize = (checks, suspicious = false) => ({
  ...(suspicious || isSuspicious(checks) ? { suspicious: true } : {}),
  result: has(checks, "failed") ? "failed" : has(checks, "review") ? "review" : "passed",
  checks,
  checked_at: new Date().toISOString(),
});

const parseAutoCheck = (value) => {
  try {
    const parsed = JSON.parse(value);
    return parsed && Array.isArray(parsed.checks) ? parsed : null;
  } catch (error) {
    return null;
  }
};

// Verified by the automatic checks, and not looked at by MAO yet.
const isAutoVerified = (user) =>
  user.verification_status === "Approved" &&
  !user.verification_reviewed_by &&
  parseAutoCheck(user.auto_check)?.result === "passed";

const publicAutoCheck = (value) => {
  const parsed = parseAutoCheck(value);
  return (
    parsed && {
      result: parsed.result,
      checked_at: parsed.checked_at,
      checks: parsed.checks.map(({ label, result, message }) => ({ label, result, message })),
    }
  );
};

const normalizeNumber = (value) => String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const normalizePrc = (value) => String(value || "").replace(/\D/g, "").replace(/^0+/, "");

const nameWords = (name) =>
  String(name || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((word) => word.length > 1 && !["dr", "dra", "doc", "dvm"].includes(word));

// "Dr. Ana M. Reyes, DVM" and "Ana Reyes" are the same person. Needs a
// first and a last name.
const sameName = (a, b) => {
  const [short, long] = [nameWords(a), nameWords(b)].sort((x, y) => x.length - y.length);
  return short.length >= 2 && short.every((word) => long.includes(word));
};

// null when the file isn't on this server (S3 storage).
const hashFile = async (file) =>
  file?.path ? crypto.createHash("sha256").update(await fs.promises.readFile(file.path)).digest("hex") : null;

const rememberFile = async (userId, listingId, docType, file) => {
  await db.query("DELETE FROM document_fingerprints WHERE user_id = ? AND listing_id <=> ? AND doc_type = ?", [
    userId,
    listingId,
    docType,
  ]);
  const sha = await hashFile(file);
  if (sha) {
    await db.query("INSERT INTO document_fingerprints (sha256, user_id, listing_id, doc_type) VALUES (?, ?, ?, ?)", [
      sha,
      userId,
      listingId,
      docType,
    ]);
  }
  return sha;
};

// Remembers the documents uploaded with this request. Drafts are only
// remembered; they're checked when submitted. Returns whether there were any.
const rememberListingFiles = async (listingId, farmerId, files) => {
  const types = LISTING_DOC_TYPES.filter((type) => files?.[`doc_${type}`]?.[0]);
  try {
    for (const type of types) await rememberFile(farmerId, Number(listingId), type, files[`doc_${type}`][0]);
  } catch (error) {
    console.error("Remember listing files error:", error);
  }
  return types.length > 0;
};

const checkVet = async (vhc) => {
  const label = "Veterinarian";
  const [[vet]] = await db.query("SELECT full_name, is_active FROM veterinarians WHERE prc_license = ?", [
    normalizePrc(vhc.vhc_prc_license),
  ]);
  if (!vet) return check(label, "review", "The PRC license isn't on MAO's veterinarian list, so MAO will check it.");
  if (!vet.is_active) return check(label, "review", "MAO will check this veterinarian.", "Marked inactive on the list.");
  if (!sameName(vet.full_name, vhc.vhc_vet_name)) {
    return check(
      label,
      "review",
      "The veterinarian's name doesn't match the PRC license on MAO's list, so MAO will check it.",
      `Listed as ${vet.full_name}.`
    );
  }
  return check(label, "passed", "Name and PRC license match MAO's veterinarian list.");
};

const checkVhcNumber = async (listing, vhc) => {
  const label = "Certificate number";
  const [rows] = await db.query(
    `SELECT id, farmer_id, status, vhc_prc_license FROM livestock_listings
     WHERE id <> ? AND REGEXP_REPLACE(UPPER(vhc_number), '[^A-Z0-9]', '') = ?`,
    [listing.id, normalizeNumber(vhc.vhc_number)]
  );
  const ref = (list) => `Also on ${list.map((row) => `DOC-${row.id}`).join(", ")}.`;

  const others = rows.filter((row) => row.farmer_id !== listing.farmer_id);
  // Two veterinarians can have the same numbering, so only the same number
  // from the same one is a clear problem.
  const clear = others.filter(
    (row) => IN_USE.includes(row.status) && normalizePrc(row.vhc_prc_license) === normalizePrc(vhc.vhc_prc_license)
  );
  if (clear.length) {
    return check(label, "failed", "This certificate number is already used by another farmer.", ref(clear));
  }
  if (others.length) {
    return check(label, "review", "This certificate number needs to be checked by MAO.", ref(others));
  }
  if (rows.length) {
    return check(label, "review", "You used this certificate before, so MAO will check that it fits here.", ref(rows));
  }
  return check(label, "passed", "Not used on any other listing.");
};

const checkListingFile = async (listing, type, sha) => {
  const label = `${documentLabel(type)} file`;
  if (!sha) return check(label, "review", "The file couldn't be compared, so MAO will check it.");

  const [rows] = await db.query(
    `SELECT f.user_id, f.listing_id, l.status
     FROM document_fingerprints f
     LEFT JOIN livestock_listings l ON l.id = f.listing_id
     WHERE f.sha256 = ? AND NOT (f.listing_id <=> ?)`,
    [sha, listing.id]
  );
  const ref = (list) =>
    `Same file as ${list.map((r) => (r.listing_id ? `DOC-${r.listing_id}` : `account #${r.user_id}`)).join(", ")}.`;

  const others = rows.filter((row) => row.user_id !== listing.farmer_id);
  const clear = others.filter((row) => row.listing_id === null || IN_USE.includes(row.status));
  // Other papers may be shared, e.g. one permit for a whole group.
  if (clear.length && type !== "supporting") {
    return check(label, "failed", `${label}: this exact file was already submitted by another farmer.`, ref(clear));
  }
  if (others.length) return check(label, "review", "This file needs to be checked by MAO.", ref(others));
  if (rows.length) return check(label, "review", "You used this file before, so MAO will check that it fits here.", ref(rows));
  return check(label, "passed", "Not submitted before by anyone.");
};

// Reads a document and looks for each [description, found(text)] in it. A
// picture with nothing legible is sent back for a clearer one; a detail
// that isn't found may just have been misread, so MAO looks at it.
const checkContent = async (label, filePath, details, onText) => {
  const read = await readDocument(filePath);
  if (read.status === "unavailable") {
    return check(label, "review", "The system couldn't read this file, so MAO will check it. A clear JPG or PNG photo can be read.");
  }
  if (read.status === "unreadable") {
    return check(label, "failed", `${label}: the photo can't be read. Please upload a clear, well-lit photo of the whole document.`);
  }
  // onText may turn the document down with a message.
  const refused = onText ? await onText(read.text) : null;
  if (refused) return check(label, "failed", refused);
  const missing = details.filter(([, found]) => !found(read.text)).map(([name]) => name);
  return missing.length
    ? check(label, "review", `Not found in the document: ${missing.join(", ")}. MAO will check it.`)
    : check(label, "passed", "The document was read and matches the details given.");
};

// The local file of a listing document; null when it's stored elsewhere.
const listingFilePath = (url) => {
  const link = String(url || "").split(/[?#]/)[0];
  const name = path.basename(link);
  if (!/^upload-[\w-]+\.(jpg|png|webp)$/.test(name)) return null;
  const file = link.startsWith("/private-files/") ? privateFilePath(name) : path.join(PUBLIC_UPLOAD_DIR, name);
  return fs.existsSync(file) ? file : null;
};

const checkListingContent = async (listing, { type, url }) => {
  const label = `${documentLabel(type)} content`;
  const file = listingFilePath(url);
  const vhc = storedVhc(listing);
  if (type === "vet_health") {
    return checkContent(label, file, [
      ["the title of a veterinary health certificate", match.looksLikeVhc],
      ["your name", (text) => match.hasName(text, listing.farmer_name)],
      ["the animal", (text) => match.hasAnimal(text, listing.livestock_type)],
      ["the certificate number", (text) => match.hasNumber(text, vhc.vhc_number)],
      ["the veterinarian's name", (text) => match.hasName(text, vhc.vhc_vet_name)],
      ["the PRC license number", (text) => match.hasNumber(text, vhc.vhc_prc_license, { leadingZeros: true })],
      ["the number of animals", (text) => match.hasHeadCount(text, vhc.vhc_head_count)],
      ["the date issued", (text) => match.hasDate(text, vhc.vhc_issued_on)],
      ["the expiry date", (text) => match.hasDate(text, vhc.vhc_expires_on)],
    ]);
  }
  if (type === "ownership") {
    return checkContent(label, file, [
      ["the title of a certificate of ownership or transfer", match.looksLikeOwnership],
      ["your name", (text) => match.hasName(text, listing.farmer_name)],
      ["the animal", (text) => match.hasAnimal(text, listing.livestock_type)],
    ]);
  }
  return check(label, "review", "MAO will check this document.");
};

const runListingChecks = async (listing) => {
  const documents = normalizeDocuments(listing.documents);
  const [prints] = await db.query(
    "SELECT doc_type, sha256 FROM document_fingerprints WHERE listing_id = ? AND user_id = ?",
    [listing.id, listing.farmer_id]
  );
  const shaOf = (type) => prints.find((p) => p.doc_type === type)?.sha256;

  const checks = [];
  const vhc = storedVhc(listing);
  if (VHC_COLUMNS.some((column) => vhc[column])) {
    checks.push(await checkVhcNumber(listing, vhc), await checkVet(vhc));
  }
  for (const { type } of documents) checks.push(await checkListingFile(listing, type, shaOf(type)));

  // One file can't be both the health and the ownership certificate.
  const health = shaOf("vet_health");
  if (health && health === shaOf("ownership")) {
    checks.push(
      check(
        "Different documents",
        "failed",
        `The same file was attached as both ${documentLabel("vet_health")} and ${documentLabel("ownership")}.`
      )
    );
  }

  // Reading takes a few seconds, so not for what's already turned down.
  if (!has(checks, "failed")) {
    for (const document of documents) checks.push(await checkListingContent(listing, document));
  }

  if (checks.length && vhc.vhc_expires_on && vhc.vhc_expires_on < today()) {
    checks.push(check("Expiry date", "review", "The certificate has expired, so MAO will check it."));
  }
  return checks;
};

// The reason a submission was turned down, as shown to the farmer.
const rejectionNote = (checks) => {
  const reasons = checks.filter((c) => c.result === "failed").map((c) => c.message);
  return (AUTO_REJECT_PREFIX + reasons.join(" ")).slice(0, 500);
};

// A live animal with everything it needs. Farm products have no document
// to verify, so they stay with MAO.
const hasRequiredDocuments = (listing) => {
  if (getCategory(listing.livestock_type, listing.category) !== "livestock") return false;
  const types = normalizeDocuments(listing.documents).map((doc) => doc.type);
  const vhc = storedVhc(listing);
  return (
    types.includes("vet_health") &&
    (!isLargeAnimal(listing.livestock_type) || types.includes("ownership")) &&
    VHC_COLUMNS.every((column) => vhc[column])
  );
};

// Checks a listing that was just submitted. Returns { rejected: reason },
// { approved: true }, or {} when it's left to MAO. Call it only for new documents
// or details: saving a rejected listing unchanged is how a farmer asks MAO
// to look at it again.
const autoCheckListing = async (listingId, farmerId, { canApprove = true } = {}) => {
  try {
    const id = Number(listingId);
    const [[listing]] = await db.query(`SELECT l.*, u.full_name AS farmer_name, u.is_verified AS farmer_verified
       FROM livestock_listings l JOIN users u ON u.id = l.farmer_id
       WHERE l.id = ? AND l.farmer_id = ?`,
      [id, farmerId]
    );
    if (!listing) return {};

    const [[copied]] = await db.query(
      "SELECT COUNT(*) AS count FROM livestock_listings WHERE farmer_id = ? AND auto_check LIKE '%\"suspicious\":true%'",
      [farmerId]
    );

    // Animals already sold on this listing used up part of the certificate,
    // unless it was issued after that.
    const [[sold]] = await db.query(
      "SELECT COUNT(*) AS count FROM transactions WHERE listing_id = ? AND status <> 'Cancelled' AND DATE(created_at) >= ?",
      [id, storedVhc(listing).vhc_issued_on]
    );

    // So a check that breaks doesn't leave an older result behind.
    await db.query("UPDATE livestock_listings SET auto_check = NULL WHERE id = ?", [id]);
    const checks = await runListingChecks({ ...listing, id, farmer_id: Number(farmerId) });
    if (!checks.length) return {};

    const summary = summarize(checks, parseAutoCheck(listing.auto_check)?.suspicious);
    await db.query("UPDATE livestock_listings SET auto_check = ? WHERE id = ?", [JSON.stringify(summary), id]);

    const automatic = await decidesAutomatically();
    const what = `${listing.farmer_name}'s ${listing.livestock_type} listing`;

    if (summary.result === "passed") {
      const allowed =
        canApprove &&
        !validateHeadCount(storedVhc(listing), listing.quantity) &&
        listing.status === "Pending" &&
        !listing.reviewed_by &&
        listing.farmer_verified &&
        !Number(copied?.count) &&
        !Number(sold?.count) &&
        !summary.suspicious &&
        hasRequiredDocuments(listing);
      if (!allowed) return {};
      if (!automatic) {
        return recommend(
          "Listing Approval",
          "System check: OK to approve",
          `The system read the documents of ${what} and every check passed. Recommended: approve, after you re-check it.`,
          id
        );
      }

      // Only what was checked: not if it was edited or reviewed meanwhile.
      const [update] = await db.query(
        `UPDATE livestock_listings
         SET status = 'Available', review_note = NULL, reviewed_at = NULL, auto_approved_at = NOW()
         WHERE id = ? AND status = 'Pending' AND reviewed_by IS NULL AND documents <=> ? AND livestock_type <=> ?
           AND quantity <=> ?            AND ${VHC_COLUMNS.map((column) => `${column} <=> ?`).join(" AND ")}`,
        [id, listing.documents, listing.livestock_type, listing.quantity, ...Object.values(storedVhc(listing))]
      );
      if (!update.affectedRows) return {};
      await createNotification(
        "Listing Approval",
        "Listing approved automatically",
        `The system read and approved the documents of ${listing.farmer_name}'s ${listing.livestock_type} listing.`,
        id
      );
      return { approved: true };
    }
    if (summary.result !== "failed") return {};

    const note = rejectionNote(checks);
    if (!automatic) {
      if (listing.status !== "Pending" && listing.status !== "Available") return {};
      return recommend(
        "Listing Approval",
        "System check: problem found",
        `${what}: ${note.slice(AUTO_REJECT_PREFIX.length)} Recommended: reject, after you re-check it.`,
        id
      );
    }
    const [update] = await db.query(
      `UPDATE livestock_listings
       SET status = 'Rejected', review_note = ?
       WHERE id = ? AND status IN ('Pending', 'Available')`,
      [note, id]
    );
    return update.affectedRows ? { rejected: note } : {};
  } catch (error) {
    console.error("Automatic listing check error:", error);
    return {};
  }
};

// MAO hasn't set a limit; barangay certificates are commonly accepted for
// six months.
const CERTIFICATE_MONTHS = 6;
const monthsAgo = (months) => {
  const date = new Date(`${today()}T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() - months);
  return date.toISOString().slice(0, 10);
};

// Notices the same ID photographed again by another account. Only a keyed
// hash of the number is kept, so it can't be read back from the database.
const checkIdNumbers = async (userId, numbers) => {
  const checks = [];
  for (const number of numbers) {
    const hash = crypto.createHmac("sha256", process.env.JWT_SECRET).update(`id-number:${number}`).digest("hex");
    const [rows] = await db.query(
      `SELECT f.user_id, u.verification_status FROM document_fingerprints f JOIN users u ON u.id = f.user_id
       WHERE f.sha256 = ? AND f.doc_type = 'id_number' AND f.user_id <> ?`,
      [hash, userId]
    );
    await db.query("INSERT INTO document_fingerprints (sha256, user_id, listing_id, doc_type) VALUES (?, ?, NULL, 'id_number')", [
      hash,
      userId,
    ]);
    if (!rows.length) continue;
    const active = rows.some((r) => ["Pending", "Approved"].includes(r.verification_status));
    checks.push(
      check(
        "ID number",
        active ? "failed" : "review",
        active ? "This ID was already submitted by another account." : "This ID needs to be checked by MAO.",
        `Same ID number as account ${rows.map((r) => `#${r.user_id}`).join(", ")}.`
      )
    );
    break;
  }
  return checks;
};

// Checks a farmer's ID and barangay certificate, just submitted and Pending.
// Returns the same as autoCheckListing.
const autoCheckAccount = async (userId, { governmentId, barangayCertificate, rsbsaNumber }) => {
  try {
    const [[user]] = await db.query("SELECT auto_check, is_verified, full_name, barangay, verification_document, verification_reviewed_by FROM users WHERE id = ?", [userId]);
    const [before] = await db.query(
      "SELECT doc_type, sha256 FROM document_fingerprints WHERE user_id = ? AND listing_id IS NULL",
      [userId]
    );
    await db.query("UPDATE users SET auto_check = NULL WHERE id = ?", [userId]);

    const files = [
      { label: "Government ID", type: "government_id", file: governmentId },
      { label: "Barangay certificate", type: "barangay_certificate", file: barangayCertificate },
    ];
    for (const entry of files) entry.sha = await rememberFile(userId, null, entry.type, entry.file);

    const checks = [];
    for (const { label, sha } of files) {
      if (!sha) {
        checks.push(check(label, "review", "The file couldn't be compared, so MAO will check it."));
        continue;
      }
      const [rows] = await db.query(
        `SELECT f.user_id, u.verification_status FROM document_fingerprints f
         JOIN users u ON u.id = f.user_id
         WHERE f.sha256 = ? AND f.user_id <> ?`,
        [sha, userId]
      );
      const ref = `Same file as account ${rows.map((r) => `#${r.user_id}`).join(", ")}.`;
      if (rows.some((r) => ["Pending", "Approved"].includes(r.verification_status))) {
        checks.push(check(label, "failed", `${label}: this exact file was already submitted by another account.`, ref));
      } else if (rows.length) {
        checks.push(check(label, "review", "This file needs to be checked by MAO.", ref));
      } else {
        checks.push(check(label, "passed", "Not submitted by any other account."));
      }
    }

    const [idFile, certFile] = files;
    if (idFile.sha && idFile.sha === certFile.sha) {
      checks.push(
        check("Different documents", "failed", "The same file was attached as both the ID and the barangay certificate.")
      );
    }

    if (rsbsaNumber) {
      const [rows] = await db.query(
        "SELECT id FROM users WHERE id <> ? AND UPPER(REPLACE(rsbsa_number, '-', '')) = ?",
        [userId, normalizeNumber(rsbsaNumber)]
      );
      checks.push(
        rows.length
          ? check(
              "RSBSA number",
              "review",
              "This RSBSA number needs to be checked by MAO.",
              `Also used by account ${rows.map((r) => `#${r.id}`).join(", ")}.`
            )
          : check("RSBSA number", "passed", "Not used by any other account.")
      );
    }

    await db.query(
      "DELETE FROM document_fingerprints WHERE user_id = ? AND listing_id IS NULL AND doc_type = 'id_number'",
      [userId]
    );
    if (!has(checks, "failed")) {
      let idText = "";
      checks.push(
        await checkContent("Government ID content", idFile.file?.path, [
          ["a valid Philippine government ID with its number", match.isPhilippineId],
          ["your full name", (text) => match.hasOwnName(text, user?.full_name)],
          ["an expiry date that hasn't passed", (text) => match.isCurrentId(text, today())],
        ], (text) => {
          idText = text;
          return match.isUnacceptedId(text)
            ? "Government ID: school and company IDs aren't accepted. Please upload a valid ID issued by the Philippine government."
            : null;
        }),
        await checkContent("Barangay certificate content", certFile.file?.path, [
          ["the title of a barangay certificate", match.looksLikeBarangayCertificate],
          ["your full name", (text) => match.hasNameTogether(text, user?.full_name)],
          ["Veruela", (text) => match.hasPhrase(text, "Veruela")],
          ["your barangay", (text) => match.hasPhrase(text, user?.barangay)],
          ["a date within the last 6 months", (text) => match.isRecent(text, monthsAgo(CERTIFICATE_MONTHS), today())],
        ])
      );
      checks.push(...(await checkIdNumbers(userId, match.findIdNumbers(idText))));
    }

    // Sending the same rejected files again asks MAO to look at them: the
    // other account may be the one that copied.
    const isAppeal =
      parseAutoCheck(user?.auto_check)?.result === "failed" &&
      files.every(({ type, sha }) => sha && before.some((row) => row.doc_type === type && row.sha256 === sha));

    const summary = summarize(checks, parseAutoCheck(user?.auto_check)?.suspicious);
    await db.query("UPDATE users SET auto_check = ? WHERE id = ?", [JSON.stringify(summary), userId]);

    const automatic = await decidesAutomatically();

    if (summary.result === "passed") {
      if (summary.suspicious || user.verification_reviewed_by) return {};
      if (!automatic) {
        return recommend(
          "Verification Request",
          "System check: OK to approve",
          `The system read ${user.full_name}'s ID and barangay certificate and every check passed. Recommended: verify the account, after you re-check it.`,
          userId
        );
      }

      const [update] = await db.query(
        `UPDATE users
         SET is_verified = 1, verification_status = 'Approved', verification_note = NULL
         WHERE id = ? AND verification_status = 'Pending' AND verification_reviewed_by IS NULL
           AND verification_document = ? AND full_name = ? AND barangay <=> ?`,
        [userId, user.verification_document, user.full_name, user.barangay]
      );
      if (!update.affectedRows) return {};
      await createNotification(
        "Verification Request",
        "Farmer verified automatically",
        `The system read ${user.full_name}'s ID and barangay certificate and verified the account.`,
        userId
      );
      return { approved: true };
    }

    // An account MAO already verified isn't turned down by the system.
    if (summary.result !== "failed" || isAppeal || user?.is_verified) return {};

    const note = rejectionNote(checks);
    if (!automatic) {
      return recommend(
        "Verification Request",
        "System check: problem found",
        `${user.full_name}: ${note.slice(AUTO_REJECT_PREFIX.length)} Recommended: reject, after you re-check it.`,
        userId
      );
    }
    const [update] = await db.query(
      "UPDATE users SET verification_status = 'Rejected', verification_note = ? WHERE id = ? AND verification_status = 'Pending'",
      [note, userId]
    );
    return update.affectedRows ? { rejected: note } : {};
  } catch (error) {
    console.error("Automatic account check error:", error);
    return {};
  }
};

module.exports = {
  normalizePrc,
  sameName,
  isAutoVerified,
  parseAutoCheck,
  publicAutoCheck,
  rememberListingFiles,
  autoCheckListing,
  autoCheckAccount,
};
