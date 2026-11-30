const db = require("../config/db");
const { createNotification } = require("../utils/notify");
const { getFileUrl, isS3Enabled } = require("../middleware/uploadMiddleware");
const { privateFileUrl } = require("../utils/privateFiles");
const { getSystemSettings } = require("../utils/systemSettings");
const {
  getDocumentRequirement,
  normalizeDocuments,
  getMissingDocuments,
  documentLabel,
  formatRequirementMessage,
} = require("../utils/livestockDocRequirements");
const {
  VHC_LABEL,
  VHC_COLUMNS,
  storedVhc,
  readVhc,
  vhcChanged,
  validateVhc,
  validateNewVhc,
  validateVhcFile,
  validateHeadCount,
  withVhc,
} = require("../utils/vhc");
const { parseAutoCheck, publicAutoCheck, rememberListingFiles, autoCheckListing } = require("../utils/autoCheck");

// A listing as its farmer sees it. The stored check result has references
// to other farmers' records that only MAO may see.
const forFarmer = (listing, documentsRequired) => ({
  ...withVhc(listing, documentsRequired),
  auto_check: publicAutoCheck(listing.auto_check),
});

const APPROVED_MESSAGE = "Approved automatically. Your listing is now on the marketplace.";

// What to tell the farmer, or null when the listing was left to MAO.
const autoCheckMessage = (outcome) =>
  outcome?.approved ? APPROVED_MESSAGE : outcome?.rejected ? rejectedMessage(outcome.rejected) : null;

const rejectedMessage = (reason) =>
  `Not accepted. ${reason} Please fix the listing. If this is a mistake, save it again without changes and MAO will review it.`;

// Farmers see the vet_health document under its full name.
const missingDocumentsMessage = (type, category, missing) =>
  formatRequirementMessage(type, category, missing).replace(documentLabel("vet_health"), VHC_LABEL);

// Checks the VHC sent with the listing form against what's saved (null for
// a new listing). Returns { error }, or the columns to save and whether
// this is a new certificate that MAO has to review.
const checkVhc = (req, category, required, existing) => {
  if (category !== "livestock") return { vhc: readVhc({}), isNew: false };

  const file = req.files?.doc_vet_health?.[0];
  const fileError = file && validateVhcFile(file);
  if (fileError) return { error: fileError };

  const vhc = readVhc(req.body);
  const changed = vhcChanged(storedVhc(existing || {}), vhc);
  const filled = VHC_COLUMNS.some((column) => vhc[column]);
  // Optional when MAO doesn't require documents, but never half filled in.
  if (!required && !filled && !file && !changed) return { vhc, isNew: false };

  const error = file || changed ? validateNewVhc(vhc) : validateVhc(vhc);
  if (error) return { error };

  const countError = validateHeadCount(vhc, req.body.quantity);
  if (countError) return { error: countError };

  const hasFile = file || normalizeDocuments(existing?.documents).some((doc) => doc.type === "vet_health");
  if (!hasFile) return { error: `Please attach the ${VHC_LABEL} photo or scan` };

  return { vhc, isNew: Boolean(file) || changed };
};

// Each document type has its own upload field (doc_vet_health,
// doc_ownership, doc_supporting — see routes/listingRoutes.js). A new upload replaces the
// listing's document of the same type and keeps the others.
const DOCUMENT_UPLOAD_TYPES = ["vet_health", "ownership", "supporting"];

const collectDocuments = (req, existing) => {
  const documents = normalizeDocuments(existing);

  DOCUMENT_UPLOAD_TYPES.forEach((type) => {
    const file = req.files?.[`doc_${type}`]?.[0];
    if (!file) return;
    const entry = { type, url: isS3Enabled ? getFileUrl(file, req) : privateFileUrl(file.filename) };
    const index = documents.findIndex((d) => d.type === type);
    if (index === -1) documents.push(entry);
    else documents[index] = entry;
  });

  return documents;
};
const { getCategory, isValidUnit } = require("../utils/productCatalog");
const { TEXT_LIMITS, tooLong } = require("../utils/validators");
const { cleanListingLocation } = require("../utils/veruelaPlaces");
const { FULFILLMENT_OPTIONS } = require("../utils/dealTerms");

