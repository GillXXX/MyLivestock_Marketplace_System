const db = require("../config/db");
const { withTravelPermitLink } = require("../utils/travelPermit");
const bcrypt = require("bcryptjs");
const { autoCheckAccount, isAutoVerified, publicAutoCheck } = require("../utils/autoCheck");
const { createNotification } = require("../utils/notify");
const { getFileUrl } = require("../middleware/uploadMiddleware");
const {
  isStrongPassword,
  PASSWORD_REQUIREMENTS_MESSAGE,
  pickProfileFields,
} = require("../utils/validators");
const {
  CANCEL_REQUEST_AUTO_APPROVE_HOURS,
  closeOrderAndReturnStock,
  autoApproveExpiredCancellations,
} = require("../utils/orderStock");
const { barangayLocation, buildAddress, cleanAddressParts } = require("../utils/veruelaPlaces");
const { farmPinStatus, FARM_PIN_OUTSIDE_MESSAGE } = require("../utils/veruelaMap");
const { storedFileRef, deletePrivateFiles } = require("../utils/privateFiles");
const { getSystemSettings } = require("../utils/systemSettings");
const { VHC_COLUMNS, withVhc } = require("../utils/vhc");

const WORKFLOW_STEPS = ["Inquiry", "Negotiation", "Confirmation", "Completed"];

