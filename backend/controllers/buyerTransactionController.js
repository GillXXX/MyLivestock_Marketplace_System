const db = require("../config/db");
const { createNotification } = require("../utils/notify");
const { getSystemSettings } = require("../utils/systemSettings");
const { getFileUrl } = require("../middleware/uploadMiddleware");
const { storedFileRef } = require("../utils/privateFiles");
const {
  REGION_NAME,
  isLivestockDeal,
  travelPermitBlock,
  validateDestination,
  withTravelPermitLink,
} = require("../utils/travelPermit");
const { postDealMessage } = require("../controllers/dealController");
const {
  CANCEL_REQUEST_AUTO_APPROVE_HOURS,
  FREE_CANCEL_HOURS,
  freeCancelCondition,
  closeOrderAndReturnStock,
  autoApproveExpiredCancellations,
} = require("../utils/orderStock");

const CANCEL_REASON_MAX_LENGTH = 255;

const getBuyerTransactions = async (req, res) => {
  try {
    const buyerId = req.user.id;

    await autoApproveExpiredCancellations();

    const [transactions] = await db.query(
      `SELECT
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
        ${freeCancelCondition("t.")} AS can_cancel_freely,
        t.created_at + INTERVAL ${FREE_CANCEL_HOURS} HOUR AS free_cancel_until,
        l.livestock_type,
        l.category,
        l.unit,
        l.breed,
        l.location,
        l.image_url,
        u.full_name AS seller_name,
        (
          SELECT c.id FROM conversations c
          WHERE c.listing_id = t.listing_id
            AND c.farmer_id = t.farmer_id
            AND c.buyer_id = t.buyer_id
          LIMIT 1
        ) AS conversation_id
      FROM transactions t
      JOIN livestock_listings l ON t.listing_id = l.id
      JOIN users u ON t.farmer_id = u.id
      WHERE t.buyer_id = ?
      ORDER BY t.created_at DESC`,
      [buyerId]
    );

    const [statsRows] = await db.query(
      `SELECT
        COUNT(*) AS totalTransactions,
        SUM(CASE WHEN status = 'Pending' THEN 1 ELSE 0 END) AS pendingDeals,
        SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END) AS completed,
        SUM(CASE WHEN status IN ('Declined', 'Cancelled') THEN 1 ELSE 0 END) AS declined,
        COALESCE(SUM(CASE WHEN status = 'Completed' THEN amount ELSE 0 END), 0) AS purchaseValue
      FROM transactions
      WHERE buyer_id = ?`,
      [buyerId]
    );

    const settings = await getSystemSettings();

    res.json({
      transactions: transactions.map(withTravelPermitLink),
      stats: {
        totalTransactions: statsRows[0].totalTransactions || 0,
        pendingDeals: statsRows[0].pendingDeals || 0,
        completed: statsRows[0].completed || 0,
        declined: statsRows[0].declined || 0,
        purchaseValue: statsRows[0].purchaseValue || 0,
      },
      // Tells the frontend whether a deal can be confirmed as soon as
      // negotiation/verification is underway (Flexible) or only once it has
      // formally reached the Confirmation stage (Strict, the default).
      workflowMode: settings.transaction_workflow === "Flexible Workflow" ? "Flexible" : "Strict",
      cancelAutoApproveHours: CANCEL_REQUEST_AUTO_APPROVE_HOURS,
    });
  } catch (error) {
    console.error("Buyer transactions error:", error);
    res.status(500).json({
      message: "Server error loading buyer transactions",
    });
  }
};