// Shared create/update validation. Live animals need breed, age, weight
// and health status; backyard farm products (eggs, fruits, ...) only need
// the basics, since "age" or "health status" don't apply to a tray of eggs.
// Returns { error } or the cleaned fields.
const validateListingInput = (body) => {
  const livestockType = (body.livestockType || "").trim();
  const category = getCategory(livestockType, body.category);
  const unit = body.unit || (category === "livestock" ? "head" : "kg");
  const { breed, age, weight, price, quantity, healthStatus } = body;

  if (!livestockType || !price || !quantity || !body.location) {
    return { error: "Please fill in all required fields" };
  }

  const location = cleanListingLocation(body.location);
  if (!location) {
    return { error: "Please choose the barangay where this is located" };
  }

  if (livestockType.length > 50) {
    return { error: "Product type must be 50 characters or fewer" };
  }

  const lengthError =
    tooLong(breed, TEXT_LIMITS.breed, category === "product" ? "Variety" : "Breed") ||
    tooLong(age, TEXT_LIMITS.age, "Age") ||
    tooLong(weight, TEXT_LIMITS.weight, "Size / weight") ||
    tooLong(healthStatus, TEXT_LIMITS.healthStatus, category === "product" ? "Condition" : "Health status") ||
    tooLong(body.description, TEXT_LIMITS.description, "Description");
  if (lengthError) {
    return { error: lengthError };
  }

  if (category === "livestock" && (!breed || !age || !weight || !healthStatus)) {
    return { error: "Please fill in all required fields" };
  }

  if (!isValidUnit(unit, category)) {
    return {
      error:
        category === "livestock"
          ? "Live animals are sold per head or per kg of live weight — please choose one"
          : "Please choose a valid selling unit",
    };
  }

  // For live animals, weight is the average live weight per head in kg,
  // kept as a plain number so a per-kg price can be turned into an
  // estimate per head. Farm products keep a free-text size ("Large, 60g").
  let weightValue = weight || null;
  if (category === "livestock") {
    const kg = Number(weight);
    if (!Number.isFinite(kg) || kg <= 0 || kg > 5000) {
      return { error: "Please enter the average weight per head in kg" };
    }
    weightValue = String(Math.round(kg * 100) / 100);
  }

  // price is DECIMAL(10,2) and quantity an INT column.
  const priceValue = Number(price);
  if (!Number.isFinite(priceValue) || priceValue <= 0 || priceValue >= 100000000) {
    return { error: "Please enter a valid price" };
  }

  const quantityValue = Number(quantity);
  if (!Number.isInteger(quantityValue) || quantityValue < 1 || quantityValue > 1000000) {
    return { error: "Quantity must be a whole number of at least 1" };
  }

  // How the buyer gets the sale: picked up at the farm, delivered by the
  // farmer, or either. Older app versions don't send it.
  const fulfillmentOptions = body.fulfillmentOptions || "both";
  if (!FULFILLMENT_OPTIONS.includes(fulfillmentOptions)) {
    return { error: "Please choose pickup, delivery, or both" };
  }

  return {
    livestockType,
    category,
    unit,
    breed: breed || null,
    age: age || null,
    weight: weightValue,
    price: Math.round(priceValue * 100) / 100,
    quantity: quantityValue,
    healthStatus: healthStatus || null,
    location,
    fulfillmentOptions,
  };
};

// Maps the admin's "Default Listing Status" setting (System Settings >
// General System Configuration) to the actual livestock_listings.status
// enum value a new listing should be created with.
const DEFAULT_STATUS_MAP = {
  "Pending Approval": "Pending",
  "Auto Approved": "Available",
  Draft: "Draft",
};