exports.getFarmerDashboard = async (req, res) => {
  try {
    const userId = req.user.id || req.user.userId;

    const [userRows] = await db.query(
      `
      SELECT
        id,
        full_name,
        email,
        phone,
        location,
        farm_location,
        role,
        profile_image,
        is_verified,
        verification_status,
        verification_note
      FROM users
      WHERE id = ?
      `,
      [userId]
    );

    if (userRows.length === 0) {
      return res.status(404).json({ message: "User not found" });
    }

    const user = userRows[0];

    if (user.role !== "farmer") {
      return res.status(403).json({ message: "Farmer only" });
    }

    const [listings] = await db.query(
      `
      SELECT
        id,
        livestock_type,
        category,
        unit,
        breed,
        price,
        status,
        image_url,
        documents,
        ${VHC_COLUMNS.join(", ")}
      FROM livestock_listings
      WHERE farmer_id = ? AND status != 'Removed'
      ORDER BY id DESC
      LIMIT 5
      `,
      [userId]
    );

    // Live animals whose VHC the farmer has to do something about. Drafts
    // and sold-out listings don't need one until they're posted again.
    const { document_verification } = await getSystemSettings();
    const documentsRequired = document_verification !== 0;
    const [vhcRows] = await db.query(
      `
      SELECT id, livestock_type, category, breed, status, review_note, documents, ${VHC_COLUMNS.join(", ")}
      FROM livestock_listings
      WHERE farmer_id = ? AND status NOT IN ('Removed', 'Draft', 'Sold')
      ORDER BY id DESC
      `,
      [userId]
    );
    const urgency = ["Rejected", "Expired", "Missing"];
    const vhcAlerts = vhcRows
      .map((row) => withVhc(row, documentsRequired))
      .filter((row) => urgency.includes(row.vhc_status))
      .sort((a, b) => urgency.indexOf(a.vhc_status) - urgency.indexOf(b.vhc_status));

    const [activeRows] = await db.query(
      `
      SELECT COUNT(*) AS activeListings
      FROM livestock_listings
      WHERE farmer_id = ?
      AND LOWER(status) IN ('available', 'active', 'approved')
      `,
      [userId]
    );

    const [listingBreakdownRows] = await db.query(
      `
      SELECT
        COUNT(*) AS totalListings,
        SUM(CASE WHEN status = 'Pending' THEN 1 ELSE 0 END) AS pendingReview,
        SUM(CASE WHEN status IN ('Flagged', 'Rejected') THEN 1 ELSE 0 END) AS flaggedCount,
        SUM(CASE WHEN status = 'Sold' THEN 1 ELSE 0 END) AS soldCount,
        SUM(CASE WHEN status = 'Draft' THEN 1 ELSE 0 END) AS draftCount,
        COALESCE(SUM(views), 0) AS marketplaceViews
      FROM livestock_listings
      WHERE farmer_id = ? AND status != 'Removed'
      `,
      [userId]
    );

    const [flaggedListings] = await db.query(
      `
      SELECT id, livestock_type, breed, status, review_note
      FROM livestock_listings
      WHERE farmer_id = ? AND status IN ('Flagged', 'Rejected')
      ORDER BY created_at DESC
      LIMIT 3
      `,
      [userId]
    );

    const [inquiryRows] = await db.query(
      `SELECT COUNT(*) AS buyerInquiries FROM conversations WHERE farmer_id = ?`,
      [userId]
    );

    const [txStatsRows] = await db.query(
      `
      SELECT
        SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END) AS completedSales,
        COALESCE(SUM(CASE WHEN status = 'Completed' THEN amount ELSE 0 END), 0) AS tradeValue
      FROM transactions
      WHERE farmer_id = ?
      `,
      [userId]
    );

    const [workflows] = await db.query(
      `
      SELECT
        t.workflow_step,
        l.livestock_type,
        l.category,
        l.unit,
        l.image_url,
        buyer.full_name AS buyer_name
      FROM transactions t
      JOIN livestock_listings l ON t.listing_id = l.id
      JOIN users buyer ON t.buyer_id = buyer.id
      WHERE t.farmer_id = ? AND t.status != 'Completed'
      ORDER BY t.created_at DESC
      LIMIT 5
      `,
      [userId]
    );

    const [activities] = await db.query(
      `
      (
        SELECT
          CONCAT('New listing posted: ', livestock_type) AS title,
          CONCAT(COALESCE(breed, 'No breed'), ' • ', status) AS text,
          created_at
        FROM livestock_listings
        WHERE farmer_id = ?
      )
      UNION ALL
      (
        SELECT
          'New buyer inquiry' AS title,
          CONCAT(buyer.full_name, ' inquired about ', l.livestock_type) AS text,
          c.created_at
        FROM conversations c
        JOIN livestock_listings l ON c.listing_id = l.id
        JOIN users buyer ON c.buyer_id = buyer.id
        WHERE c.farmer_id = ?
      )
      UNION ALL
      (
        SELECT
          CONCAT('Transaction update: ', t.workflow_step) AS title,
          CONCAT(l.livestock_type, ' with ', buyer.full_name) AS text,
          t.created_at
        FROM transactions t
        JOIN livestock_listings l ON t.listing_id = l.id
        JOIN users buyer ON t.buyer_id = buyer.id
        WHERE t.farmer_id = ?
      )
      ORDER BY created_at DESC
      LIMIT 20
      `,
      [userId, userId, userId]
    );

    res.json({
      user,
      stats: {
        activeListings: activeRows[0].activeListings || 0,
        buyerInquiries: inquiryRows[0].buyerInquiries || 0,
        completedSales: txStatsRows[0].completedSales || 0,
        tradeValue: txStatsRows[0].tradeValue || 0,
        totalListings: listingBreakdownRows[0].totalListings || 0,
        pendingReview: listingBreakdownRows[0].pendingReview || 0,
        flaggedCount: listingBreakdownRows[0].flaggedCount || 0,
        soldCount: listingBreakdownRows[0].soldCount || 0,
        draftCount: listingBreakdownRows[0].draftCount || 0,
        marketplaceViews: listingBreakdownRows[0].marketplaceViews || 0,
      },
      listings: listings.map((listing) => withVhc(listing, documentsRequired)),
      vhcAlerts,
      activities,
      workflows,
      flaggedListings,
    });
  } catch (error) {
    console.log(error);
    res.status(500).json({ message: "Dashboard server error" });
  }
};

exports.getFarmerProfile = async (req, res) => {
  try {
    const userId = req.user.id || req.user.userId;

    const [rows] = await db.query(
      `
      SELECT
        id,
        full_name,
        email,
        phone,
        location,
        farm_location,
        farm_lat,
        farm_lng,
        barangay,
        purok,
        sitio,
        role,
        about,
        profile_image,
        is_verified,
        verification_document,
        verification_status,
        verification_note,
        verification_submitted_at,
        rsbsa_number,
        auto_check,
        YEAR(created_at) AS joinedYear
      FROM users
      WHERE id = ?
      `,
      [userId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ message: "Farmer profile not found" });
    }

    rows[0].auto_check = publicAutoCheck(rows[0].auto_check);

    const [activeRows] = await db.query(
      `
      SELECT COUNT(*) AS activeListings
      FROM livestock_listings
      WHERE farmer_id = ?
      AND LOWER(status) IN ('available', 'active', 'approved')
      `,
      [userId]
    );

    const [salesRows] = await db.query(
      `
      SELECT COALESCE(SUM(amount), 0) AS totalSales
      FROM transactions
      WHERE farmer_id = ? AND status = 'Completed'
      `,
      [userId]
    );

    const settings = await getSystemSettings();

    res.json({
      ...rows[0],
      activeListings: activeRows[0].activeListings || 0,
      totalSales: salesRows[0].totalSales || 0,
      // System Settings > "Require document verification", so the listing
      // form asks for the same documents the server will insist on.
      documentsRequired: settings.document_verification !== 0,
    });
  } catch (error) {
    console.log(error);
    res.status(500).json({ message: "Server error" });
  }
};

