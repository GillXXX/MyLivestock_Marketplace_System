// Data Verification Report (Admin > Reports): how the records in VOLT were
// verified, by whom, and a set of integrity checks that each should find
// nothing. MAO prints it, checks the verified farmers against its RSBSA
// records, and signs it as evidence that the data is authentic.
const db = require("../config/db");
const { getCategory } = require("../utils/productCatalog");
const { VERUELA_BARANGAY_NAMES, cleanListingLocation } = require("../utils/veruelaPlaces");
const { normalizeDocuments } = require("../utils/livestockDocRequirements");
const { VHC_COLUMNS, storedVhc, today } = require("../utils/vhc");
const { normalizePrc, isAutoVerified, parseAutoCheck } = require("../utils/autoCheck");
const { farmPinStatus } = require("../utils/veruelaMap");
const { maskEmail, forgetUnusedEmails } = require("../utils/emailVerificationLog");
const { readSampleEmails } = require("../utils/sampleAccounts");

// How many record numbers to list under a check that found something.
const MAX_IDS = 50;

const documentsOf = (value) => {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const countBy = (rows, test) => rows.filter(test).length;

const autoCheckCounts = (rows) => {
  const results = rows.map((row) => parseAutoCheck(row.auto_check)?.result).filter(Boolean);
  return {
    checked: results.length,
    passed: results.filter((r) => r === "passed").length,
    forReview: results.filter((r) => r === "review").length,
    problemFound: results.filter((r) => r === "failed").length,
  };
};

// Each check: [key, what it looks for, why it matters, matching records].
const integrityCheck = (key, label, meaning, records, prefix) => ({
  key,
  label,
  meaning,
  count: records.length,
  ids: records.slice(0, MAX_IDS).map((r) => `${prefix}-${r.id}`),
});

// How each farmer and buyer account was confirmed to belong to a real
// person: a code emailed to them (recorded since migration 0041), or a
// Google account Google had verified. Emails are shown masked.
const registrationVerification = async () => {
  await forgetUnusedEmails();
  let codes;
  try {
    [codes] = await db.query(
      "SELECT id, email, sent_at, message_id, verified_at, user_id FROM email_verification_log ORDER BY id"
    );
  } catch (error) {
    if (error.code === "ER_NO_SUCH_TABLE") return { available: false };
    throw error;
  }

  const [users] = await db.query(
    `SELECT id, email, role, google_sub, created_at, is_active
     FROM users WHERE role IN ('farmer', 'buyer') ORDER BY created_at, id`
  );

  const sample = new Set(readSampleEmails());
  const codesOf = new Map();
  for (const c of codes) {
    if (!c.user_id) continue;
    if (!codesOf.has(c.user_id)) codesOf.set(c.user_id, []);
    codesOf.get(c.user_id).push(c);
  }

  const accounts = users.map((u) => {
    const own = codesOf.get(u.id) || [];
    const used = own.filter((c) => c.verified_at).pop() || own[own.length - 1];
    const method = sample.has(String(u.email).toLowerCase())
      ? "sample"
      : u.google_sub
      ? "google"
      : used
      ? "email_code"
      : "before_record";
    return {
      id: u.id,
      email: maskEmail(u.email),
      role: u.role,
      method,
      code_sent_at: used ? used.sent_at : null,
      code_verified_at: used ? used.verified_at : null,
      sent_through_mail_server: Boolean(used && used.message_id),
      registered_at: u.created_at,
      is_active: u.is_active,
    };
  });
  const byMethod = (m) => accounts.filter((a) => a.method === m).length;

  return {
    available: true,
    recordStarted: codes.length ? codes[0].sent_at : null,
    codesSent: codes.length,
    codesSentThroughMailServer: codes.filter((c) => c.message_id).length,
    codesVerified: codes.filter((c) => c.verified_at).length,
    codesThatOpenedAccount: codes.filter((c) => c.user_id).length,
    accounts: {
      total: accounts.length,
      emailCode: byMethod("email_code"),
      google: byMethod("google"),
      beforeRecord: byMethod("before_record"),
      sample: byMethod("sample"),
    },
    list: accounts,
  };
};

const getDataVerificationReport = async (req, res) => {
  try {
    const [farmers] = await db.query(`
      SELECT u.id, u.full_name, u.barangay, u.purok, u.rsbsa_number, u.is_verified, u.is_active,
             u.verification_status, u.verification_document, u.verification_reviewed_by,
             u.verification_reviewed_at, u.auto_check, u.created_at, u.farm_lat, u.farm_lng,
             r.full_name AS reviewer_name, r.role AS reviewer_role
      FROM users u
      LEFT JOIN users r ON r.id = u.verification_reviewed_by
      WHERE u.role = 'farmer'
      ORDER BY u.full_name`);

    const [listings] = await db.query(`
      SELECT l.id, l.farmer_id, l.livestock_type, l.category, l.price, l.quantity, l.unit, l.location,
             l.status, l.documents, ${VHC_COLUMNS.map((c) => `l.${c}`).join(", ")},
             l.reviewed_by, l.reviewed_at, l.auto_approved_at, l.auto_check,
             u.is_verified AS farmer_verified,
             r.full_name AS reviewer_name, r.role AS reviewer_role
      FROM livestock_listings l
      JOIN users u ON u.id = l.farmer_id
      LEFT JOIN users r ON r.id = l.reviewed_by
      WHERE l.status <> 'Removed'`);

    const [vets] = await db.query("SELECT prc_license, is_active FROM veterinarians");

    const [completedDeals] = await db.query(`
      SELECT t.id, t.amount, t.quantity, l.id AS listing_found
      FROM transactions t
      LEFT JOIN livestock_listings l ON l.id = t.listing_id
      WHERE t.status = 'Completed'`);

    const isLivestock = (l) => getCategory(l.livestock_type, l.category) === "livestock";
    const shown = listings.filter((l) => l.status === "Available");
    const hasVhc = (l) => {
      const vhc = storedVhc(l);
      return normalizeDocuments(l.documents).some((d) => d.type === "vet_health") && VHC_COLUMNS.every((c) => vhc[c]);
    };
    const vhcExpired = (l) => {
      const expires = storedVhc(l).vhc_expires_on;
      return Boolean(expires) && expires < today();
    };
    const activeVets = new Set(vets.filter((v) => v.is_active).map((v) => normalizePrc(v.prc_license)));

    // ---------- Integrity checks: each should find nothing ----------
    // Farm pins against the Veruela outline: "near" pins are just beyond the
    // mapped boundary (which leaves out part of the municipality) and are
    // listed for MAO to confirm on site; "outside" pins should not exist.
    const pinned = farmers
      .filter((f) => f.farm_lat != null && f.farm_lng != null)
      .map((f) => ({ ...f, pinStatus: farmPinStatus(Number(f.farm_lat), Number(f.farm_lng)) }));
    const pinsWith = (status) => pinned.filter((f) => f.pinStatus === status);

    const rsbsaGroups = new Map();
    for (const f of farmers) {
      const key = String(f.rsbsa_number || "").toUpperCase().replace(/[^0-9A-Z]/g, "");
      if (key) rsbsaGroups.set(key, [...(rsbsaGroups.get(key) || []), f]);
    }
    const sharedRsbsa = [...rsbsaGroups.values()].filter((group) => group.length > 1).flat();

    const integrity = [
      integrityCheck(
        "verified-without-documents",
        "Verified farmers with no ID and barangay certificate on file",
        "Every verified farmer should have the documents MAO checked.",
        farmers.filter((f) => f.is_verified && documentsOf(f.verification_document).length === 0),
        "Farmer"
      ),
      integrityCheck(
        "verified-without-reviewer",
        "Verified farmers with no record of who verified them",
        "Each verification should name the MAO staff member who approved it, or the system check that passed.",
        farmers.filter((f) => f.is_verified && !f.verification_reviewed_by && !isAutoVerified(f)),
        "Farmer"
      ),
      integrityCheck(
        "barangay-outside-veruela",
        "Farmers whose barangay is not one of Veruela's 20 barangays",
        "Addresses are chosen from the official barangay list.",
        farmers.filter((f) => f.barangay && !VERUELA_BARANGAY_NAMES.includes(f.barangay)),
        "Farmer"
      ),
      integrityCheck(
        "farm-pin-outside-veruela",
        "Farm pins more than 5 km outside Veruela",
        "A farm location must be inside the municipality; the server refuses pins far outside it.",
        pinsWith("outside"),
        "Farmer"
      ),
      integrityCheck(
        "shared-rsbsa",
        "Farmers who share an RSBSA number with another account",
        "An RSBSA number belongs to one farmer.",
        sharedRsbsa,
        "Farmer"
      ),
      integrityCheck(
        "shown-unverified-farmer",
        "Listings shown to buyers whose farmer is not verified",
        "Only verified farmers may sell.",
        shown.filter((l) => !l.farmer_verified),
        "DOC"
      ),
      integrityCheck(
        "shown-without-review",
        "Listings shown to buyers with no record of MAO's review",
        "Each published listing should name who approved it, or show it passed the system check.",
        shown.filter((l) => !l.reviewed_by && !l.auto_approved_at),
        "DOC"
      ),
      integrityCheck(
        "animal-without-vhc",
        "Live animals shown to buyers without a Veterinary Health Certificate",
        "Every live animal for sale needs a VHC on file with all its details.",
        shown.filter((l) => isLivestock(l) && !hasVhc(l)),
        "DOC"
      ),
      integrityCheck(
        "animal-expired-vhc",
        "Live animals shown to buyers whose VHC has expired",
        "An expired certificate no longer vouches for the animal's health.",
        shown.filter((l) => isLivestock(l) && vhcExpired(l)),
        "DOC"
      ),
      integrityCheck(
        "more-than-vhc-covers",
        "Listings offering more animals than their VHC covers",
        "A certificate covers a set number of animals.",
        listings.filter(
          (l) => ["Available", "Pending"].includes(l.status) && l.vhc_head_count && Number(l.quantity) > Number(l.vhc_head_count)
        ),
        "DOC"
      ),
      integrityCheck(
        "location-outside-veruela",
        "Listings with a location outside Veruela's barangays",
        "Listing locations are chosen from the official barangay list.",
        listings.filter((l) => !cleanListingLocation(l.location)),
        "DOC"
      ),
      integrityCheck(
        "impossible-price-quantity",
        "Listings with a price of zero or less, or a negative quantity",
        "Prices and quantities must be possible.",
        listings.filter((l) => !(Number(l.price) > 0) || Number(l.quantity) < 0),
        "DOC"
      ),
      integrityCheck(
        "deal-without-amount",
        "Completed deals with no amount, or whose listing no longer exists",
        "Every completed sale should have its amount and the listing it came from.",
        completedDeals.filter((t) => !(Number(t.amount) > 0) || !t.listing_found),
        "TRX"
      ),
    ];

    // ---------- Who verified the records ----------
    const reviewers = new Map();
    const reviewerOf = (id, name, role) => {
      if (!reviewers.has(id)) {
        reviewers.set(id, {
          id,
          name: name || `Account #${id} (no longer exists)`,
          role: role || "",
          farmersApproved: 0,
          farmersRejected: 0,
          listingsApproved: 0,
          listingsRejected: 0,
          lastAction: null,
        });
      }
      return reviewers.get(id);
    };
    const later = (a, b) => (!a ? b : !b ? a : new Date(a) > new Date(b) ? a : b);
    for (const f of farmers) {
      if (!f.verification_reviewed_by) continue;
      const r = reviewerOf(f.verification_reviewed_by, f.reviewer_name, f.reviewer_role);
      if (f.verification_status === "Approved") r.farmersApproved += 1;
      if (f.verification_status === "Rejected") r.farmersRejected += 1;
      r.lastAction = later(r.lastAction, f.verification_reviewed_at);
    }
    for (const l of listings) {
      if (!l.reviewed_by) continue;
      const r = reviewerOf(l.reviewed_by, l.reviewer_name, l.reviewer_role);
      if (["Available", "Sold"].includes(l.status)) r.listingsApproved += 1;
      if (["Rejected", "Flagged"].includes(l.status)) r.listingsRejected += 1;
      r.lastAction = later(r.lastAction, l.reviewed_at);
    }

    const verified = farmers.filter((f) => f.is_verified);
    const registrations = await registrationVerification();

    res.json({
      generatedAt: new Date().toISOString(),
      farmers: {
        total: farmers.length,
        verified: verified.length,
        verifiedByMao: countBy(verified, (f) => f.verification_reviewed_by),
        verifiedBySystem: countBy(verified, isAutoVerified),
        pending: countBy(farmers, (f) => f.verification_status === "Pending"),
        rejected: countBy(farmers, (f) => f.verification_status === "Rejected"),
        notSubmitted: countBy(farmers, (f) => !f.verification_status || f.verification_status === "Not Submitted"),
        withRsbsa: countBy(farmers, (f) => f.rsbsa_number),
      },
      listings: {
        total: listings.length,
        shown: shown.length,
        pending: countBy(listings, (l) => l.status === "Pending"),
        sold: countBy(listings, (l) => l.status === "Sold"),
        rejected: countBy(listings, (l) => ["Rejected", "Flagged"].includes(l.status)),
        draft: countBy(listings, (l) => l.status === "Draft"),
        liveAnimalsShown: countBy(shown, isLivestock),
        liveAnimalsWithVhc: countBy(shown, (l) => isLivestock(l) && hasVhc(l)),
        vetOnMaoList: countBy(shown, (l) => isLivestock(l) && l.vhc_prc_license && activeVets.has(normalizePrc(l.vhc_prc_license))),
      },
      farmPins: {
        pinned: pinned.length,
        inside: pinsWith("inside").length,
        nearBoundary: pinsWith("near").length,
        nearBoundaryIds: pinsWith("near").slice(0, MAX_IDS).map((f) => `Farmer-${f.id}`),
      },
      systemChecks: {
        accounts: autoCheckCounts(farmers),
        listings: autoCheckCounts(listings),
      },
      integrity,
      registrations,
      reviewers: [...reviewers.values()].sort((a, b) => a.name.localeCompare(b.name)),
      verifiedFarmers: verified.map((f) => ({
        id: f.id,
        full_name: f.full_name,
        barangay: f.barangay,
        purok: f.purok,
        rsbsa_number: f.rsbsa_number,
        documents: documentsOf(f.verification_document).length,
        verified_by: f.verification_reviewed_by
          ? f.reviewer_name || `Account #${f.verification_reviewed_by}`
          : isAutoVerified(f)
          ? "System check"
          : null,
        verified_at: f.verification_reviewed_at,
        is_active: f.is_active,
      })),
    });
  } catch (error) {
    console.error("Data verification report error:", error);
    res.status(500).json({ message: "Server error loading the data verification report" });
  }
};

module.exports = { getDataVerificationReport };