// System Settings > "Require document verification". When it is turned
// off, supporting documents are optional for every listing.
const getActiveDocumentRequirement = async (type, category) => {
  const settings = await getSystemSettings();
  return settings.document_verification === 0 ? null : getDocumentRequirement(type, category);
};

// Only verified farmers sell. Sends the refusal and returns true otherwise.
const refuseUnverified = async (farmerId, res) => {
  const [[account]] = await db.query("SELECT is_verified FROM users WHERE id = ?", [farmerId]);
  if (account?.is_verified) return false;
  res.status(403).json({
    message:
      "Your account must be verified before you can post a listing. Submit your verification documents in your profile.",
  });
  return true;
};

const getDefaultListingStatus = async () => {
  const settings = await getSystemSettings();
  return DEFAULT_STATUS_MAP[settings.default_listing_status] || "Pending";
};

const getMyListings = async (req, res) => {
  try {
    const farmerId = req.user.id;

    const [listings] = await db.query(
      "SELECT * FROM livestock_listings WHERE farmer_id = ? AND status != 'Removed' ORDER BY created_at DESC",
      [farmerId]
    );

    const [stats] = await db.query(
      `SELECT
        SUM(CASE WHEN status = 'Available' THEN 1 ELSE 0 END) AS activeListings,
        SUM(CASE WHEN status = 'Pending' THEN 1 ELSE 0 END) AS pendingReview,
        COALESCE(SUM(views), 0) AS marketplaceViews,
        COALESCE(SUM(CASE WHEN status != 'Removed' THEN price * quantity ELSE 0 END), 0) AS estimatedValue
      FROM livestock_listings
      WHERE farmer_id = ?`,
      [farmerId]
    );

    const settings = await getSystemSettings();

    res.json({
      listings: listings.map((listing) => forFarmer(listing, settings.document_verification !== 0)),
      stats: {
        activeListings: stats[0].activeListings,
        pendingReview: stats[0].pendingReview,
        marketplaceViews: stats[0].marketplaceViews,
        estimatedValue: stats[0].estimatedValue,
      },
    });
  } catch (error) {
    console.error("Get listings error:", error);
    res.status(500).json({ message: "Server error loading listings" });
  }
};

const createListing = async (req, res) => {
  try {
    const farmerId = req.user.id;

    const { description, imageUrl } = req.body;
    const input = validateListingInput(req.body);

    if (input.error) {
      return res.status(400).json({ message: input.error });
    }

    const {
      livestockType,
      category,
      unit,
      breed,
      age,
      weight,
      price,
      quantity,
      healthStatus,
      location,
      fulfillmentOptions,
    } = input;

    if (await refuseUnverified(farmerId, res)) return;

    const uploadedImage = req.files?.image?.[0];
    const finalImageUrl = uploadedImage
      ? getFileUrl(uploadedImage, req)
      : imageUrl || null;

    const documents = collectDocuments(req, null);

    const requirement = await getActiveDocumentRequirement(livestockType, category);
    const missing = requirement ? getMissingDocuments(livestockType, category, documents) : [];
    if (missing.length) {
      return res.status(400).json({ message: missingDocumentsMessage(livestockType, category, missing) });
    }

    const vhcCheck = checkVhc(req, category, Boolean(requirement), null);
    if (vhcCheck.error) {
      return res.status(400).json({ message: vhcCheck.error });
    }

    const documentsJson = documents.length ? JSON.stringify(documents) : null;

    // "Auto Approved" publishes only listings that need no documents.
    const defaultStatus = await getDefaultListingStatus();
    const listingStatus = requirement && defaultStatus === "Available" ? "Pending" : defaultStatus;

    const [result] = await db.query(
      `INSERT INTO livestock_listings
      (farmer_id, livestock_type, category, breed, age, weight, price, quantity, unit, health_status, location,
       fulfillment_options, description, image_url, documents, status,
       ${VHC_COLUMNS.join(", ")})
      VALUES (${Array(16 + VHC_COLUMNS.length).fill("?").join(", ")})`,
      [
        farmerId,
        livestockType,
        category,
        breed,
        age,
        weight,
        price,
        quantity,
        unit,
        healthStatus,
        location,
        fulfillmentOptions,
        description,
        finalImageUrl,
        documentsJson,
        listingStatus,
        ...Object.values(vhcCheck.vhc),
      ]
    );

    await rememberListingFiles(result.insertId, farmerId, req.files);
    const outcome =
      listingStatus === "Draft" ? null : autoCheckMessage(await autoCheckListing(result.insertId, farmerId));
    if (outcome) {
      return res.status(201).json({ message: outcome });
    }

    // A draft has nothing for MAO to review yet, and an auto-approved
    // listing skipped review entirely — only a Pending listing actually
    // needs the admin's attention.
    if (listingStatus === "Pending") {
      const [[farmer]] = await db.query(
        "SELECT full_name FROM users WHERE id = ?",
        [farmerId]
      );

      await createNotification(
        "Listing Approval",
        "Listing submitted",
        `${farmer.full_name} submitted a ${livestockType} listing for review.`,
        result.insertId
      );
    }

    const responseMessage =
      listingStatus === "Available"
        ? "Listing published"
        : listingStatus === "Draft"
        ? "Listing saved as draft"
        : "Listing submitted for review";

    res.status(201).json({ message: responseMessage });
  } catch (error) {
    console.error("Create listing error:", error);
    res.status(500).json({ message: "Server error creating listing" });
  }
};