exports.updateFarmerProfile = async (req, res) => {
  try {
    const userId = req.user.id || req.user.userId;

    const { error, fields } = pickProfileFields(
      req.body,
      ["phone", "about"],
      [
        ["farm_lat", 90],
        ["farm_lng", 180],
      ]
    );

    if (error) {
      return res.status(400).json({ message: error });
    }

    // A farm pin is saved whole (or cleared whole), and must be in Veruela.
    if ("farm_lat" in fields || "farm_lng" in fields) {
      const { farm_lat: lat, farm_lng: lng } = fields;
      if (lat === undefined || lng === undefined || (lat === null) !== (lng === null)) {
        return res.status(400).json({ message: "Please pick a valid farm location on the map" });
      }
      if (lat !== null && farmPinStatus(lat, lng) === "outside") {
        return res.status(400).json({ message: FARM_PIN_OUTSIDE_MESSAGE });
      }
    }

    // The name is what the ID was checked against.
    if (fields.full_name !== undefined) {
      const [[current]] = await db.query("SELECT full_name, is_verified, verification_status FROM users WHERE id = ?", [
        userId,
      ]);
      if (
        current &&
        current.full_name !== fields.full_name &&
        (current.is_verified || current.verification_status === "Pending")
      ) {
        return res.status(409).json({
          message: "Your name can't be changed while your account is verified or being reviewed. Please contact MAO.",
        });
      }
    }

    // Barangay / purok / sitio come from dropdowns; the location and farm
    // address are built from them so every farmer's is written the same way.
    if (req.body.barangay !== undefined) {
      const address = cleanAddressParts(req.body);
      if (address.error) {
        return res.status(400).json({ message: address.error });
      }
      Object.assign(fields, address, {
        location: barangayLocation(address.barangay),
        farm_location: buildAddress(address),
      });

      // The barangay is part of what's verified.
      const [[account]] = await db.query(
        "SELECT full_name, barangay, is_verified, verification_status FROM users WHERE id = ?",
        [userId]
      );
      if (account && account.barangay && account.barangay !== address.barangay) {
        if (account.verification_status === "Pending") {
          return res.status(409).json({
            message: "Your barangay can't be changed while your verification documents are being reviewed",
          });
        }
        if (account.is_verified) {
          await createNotification(
            "Verification Request",
            "Verified farmer changed barangay",
            `${account.full_name} moved from ${account.barangay} to ${address.barangay}. Their certificate is for the old barangay.`,
            userId
          );
        }
      }
    }

    if (req.file) {
      fields.profile_image = getFileUrl(req.file, req);
    }

    if (Object.keys(fields).length > 0) {
      await db.query("UPDATE users SET ? WHERE id = ?", [fields, userId]);
    }

    res.json({ message: "Profile updated successfully" });
  } catch (error) {
    console.log(error);
    res.status(500).json({ message: "Update failed" });
  }
};