const confirmTransaction = async (req, res) => {
  try {
    const buyerId = req.user.id;
    const { id } = req.params;

    const [rows] = await db.query(
      `SELECT t.id, t.buyer_id, t.listing_id, t.workflow_step, t.status, t.cancel_requested_at, t.cancel_outcome,
              t.actual_weight_kg, l.unit, t.travel_scope, t.travel_permit_file,
              l.livestock_type, l.category, farmer.full_name AS farmer_name
       FROM transactions t
       JOIN livestock_listings l ON t.listing_id = l.id
       JOIN users farmer ON t.farmer_id = farmer.id
       WHERE t.id = ?`,
      [id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ message: "Transaction not found" });
    }

    const transaction = rows[0];

    if (transaction.buyer_id !== buyerId) {
      return res.status(403).json({ message: "Not authorized for this transaction" });
    }

    if (transaction.status !== "Pending") {
      return res.status(400).json({ message: `This transaction is already ${transaction.status.toLowerCase()}` });
    }

    if (transaction.cancel_requested_at && !transaction.cancel_outcome) {
      return res.status(400).json({
        message: "You asked to cancel this order. Wait for the seller to respond before completing it.",
      });
    }

    // Strict Workflow requires the deal to have formally reached the
    // Confirmation stage before it can be closed. Flexible Workflow trusts
    // the buyer/farmer to close whenever they've agreed, skipping the
    // formal stage-by-stage gate (as long as it isn't still just an Inquiry).
    const settings = await getSystemSettings();
    const isStrict = settings.transaction_workflow !== "Flexible Workflow";

    if (isStrict && transaction.workflow_step !== "Confirmation") {
      return res.status(400).json({ message: "Transaction isn't ready to be confirmed yet" });
    }

    if (!isStrict && transaction.workflow_step === "Inquiry") {
      return res.status(400).json({ message: "Negotiate with the seller before completing this deal" });
    }

    // Sold by live weight, the amount is only an estimate until the seller
    // records what the animals actually weighed at pickup.
    if (transaction.unit === "kg_live" && !transaction.actual_weight_kg) {
      return res.status(400).json({
        message: "Wait for the seller to record the actual weight so the final amount is known",
      });
    }

    // Live animals leaving the region need a travel permit on file.
    const permitBlock = travelPermitBlock(transaction);
    if (permitBlock) return res.status(400).json({ message: permitBlock });

    // The permit conditions are checked again here, in case the
    // destination was changed in another tab in the meantime.
    const [completeResult] = await db.query(
      `UPDATE transactions SET workflow_step = 'Completed', status = 'Completed'
       WHERE id = ? AND status = 'Pending' AND (cancel_requested_at IS NULL OR cancel_outcome IS NOT NULL)
         AND (? = 0 OR travel_scope = 'within_region'
              OR (travel_scope = 'outside_region' AND travel_permit_file IS NOT NULL))`,
      [id, isLivestockDeal(transaction) ? 1 : 0]
    );

    if (completeResult.affectedRows === 0) {
      return res.status(409).json({ message: "This transaction was already updated. Please refresh." });
    }

    // Stock for this order was already reserved off the listing's quantity
    // when it was placed, and other pending orders may legitimately be for
    // separate remaining head — so completing this one shouldn't touch the
    // listing or cancel siblings.

    await createNotification(
      "Transaction Alert",
      "Transaction completed",
      `${transaction.livestock_type} deal with ${transaction.farmer_name} was confirmed and completed by the buyer.`,
      id
    );

    res.json({ message: "Transaction completed successfully" });
  } catch (error) {
    console.error("Confirm transaction error:", error);
    res.status(500).json({ message: "Server error confirming transaction" });
  }
};