const countOpenDeals = async (listingId) => {
  const [[row]] = await db.query(
    "SELECT COUNT(*) AS n FROM transactions WHERE listing_id = ? AND status = 'Pending'",
    [listingId]
  );
  return Number(row.n) || 0;
};

// What a buyer and seller are negotiating on: an open deal's price and
// amount are worked out from these, so they can't change under it. Returns
// the first one that differs, or null. Weights are compared as numbers so
// an older free-text weight ("25kg") resaved as 25 doesn't count.
const changedDealField = (existing, input) => {
  if (existing.livestock_type !== input.livestockType) return "animal type";
  if ((existing.unit || "head") !== input.unit) return "selling unit";
  if (Number(existing.price) !== Number(input.price)) return "price";
  const existingKg = parseFloat(existing.weight);
  if (input.category === "livestock" && Number.isFinite(existingKg) && existingKg !== parseFloat(input.weight)) {
    return "weight";
  }
  return null;
};

const getListingById = async (req, res) => {
  try {
    const farmerId = req.user.id;
    const { id } = req.params;

    const [rows] = await db.query(
      "SELECT * FROM livestock_listings WHERE id = ? AND farmer_id = ?",
      [id, farmerId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ message: "Listing not found" });
    }

    // So the edit form can lock the fields open deals depend on.
    const openDeals = await countOpenDeals(id);

    const settings = await getSystemSettings();
    const documentsRequired = settings.document_verification !== 0;

    res.json({
      ...forFarmer(rows[0], documentsRequired),
      open_deals: openDeals,
      documents_required: documentsRequired,
    });
  } catch (error) {
    console.error("Get listing error:", error);
    res.status(500).json({ message: "Server error loading listing" });
  }
};