exports.getFarmerTransactions = async (req, res) => {
  try {
    const farmerId = req.user.id || req.user.userId;

    await autoApproveExpiredCancellations();

    const [transactions] = await db.query(
      `
      SELECT
        t.id,
        t.amount,
        t.quantity,
        t.workflow_step,
        t.status,
        t.created_at,
        t.updated_at,
        t.cancel_requested_at,
        t.cancel_reason,
        t.cancel_outcome,
        t.cancel_responded_at,
        t.listed_amount,
        t.offer_unit_price,
        t.offer_method,
        t.offer_delivery_fee,
        t.offer_pickup_date,
        t.offer_pickup_place,
        t.offer_payment,
        t.offer_note,
        t.offer_by,
        t.terms_agreed_at,
        t.actual_weight_kg,
        t.travel_scope,
        t.travel_destination,
        t.travel_permit_file,
        t.travel_permit_uploaded_at,
        l.price AS listing_price,
        l.weight AS listing_weight,
        l.livestock_type,
        l.category,
        l.unit,
        l.breed,
        l.location,
        l.image_url,
        u.full_name AS buyer_name,
        u.created_at AS buyer_joined_at,
        (
          SELECT c.id FROM conversations c
          WHERE c.listing_id = t.listing_id
            AND c.farmer_id = t.farmer_id
            AND c.buyer_id = t.buyer_id
          LIMIT 1
        ) AS conversation_id,
        (
          SELECT COUNT(*) FROM transactions t2 WHERE t2.buyer_id = t.buyer_id
        ) AS buyer_total_deals,
        (
          SELECT COUNT(*) FROM transactions t2
          WHERE t2.buyer_id = t.buyer_id AND t2.status = 'Completed'
        ) AS buyer_completed_deals,
        (
          SELECT COUNT(*) FROM transactions t2
          WHERE t2.buyer_id = t.buyer_id AND t2.status = 'Cancelled'
        ) AS buyer_cancelled_deals
      FROM transactions t
      JOIN livestock_listings l ON t.listing_id = l.id
      JOIN users u ON t.buyer_id = u.id
      WHERE t.farmer_id = ?
      ORDER BY t.created_at DESC
      `,
      [farmerId]
    );

    const [statsRows] = await db.query(
      `
      SELECT
        COUNT(*) AS totalTransactions,
        SUM(CASE WHEN status = 'Pending' THEN 1 ELSE 0 END) AS pendingDeals,
        SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END) AS completed,
        SUM(CASE WHEN status IN ('Declined', 'Cancelled') THEN 1 ELSE 0 END) AS declined,
        COALESCE(SUM(CASE WHEN status = 'Completed' THEN amount ELSE 0 END), 0) AS tradeValue
      FROM transactions
      WHERE farmer_id = ?
      `,
      [farmerId]
    );

    res.json({
      transactions: transactions.map(withTravelPermitLink),
      stats: {
        totalTransactions: statsRows[0].totalTransactions || 0,
        pendingDeals: statsRows[0].pendingDeals || 0,
        completed: statsRows[0].completed || 0,
        declined: statsRows[0].declined || 0,
        tradeValue: statsRows[0].tradeValue || 0,
      },
      cancelAutoApproveHours: CANCEL_REQUEST_AUTO_APPROVE_HOURS,
    });
  } catch (error) {
    console.error("Farmer transactions error:", error);
    res.status(500).json({ message: "Server error loading transactions" });
  }
};

exports.advanceTransactionStep = async (req, res) => {
  try {
    const farmerId = req.user.id || req.user.userId;
    const { id } = req.params;

    const [rows] = await db.query(
      `SELECT t.id, t.farmer_id, t.listing_id, t.workflow_step, t.status,
              t.cancel_requested_at, t.cancel_outcome,
              l.livestock_type, buyer.full_name AS buyer_name
       FROM transactions t
       JOIN livestock_listings l ON t.listing_id = l.id
       JOIN users buyer ON t.buyer_id = buyer.id
       WHERE t.id = ?`,
      [id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ message: "Transaction not found" });
    }

    const transaction = rows[0];

    if (transaction.farmer_id !== farmerId) {
      return res.status(403).json({ message: "Not authorized for this transaction" });
    }

    if (["Declined", "Cancelled"].includes(transaction.status)) {
      return res.status(400).json({ message: `This transaction is ${transaction.status.toLowerCase()} and cannot be advanced` });
    }

    if (transaction.cancel_requested_at && !transaction.cancel_outcome) {
      return res.status(400).json({ message: "The buyer asked to cancel this order. Approve or reject the request first." });
    }

    if (transaction.workflow_step === "Confirmation") {
      return res.status(400).json({ message: "Waiting for the buyer to confirm and complete this transaction" });
    }

    const currentIndex = WORKFLOW_STEPS.indexOf(transaction.workflow_step);
    const nextStep = WORKFLOW_STEPS[currentIndex + 1];

    if (!nextStep) {
      return res.status(400).json({ message: "This transaction is already completed" });
    }

    // Negotiation and confirmation are entirely between the buyer and
    // seller — MAO can monitor every transaction, but doesn't get to block
    // it from advancing.
    // Only moves from the step that was just read, so a double-click can't
    // skip a stage, and not once the order has been closed meanwhile.
    const [advanceResult] = await db.query(
      `UPDATE transactions SET workflow_step = ?
       WHERE id = ? AND workflow_step = ? AND status = 'Pending'
         AND (cancel_requested_at IS NULL OR cancel_outcome IS NOT NULL)`,
      [nextStep, id, transaction.workflow_step]
    );

    if (advanceResult.affectedRows === 0) {
      return res.status(409).json({ message: "This transaction was already updated. Please refresh." });
    }

    await createNotification(
      "Transaction Alert",
      "Transaction update",
      `${transaction.livestock_type} deal with ${transaction.buyer_name} moved to "${nextStep}".`,
      id
    );

    res.json({ message: "Transaction advanced successfully", workflow_step: nextStep, status: transaction.status });
  } catch (error) {
    console.error("Advance transaction error:", error);
    res.status(500).json({ message: "Server error advancing transaction" });
  }
};