// For FREE_CANCEL_HOURS after starting a deal (or on an old order the
// seller never accepted) the buyer cancels outright. After that they can
// only ask, with a reason; the seller approves or rejects, and an
// unanswered request is approved automatically after
// CANCEL_REQUEST_AUTO_APPROVE_HOURS. One request per order — after a
// rejection the two sort it out in chat.
const cancelTransaction = async (req, res) => {
  try {
    const buyerId = req.user.id;
    const { id } = req.params;
    const reason = typeof req.body.reason === "string" ? req.body.reason.trim() : "";

    const [rows] = await db.query(
      `SELECT t.id, t.buyer_id, t.listing_id, t.quantity, t.status, t.workflow_step,
              t.cancel_requested_at, t.cancel_outcome, ${freeCancelCondition("t.")} AS can_cancel_freely,
              l.livestock_type, farmer.full_name AS farmer_name, buyer.full_name AS buyer_name
       FROM transactions t
       JOIN livestock_listings l ON t.listing_id = l.id
       JOIN users farmer ON t.farmer_id = farmer.id
       JOIN users buyer ON t.buyer_id = buyer.id
       WHERE t.id = ?`,
      [id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ message: "Transaction not found" });
    }

    const transaction = rows[0];

    if (transaction.buyer_id !== buyerId) {
      return res.status(403).json({ message: "Not authorized for this transaction" });
    }

    if (transaction.status !== "Pending") {
      return res.status(400).json({ message: `This transaction is already ${transaction.status.toLowerCase()}` });
    }

    if (transaction.can_cancel_freely) {
      // Return the reserved stock to the listing now that the order fell
      // through. The condition is checked again in the UPDATE — if the
      // window closed or the seller moved it on meanwhile, this has to
      // become a request instead.
      if (!(await closeOrderAndReturnStock(transaction, "Cancelled", { onlyIf: "freeCancel" }))) {
        return res.status(409).json({ message: "This transaction was already updated. Please refresh." });
      }

      await createNotification(
        "Transaction Alert",
        "Offer cancelled",
        `${transaction.livestock_type} offer to ${transaction.farmer_name} was cancelled by the buyer.`,
        id
      );

      return res.json({ message: "Offer cancelled successfully", cancelled: true });
    }

    if (transaction.cancel_requested_at && !transaction.cancel_outcome) {
      return res.status(409).json({ message: "You already asked to cancel this order. Waiting for the seller." });
    }

    if (transaction.cancel_outcome === "Rejected") {
      return res.status(409).json({
        message: "The seller declined your cancellation request. Message the seller to sort it out.",
      });
    }

    if (!reason) {
      return res.status(400).json({ message: "Please give a reason for cancelling" });
    }

    if (reason.length > CANCEL_REASON_MAX_LENGTH) {
      return res.status(400).json({ message: `Reason must be ${CANCEL_REASON_MAX_LENGTH} characters or fewer` });
    }

    const [requestResult] = await db.query(
      `UPDATE transactions SET cancel_requested_at = NOW(), cancel_reason = ?
       WHERE id = ? AND status = 'Pending' AND NOT ${freeCancelCondition()} AND cancel_requested_at IS NULL`,
      [reason, id]
    );

    if (requestResult.affectedRows === 0) {
      return res.status(409).json({ message: "This transaction was already updated. Please refresh." });
    }

    await createNotification(
      "Transaction Alert",
      "Cancellation requested",
      `${transaction.buyer_name} asked ${transaction.farmer_name} to cancel the ${transaction.livestock_type} order: "${reason}"`,
      id
    );

    res.json({
      message: `Cancellation requested. The seller has ${CANCEL_REQUEST_AUTO_APPROVE_HOURS} hours to respond, or it will be approved automatically.`,
      requested: true,
    });
  } catch (error) {
    console.error("Cancel transaction error:", error);
    res.status(500).json({ message: "Server error cancelling transaction" });
  }
};

// The deal row the travel permit endpoints work on, checked for the buyer.
const loadBuyerLivestockDeal = async (id, buyerId) => {
  const [[deal]] = await db.query(
    `SELECT t.id, t.buyer_id, t.farmer_id, t.listing_id, t.status, t.travel_scope, t.travel_destination,
            t.travel_permit_file, l.livestock_type, l.category
     FROM transactions t
     JOIN livestock_listings l ON t.listing_id = l.id
     WHERE t.id = ?`,
    [id]
  );
  if (!deal) return { status: 404, message: "Transaction not found" };
  if (deal.buyer_id !== buyerId) return { status: 403, message: "Not authorized for this transaction" };
  if (deal.status !== "Pending") {
    return { status: 400, message: `This transaction is already ${String(deal.status).toLowerCase()}` };
  }
  if (!isLivestockDeal(deal)) return { status: 400, message: "Only live animals need a travel permit" };
  return { deal };
};