const updateListing = async (req, res) => {
  try {
    const farmerId = req.user.id;
    const { id } = req.params;

    const [existingRows] = await db.query(
      `SELECT image_url, documents, status, livestock_type, unit, price, weight, quantity, reviewed_by, auto_check,
        ${VHC_COLUMNS.join(", ")}
       FROM livestock_listings WHERE id = ? AND farmer_id = ?`,
      [id, farmerId]
    );

    if (existingRows.length === 0) {
      return res.status(404).json({ message: "Listing not found" });
    }

    if (await refuseUnverified(farmerId, res)) return;

    const { description, imageUrl } = req.body;
    const input = validateListingInput(req.body);

    if (input.error) {
      return res.status(400).json({ message: input.error });
    }

    const changed = changedDealField(existingRows[0], input);
    if (changed && (await countOpenDeals(id)) > 0) {
      return res.status(409).json({
        message: `This listing has an open deal, so its ${changed} can't be changed until the deal is completed or cancelled.`,
      });
    }

    const {
      livestockType,
      category,
      unit,
      breed,
      age,
      weight,
      price,
      quantity,
      healthStatus,
      location,
      fulfillmentOptions,
    } = input;

    const uploadedImage = req.files?.image?.[0];
    const finalImageUrl = uploadedImage
      ? getFileUrl(uploadedImage, req)
      : imageUrl || existingRows[0].image_url;

    const documents = collectDocuments(req, existingRows[0].documents);

    // A listing posted with only the old barangay health certificate has to
    // add the veterinary certificate (and proof of ownership for large
    // animals) the next time it's edited.
    const requirement = await getActiveDocumentRequirement(livestockType, category);
    const missing = requirement ? getMissingDocuments(livestockType, category, documents) : [];
    if (missing.length) {
      return res.status(400).json({ message: missingDocumentsMessage(livestockType, category, missing) });
    }

    const vhcCheck = checkVhc(req, category, Boolean(requirement), existingRows[0]);
    if (vhcCheck.error) {
      return res.status(400).json({ message: vhcCheck.error });
    }

    const documentsJson = documents.length ? JSON.stringify(documents) : null;

    // An approved listing that gets edited goes back to MAO for review —
    // otherwise approval could be used once and then the product, price or
    // documents swapped for anything. Skipped when the admin has set new
    // listings to be auto-approved, since nothing is reviewed then anyway.
    // A rejected or flagged listing the farmer has fixed goes back to MAO
    // too — otherwise it would stay rejected however it was corrected.
    const defaultStatus = await getDefaultListingStatus();
    const previousStatus = existingRows[0].status;
    const isResubmission = previousStatus === "Rejected" || previousStatus === "Flagged";
    const needsReReview = (previousStatus === "Available" || isResubmission) && defaultStatus !== "Available";
    // A new or changed VHC always has to be reviewed, whatever the default
    // listing status is. A draft stays a draft until it's submitted.
    // So do a new document, more animals than before (the same certificate
    // may already have been sold against), another kind of animal, and a
    // rejected live animal, which "Auto Approved" doesn't publish.
    const isLive = category === "livestock" && Boolean(requirement);
    const hasNewDocument = DOCUMENT_UPLOAD_TYPES.some((type) => req.files?.[`doc_${type}`]?.[0]);
    const raisedQuantity = isLive && !vhcCheck.isNew && Number(quantity) > Number(existingRows[0].quantity);
    const changedType = isLive && existingRows[0].livestock_type !== livestockType;
    const vhcNeedsReview =
      previousStatus !== "Draft" &&
      (vhcCheck.isNew || hasNewDocument || raisedQuantity || changedType || (isLive && isResubmission));
    // What the automatic check rejected is never published without MAO.
    const autoRejected = isResubmission && parseAutoCheck(existingRows[0].auto_check)?.result === "failed";
    const newStatus = needsReReview || vhcNeedsReview || autoRejected
      ? "Pending"
      : isResubmission
      ? "Available"
      : previousStatus;

    // Buyers see "verified by MAO" on an Available listing MAO reviewed.
    // A listing that stays on (or returns to) the marketplace after this
    // edit without going back to MAO isn't what MAO reviewed any more —
    // and after a resubmission the last review was a rejection — so the
    // review is cleared.
    const reviewReset =
      newStatus === "Available" ? ", reviewed_by = NULL, reviewed_at = NULL, auto_approved_at = NULL" : ", auto_approved_at = NULL";

    await db.query(
      `UPDATE livestock_listings
      SET livestock_type = ?, category = ?, breed = ?, age = ?, weight = ?, price = ?, quantity = ?,
          unit = ?, health_status = ?, location = ?, fulfillment_options = ?, description = ?, image_url = ?, documents = ?, status = ?,
          ${VHC_COLUMNS.map((column) => `${column} = ?`).join(", ")}${reviewReset}
      WHERE id = ? AND farmer_id = ?`,
      [
        livestockType,
        category,
        breed,
        age,
        weight,
        price,
        quantity,
        unit,
        healthStatus,
        location,
        fulfillmentOptions,
        description,
        finalImageUrl,
        documentsJson,
        newStatus,
        ...Object.values(vhcCheck.vhc),
        id,
        farmerId,
      ]
    );

    const newFiles = await rememberListingFiles(id, farmerId, req.files);
    // Also when an automatically approved listing is edited and has to be
    // approved again; one MAO reviewed goes back to MAO.
    const recheck = newStatus === "Pending" && previousStatus === "Available" && !existingRows[0].reviewed_by;
    const outcome =
      (newFiles || vhcCheck.isNew || recheck) && newStatus !== "Draft"
        ? autoCheckMessage(await autoCheckListing(id, farmerId, { canApprove: !raisedQuantity }))
        : null;
    if (outcome) {
      return res.json({ message: outcome });
    }

    if (newStatus === "Pending" && previousStatus !== "Pending") {
      const [[farmer]] = await db.query(
        "SELECT full_name FROM users WHERE id = ?",
        [farmerId]
      );

      await createNotification(
        "Listing Approval",
        isResubmission ? "Listing resubmitted" : "Listing edited",
        isResubmission
          ? `${farmer.full_name} fixed and resubmitted a ${previousStatus.toLowerCase()} ${livestockType} listing for review.`
          : `${farmer.full_name} edited ${previousStatus === "Sold" ? "a sold" : "an approved"} ${livestockType} listing — it needs review again.`,
        id
      );

      return res.json({ message: "Listing updated and sent back for review" });
    }

    res.json({ message: "Listing updated successfully" });
  } catch (error) {
    console.error("Update listing error:", error);
    res.status(500).json({ message: "Server error updating listing" });
  }
};