exports.declineTransaction = async (req, res) => {
  try {
    const farmerId = req.user.id || req.user.userId;
    const { id } = req.params;

    const [rows] = await db.query(
      `SELECT t.id, t.farmer_id, t.listing_id, t.quantity, t.status, t.cancel_requested_at, t.cancel_outcome,
              l.livestock_type, buyer.full_name AS buyer_name
       FROM transactions t
       JOIN livestock_listings l ON t.listing_id = l.id
       JOIN users buyer ON t.buyer_id = buyer.id
       WHERE t.id = ?`,
      [id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ message: "Transaction not found" });
    }

    const transaction = rows[0];

    if (transaction.farmer_id !== farmerId) {
      return res.status(403).json({ message: "Not authorized for this transaction" });
    }

    if (["Completed", "Declined", "Cancelled"].includes(transaction.status)) {
      return res.status(400).json({ message: `This transaction is already ${transaction.status.toLowerCase()}` });
    }

    if (transaction.cancel_requested_at && !transaction.cancel_outcome) {
      return res.status(400).json({ message: "The buyer asked to cancel this order. Approve or reject the request instead." });
    }

    // Return the reserved stock to the listing now that the order fell through.
    if (!(await closeOrderAndReturnStock(transaction, "Declined"))) {
      return res.status(409).json({ message: "This transaction was already updated. Please refresh." });
    }

    await createNotification(
      "Transaction Alert",
      "Offer declined",
      `${transaction.livestock_type} offer from ${transaction.buyer_name} was declined by the seller.`,
      id
    );

    res.json({ message: "Offer declined successfully" });
  } catch (error) {
    console.error("Decline transaction error:", error);
    res.status(500).json({ message: "Server error declining transaction" });
  }
};

// The seller's answer to a buyer's cancellation request. Approving cancels
// the order (counted as the buyer's cancellation) and returns the stock;
// rejecting keeps the order going. Either way only an unanswered request
// on the seller's own pending order.
exports.respondToCancellation = async (req, res) => {
  try {
    const farmerId = req.user.id || req.user.userId;
    const { id } = req.params;
    const { decision } = req.body;

    if (decision !== "approve" && decision !== "reject") {
      return res.status(400).json({ message: "Decision must be approve or reject" });
    }

    const [[transaction]] = await db.query(
      `SELECT t.id, t.farmer_id, t.listing_id, t.quantity, t.status, t.cancel_requested_at, t.cancel_outcome,
              l.livestock_type, buyer.full_name AS buyer_name
       FROM transactions t
       JOIN livestock_listings l ON t.listing_id = l.id
       JOIN users buyer ON t.buyer_id = buyer.id
       WHERE t.id = ?`,
      [id]
    );

    if (!transaction) {
      return res.status(404).json({ message: "Transaction not found" });
    }

    if (transaction.farmer_id !== farmerId) {
      return res.status(403).json({ message: "Not authorized for this transaction" });
    }

    if (transaction.status !== "Pending" || !transaction.cancel_requested_at || transaction.cancel_outcome) {
      return res.status(409).json({ message: "There's no open cancellation request on this order. Please refresh." });
    }

    if (decision === "approve") {
      const approved = await closeOrderAndReturnStock(transaction, "Cancelled", {
        set: { cancel_outcome: "Approved", cancel_responded_at: new Date() },
        onlyIf: "openCancelRequest",
      });

      if (!approved) {
        return res.status(409).json({ message: "This transaction was already updated. Please refresh." });
      }
    } else {
      const [rejectResult] = await db.query(
        `UPDATE transactions SET cancel_outcome = 'Rejected', cancel_responded_at = NOW()
         WHERE id = ? AND status = 'Pending' AND cancel_requested_at IS NOT NULL AND cancel_outcome IS NULL`,
        [id]
      );

      if (rejectResult.affectedRows === 0) {
        return res.status(409).json({ message: "This transaction was already updated. Please refresh." });
      }
    }

    await createNotification(
      "Transaction Alert",
      decision === "approve" ? "Cancellation approved" : "Cancellation rejected",
      `The seller ${decision === "approve" ? "approved" : "rejected"} ${transaction.buyer_name}'s request to cancel the ${transaction.livestock_type} order.`,
      id
    );

    res.json({
      message: decision === "approve" ? "Order cancelled and stock returned" : "Cancellation rejected — the order continues",
    });
  } catch (error) {
    console.error("Respond to cancellation error:", error);
    res.status(500).json({ message: "Server error responding to the cancellation request" });
  }
};