const trxCode = (id) => `TRX-${String(id).padStart(3, "0")}`;

// The buyer says where the animals are going: within the region (no permit
// needed) or outside it, and where.
const setTravelDestination = async (req, res) => {
  try {
    const { deal, status, message } = await loadBuyerLivestockDeal(req.params.id, req.user.id);
    if (!deal) return res.status(status).json({ message });

    const answer = validateDestination(req.body);
    if (answer.error) return res.status(400).json({ message: answer.error });

    if (answer.scope === deal.travel_scope && answer.destination === deal.travel_destination) {
      return res.json({ message: "Destination saved" });
    }

    const [result] = await db.query(
      "UPDATE transactions SET travel_scope = ?, travel_destination = ? WHERE id = ? AND status = 'Pending'",
      [answer.scope, answer.destination, deal.id]
    );
    if (result.affectedRows === 0) {
      return res.status(409).json({ message: "This transaction was already updated. Please refresh." });
    }

    await postDealMessage(
      deal,
      req.user.id,
      answer.scope === "within_region"
        ? `🚚 Destination: within ${REGION_NAME} — no travel permit needed.`
        : `🚚 Destination: ${answer.destination} (outside ${REGION_NAME}) — a livestock travel permit is needed${
            deal.travel_permit_file ? " (already uploaded)" : "; the buyer will upload it"
          }.`
    );

    res.json({
      message: "Destination saved",
      needsPermit: answer.scope === "outside_region" && !deal.travel_permit_file,
    });
  } catch (error) {
    console.error("Set travel destination error:", error);
    res.status(500).json({ message: "Server error saving the destination" });
  }
};

// The buyer uploads the travel permit for animals going outside the region.
const uploadTravelPermit = async (req, res) => {
  try {
    const { deal, status, message } = await loadBuyerLivestockDeal(req.params.id, req.user.id);
    if (!deal) return res.status(status).json({ message });

    if (deal.travel_scope !== "outside_region") {
      return res.status(400).json({
        message: `A travel permit is only needed for animals going outside ${REGION_NAME}. Choose the destination first.`,
      });
    }
    if (!req.file) return res.status(400).json({ message: "Please choose the travel permit file (JPG, PNG, or PDF)" });

    const ref = storedFileRef(req.file, getFileUrl, req);
    const stored = ref.file || ref.url;

    const [result] = await db.query(
      `UPDATE transactions SET travel_permit_file = ?, travel_permit_uploaded_at = NOW()
       WHERE id = ? AND status = 'Pending' AND travel_scope = 'outside_region'`,
      [stored, deal.id]
    );
    if (result.affectedRows === 0) {
      return res.status(409).json({ message: "This transaction was already updated. Please refresh." });
    }

    // A replaced permit isn't kept.
    if (deal.travel_permit_file && deal.travel_permit_file !== stored) {
      const { deletePrivateFiles } = require("../utils/privateFiles");
      deletePrivateFiles(JSON.stringify([{ file: deal.travel_permit_file }]));
    }

    await postDealMessage(
      deal,
      req.user.id,
      `📄 Travel permit ${deal.travel_permit_file ? "replaced" : "uploaded"} for the trip to ${deal.travel_destination}. ` +
        "The seller and MAO can view it from the transaction."
    );

    await createNotification(
      "Transaction Alert",
      "Travel permit uploaded",
      `${trxCode(deal.id)} ${deal.livestock_type}: buyer uploaded the travel permit (going to ${deal.travel_destination}).`,
      deal.id
    );

    res.json({ message: "Travel permit uploaded" });
  } catch (error) {
    console.error("Upload travel permit error:", error);
    res.status(500).json({ message: "Server error uploading the travel permit" });
  }
};

module.exports = {
  setTravelDestination,
  uploadTravelPermit,
  getBuyerTransactions,
  confirmTransaction,
  cancelTransaction,
};