// Replaces only the VHC of the farmer's own listing (the "Upload new VHC"
// button). A new certificate sends the listing back to MAO as Pending.
const updateListingVhc = async (req, res) => {
  try {
    const farmerId = req.user.id;
    const { id } = req.params;

    const [[listing]] = await db.query(
      `SELECT livestock_type, category, status, quantity, documents FROM livestock_listings
       WHERE id = ? AND farmer_id = ? AND status != 'Removed'`,
      [id, farmerId]
    );

    if (!listing) {
      return res.status(404).json({ message: "Listing not found" });
    }

    if (getCategory(listing.livestock_type, listing.category) !== "livestock") {
      return res.status(400).json({ message: `Farm products don't need a ${VHC_LABEL}` });
    }

    if (await refuseUnverified(farmerId, res)) return;

    // Back to Pending would let a sold-out listing be approved with no stock.
    if (listing.status === "Sold") {
      return res.status(409).json({
        message: "This listing is sold out. Edit the listing to set its new quantity and VHC together.",
      });
    }

    const file = req.files?.doc_vet_health?.[0];
    const vhc = readVhc(req.body);
    const error =
      (file ? validateVhcFile(file) : `Please attach the ${VHC_LABEL} photo or scan`) ||
      validateNewVhc(vhc) ||
      validateHeadCount(vhc, listing.quantity);
    if (error) {
      return res.status(400).json({ message: error });
    }

    const newStatus = listing.status === "Draft" ? "Draft" : "Pending";

    // Matching the status that was read keeps a sale or a removal that
    // happened meanwhile from being undone.
    const [result] = await db.query(
      `UPDATE livestock_listings
      SET ${VHC_COLUMNS.map((column) => `${column} = ?`).join(", ")}, documents = ?, status = ?, auto_approved_at = NULL
      WHERE id = ? AND farmer_id = ? AND status = ?`,
      [
        ...Object.values(vhc),
        JSON.stringify(collectDocuments(req, listing.documents)),
        newStatus,
        id,
        farmerId,
        listing.status,
      ]
    );

    if (result.affectedRows === 0) {
      return res.status(409).json({ message: "This listing just changed. Please reload the page and try again." });
    }

    await rememberListingFiles(id, farmerId, req.files);
    const outcome = newStatus === "Pending" ? autoCheckMessage(await autoCheckListing(id, farmerId)) : null;
    if (outcome) {
      return res.json({ message: outcome });
    }

    if (newStatus === "Pending") {
      const [[farmer]] = await db.query("SELECT full_name FROM users WHERE id = ?", [farmerId]);

      await createNotification(
        "Listing Approval",
        "New health certificate",
        `${farmer.full_name} uploaded a new ${VHC_LABEL} for a ${listing.livestock_type} listing — it needs review.`,
        id
      );
    }

    res.json({
      message: newStatus === "Pending" ? "VHC uploaded and sent to MAO for review" : "VHC saved to your draft",
    });
  } catch (error) {
    console.error("Update listing VHC error:", error);
    res.status(500).json({ message: "Server error uploading the certificate" });
  }
};