exports.submitVerification = async (req, res) => {
  try {
    const farmerId = req.user.id || req.user.userId;

    const govId = req.files?.government_id?.[0];
    const barangayCert = req.files?.barangay_certificate?.[0];

    if (!govId || !barangayCert) {
      return res.status(400).json({
        message: "Please attach both a valid government ID and a barangay certificate",
      });
    }

    // Optional: the farmer's number in the Registry System for Basic
    // Sectors in Agriculture, for MAO to look up.
    const rsbsaNumber = String(req.body?.rsbsa_number ?? "").trim();
    if (rsbsaNumber && !/^[0-9A-Za-z-]{5,40}$/.test(rsbsaNumber)) {
      return res.status(400).json({
        message: "Please enter a valid RSBSA number (letters, numbers and dashes), or leave it blank",
      });
    }

    if (String(req.body?.certified) !== "1") {
      return res.status(400).json({
        message: "Please confirm that the documents are yours and that they may be checked",
      });
    }

    const [[account]] = await db.query(
      "SELECT full_name, barangay, is_verified, verification_status, verification_document FROM users WHERE id = ?",
      [farmerId]
    );
    if (!account?.barangay) {
      return res.status(400).json({ message: "Please set your barangay in your profile first" });
    }
    if (account.is_verified) {
      return res.status(409).json({ message: "Your account is already verified" });
    }

    const documentsJson = JSON.stringify([
      { type: "Government ID", ...storedFileRef(govId, getFileUrl, req) },
      { type: "Barangay Certificate", ...storedFileRef(barangayCert, getFileUrl, req) },
    ]);

    const [submitted] = await db.query(
      `UPDATE users
       SET verification_document = ?, verification_status = 'Pending', verification_note = NULL, verification_submitted_at = NOW(),
           rsbsa_number = ?
       WHERE id = ? AND is_verified = 0 AND (verification_status IS NULL OR verification_status <> 'Pending')`,
      [documentsJson, rsbsaNumber || null, farmerId]
    );
    if (!submitted.affectedRows) {
      return res.status(409).json({ message: "Your documents are already waiting for review" });
    }
    deletePrivateFiles(account.verification_document);

    const { rejected, approved } = await autoCheckAccount(farmerId, {
      governmentId: govId,
      barangayCertificate: barangayCert,
      rsbsaNumber,
    });
    if (approved) {
      return res.json({ message: "Approved automatically. Your account is verified and you can post listings." });
    }
    if (rejected) {
      return res.json({
        message: `Not accepted. ${rejected} Please submit the correct documents. If this is a mistake, submit the same files again and MAO will review them.`,
      });
    }

    await createNotification(
      "Verification Request",
      "Farmer verification submitted",
      `${account.full_name} submitted documents for account verification.`,
      farmerId
    );

    res.json({ message: "Verification documents submitted. MAO will review them shortly." });
  } catch (error) {
    console.error("Submit verification error:", error);
    res.status(500).json({ message: "Server error submitting verification" });
  }
};