const deleteListing = async (req, res) => {
  try {
    const farmerId = req.user.id;
    const { id } = req.params;

    const [result] = await db.query(
      "UPDATE livestock_listings SET status = 'Removed' WHERE id = ? AND farmer_id = ?",
      [id, farmerId]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ message: "Listing not found" });
    }

    res.json({ message: "Listing removed successfully" });
  } catch (error) {
    console.error("Delete listing error:", error);
    res.status(500).json({ message: "Server error removing listing" });
  }
};

const publishListing = async (req, res) => {
  try {
    const farmerId = req.user.id;
    const { id } = req.params;

    const [[listing]] = await db.query(
      `SELECT livestock_type, category, status, ${VHC_COLUMNS.join(", ")}
       FROM livestock_listings WHERE id = ? AND farmer_id = ?`,
      [id, farmerId]
    );

    if (!listing) {
      return res.status(404).json({ message: "Listing not found" });
    }

    if (await refuseUnverified(farmerId, res)) return;

    if (listing.status !== "Draft") {
      return res.status(400).json({ message: "Only draft listings can be published" });
    }

    const requirement = await getActiveDocumentRequirement(listing.livestock_type, listing.category);
    if (requirement) {
      const [[withDocs]] = await db.query(
        "SELECT documents FROM livestock_listings WHERE id = ?",
        [id]
      );
      const missing = getMissingDocuments(listing.livestock_type, listing.category, withDocs.documents);

      if (missing.length) {
        return res
          .status(400)
          .json({ message: missingDocumentsMessage(listing.livestock_type, listing.category, missing) });
      }

      const vhcError = validateNewVhc(storedVhc(listing));
      if (vhcError) {
        return res.status(400).json({ message: `${vhcError}. Edit the draft to update its VHC.` });
      }
    }

    await db.query(
      "UPDATE livestock_listings SET status = 'Pending' WHERE id = ? AND farmer_id = ?",
      [id, farmerId]
    );

    const outcome = autoCheckMessage(await autoCheckListing(id, farmerId));
    if (outcome) {
      return res.json({ message: outcome });
    }

    const [[farmer]] = await db.query(
      "SELECT full_name FROM users WHERE id = ?",
      [farmerId]
    );

    await createNotification(
      "Listing Approval",
      "Listing submitted",
      `${farmer.full_name} submitted a ${listing.livestock_type} listing for review.`,
      id
    );

    res.json({ message: "Listing submitted for review" });
  } catch (error) {
    console.error("Publish listing error:", error);
    res.status(500).json({ message: "Server error publishing listing" });
  }
};

module.exports = {
  getMyListings,
  createListing,
  getListingById,
  updateListing,
  updateListingVhc,
  deleteListing,
  publishListing,
};