// Shared by getFarmerNotifications and markAllFarmerNotificationsRead so the
// "which notifications exist" logic can't drift between the two.
async function buildFarmerNotifications(farmerId) {
    const notifications = [];

    const [[account]] = await db.query(
      `SELECT verification_status, verification_note, verification_submitted_at, verification_reviewed_at,
              verification_reviewed_by, auto_check
       FROM users WHERE id = ?`,
      [farmerId]
    );
    const submittedAt = account?.verification_submitted_at;
    if (submittedAt && ["Pending", "Approved", "Rejected"].includes(account.verification_status)) {
      const reviewed = account.verification_reviewed_at;
      notifications.push({
        // A new result is a new notification, unread again.
        id: `V-${new Date(submittedAt).getTime()}-${account.verification_status}`,
        type: "Account Verification",
        title: {
          Pending: "Verification documents submitted",
          Approved: "Account verified",
          Rejected: "Verification rejected",
        }[account.verification_status],
        message: {
          Pending: "Your ID and barangay certificate are waiting for MAO's review.",
          Approved: `${isAutoVerified(account) ? "The system" : "MAO"} verified your account. You can post listings.`,
          Rejected: `Reason: ${account.verification_note || "not given"}. Submit your documents again in your profile.`,
        }[account.verification_status],
        time: reviewed && new Date(reviewed) > new Date(submittedAt) ? reviewed : submittedAt,
        status: account.verification_status === "Pending" ? "Read" : "Unread",
      });
    }

    const [listings] = await db.query(
      `
      SELECT id, livestock_type, breed, status, review_note, created_at
      FROM livestock_listings
      WHERE farmer_id = ?
      ORDER BY created_at DESC
      LIMIT 10
      `,
      [farmerId]
    );

    listings.forEach((item) => {
      const title =
        item.status === "Available"
          ? "Listing approved"
          : item.status === "Rejected"
          ? "Listing rejected"
          : item.status === "Flagged"
          ? "Listing flagged for review"
          : "Listing submitted";

      const base = `Your ${item.livestock_type} (${item.breed || "No breed"}) listing is ${item.status}.`;

      notifications.push({
        id: `L-${item.id}`,
        type: "Listing Status",
        title,
        message:
          (item.status === "Rejected" || item.status === "Flagged") && item.review_note
            ? `${base} Reason: ${item.review_note}`
            : base,
        time: item.created_at,
        status: item.status === "Pending" ? "Unread" : "Read",
      });
    });

    const [inquiries] = await db.query(
      `
      SELECT c.id, c.created_at, c.farmer_last_read_at, l.livestock_type, buyer.full_name AS buyer_name,
        (SELECT MAX(created_at) FROM messages m WHERE m.conversation_id = c.id) AS last_message_at,
        (SELECT sender_id FROM messages m WHERE m.conversation_id = c.id ORDER BY created_at DESC LIMIT 1) AS last_sender_id
      FROM conversations c
      JOIN livestock_listings l ON c.listing_id = l.id
      JOIN users buyer ON c.buyer_id = buyer.id
      WHERE c.farmer_id = ?
      ORDER BY c.created_at DESC
      LIMIT 10
      `,
      [farmerId]
    );

    inquiries.forEach((item) => {
      const lastMessageAt = item.last_message_at || item.created_at;
      // Unread whenever the buyer has the last word and the farmer hasn't
      // opened this conversation since — so a brand-new reply flips this
      // back to Unread even if the thread was read long ago.
      const unread = Boolean(
        item.last_sender_id &&
          item.last_sender_id !== farmerId &&
          (!item.farmer_last_read_at || new Date(lastMessageAt) > new Date(item.farmer_last_read_at))
      );

      notifications.push({
        id: `C-${item.id}`,
        type: "Buyer Inquiry",
        title: unread ? "New buyer message" : "Buyer inquiry",
        message: `${item.buyer_name} inquired about your ${item.livestock_type} listing.`,
        time: lastMessageAt,
        status: unread ? "Unread" : "Read",
      });
    });

    const [transactions] = await db.query(
      `
      SELECT t.id, t.workflow_step, t.status, t.created_at, l.livestock_type, buyer.full_name AS buyer_name
      FROM transactions t
      JOIN livestock_listings l ON t.listing_id = l.id
      JOIN users buyer ON t.buyer_id = buyer.id
      WHERE t.farmer_id = ?
      ORDER BY t.created_at DESC
      LIMIT 10
      `,
      [farmerId]
    );

    transactions.forEach((item) => {
      notifications.push({
        id: `T-${item.id}`,
        type: "Transaction Update",
        title: `Transaction: ${item.workflow_step}`,
        message: `${item.livestock_type} deal with ${item.buyer_name} is now at "${item.workflow_step}".`,
        time: item.created_at,
        status: item.status === "Completed" ? "Read" : "Unread",
      });
    });

    // Every unanswered cancellation request — not limited to the latest
    // orders above, since each one has a deadline.
    const [cancelRequests] = await db.query(
      `
      SELECT t.id, t.cancel_requested_at, t.cancel_reason, l.livestock_type, buyer.full_name AS buyer_name
      FROM transactions t
      JOIN livestock_listings l ON t.listing_id = l.id
      JOIN users buyer ON t.buyer_id = buyer.id
      WHERE t.farmer_id = ? AND t.status = 'Pending'
        AND t.cancel_requested_at IS NOT NULL AND t.cancel_outcome IS NULL
      `,
      [farmerId]
    );

    cancelRequests.forEach((item) => {
      notifications.push({
        id: `CR-${item.id}`,
        type: "Cancellation Request",
        title: "Cancellation requested",
        message: `${item.buyer_name} asked to cancel the ${item.livestock_type} order: "${item.cancel_reason}". Approve or reject it within ${CANCEL_REQUEST_AUTO_APPROVE_HOURS} hours, or it will be approved automatically.`,
        time: item.cancel_requested_at,
        status: "Unread",
        transactionId: item.id,
      });
    });

    notifications.sort((a, b) => new Date(b.time) - new Date(a.time));

    return notifications;
}

exports.getFarmerNotifications = async (req, res) => {
  try {
    const farmerId = req.user.id || req.user.userId;
    const notifications = await buildFarmerNotifications(farmerId);

    const [readRows] = await db.query(
      "SELECT notification_key FROM farmer_notification_reads WHERE farmer_id = ?",
      [farmerId]
    );
    const readKeys = new Set(readRows.map((row) => row.notification_key));

    notifications.forEach((notif) => {
      // "Buyer Inquiry" derives its read state live from the conversation
      // itself (see buildFarmerNotifications) so a stale read-mark here
      // can't hide a genuinely new message.
      if (notif.type !== "Buyer Inquiry" && readKeys.has(notif.id)) notif.status = "Read";
    });

    const totalAlerts = notifications.length;
    const unreadAlerts = notifications.filter((n) => n.status === "Unread").length;

    res.json({
      notifications,
      stats: {
        totalAlerts,
        unreadAlerts,
        listingUpdates: notifications.filter((n) => n.type === "Listing Status").length,
        buyerInquiries: notifications.filter((n) => n.type === "Buyer Inquiry").length,
      },
    });
  } catch (error) {
    console.error("Farmer notifications error:", error);
    res.status(500).json({ message: "Server error loading notifications" });
  }
};

exports.markFarmerNotificationRead = async (req, res) => {
  try {
    const farmerId = req.user.id || req.user.userId;

    await db.query(
      "INSERT IGNORE INTO farmer_notification_reads (farmer_id, notification_key) VALUES (?, ?)",
      [farmerId, req.params.id]
    );

    res.json({ message: "Notification marked as read" });
  } catch (error) {
    console.error("Mark farmer notification read error:", error);
    res.status(500).json({ message: "Server error updating notification" });
  }
};

exports.markAllFarmerNotificationsRead = async (req, res) => {
  try {
    const farmerId = req.user.id || req.user.userId;
    const notifications = await buildFarmerNotifications(farmerId);

    if (notifications.length > 0) {
      const values = notifications.map((notif) => [farmerId, notif.id]);
      await db.query(
        "INSERT IGNORE INTO farmer_notification_reads (farmer_id, notification_key) VALUES ?",
        [values]
      );
    }

    res.json({ message: "All notifications marked as read" });
  } catch (error) {
    console.error("Mark all farmer notifications read error:", error);
    res.status(500).json({ message: "Server error updating notifications" });
  }
};

exports.changeFarmerPassword = async (req, res) => {
  try {
    const userId = req.user.id || req.user.userId;
    const { currentPassword, newPassword, confirmPassword } = req.body;

    if (!currentPassword || !newPassword || !confirmPassword) {
      return res.status(400).json({ message: "Please fill in all password fields" });
    }

    if (newPassword !== confirmPassword) {
      return res.status(400).json({ message: "New passwords do not match" });
    }

    if (!isStrongPassword(newPassword)) {
      return res.status(400).json({ message: PASSWORD_REQUIREMENTS_MESSAGE });
    }

    const [rows] = await db.query("SELECT password FROM users WHERE id = ?", [userId]);

    if (rows.length === 0) {
      return res.status(404).json({ message: "User not found" });
    }

    const isMatch = await bcrypt.compare(currentPassword, rows[0].password);

    if (!isMatch) {
      return res.status(401).json({ message: "Current password is incorrect" });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);

    await db.query("UPDATE users SET password = ? WHERE id = ?", [hashedPassword, userId]);

    res.json({ message: "Password updated successfully" });
  } catch (error) {
    console.error("Change password error:", error);
    res.status(500).json({ message: "Server error updating password" });
  }
};