const db = require("../config/db");
const { isAutoVerified, parseAutoCheck } = require("../utils/autoCheck");
const { createNotification } = require("../utils/notify");
const { getSystemSettings } = require("../utils/systemSettings");
const { withSignedUrls, deletePrivateFiles } = require("../utils/privateFiles");

const getAdminUsers = async (req, res) => {
  try {
    const [users] = await db.query(`
      SELECT
        u.id,
        u.full_name,
        u.email,
        u.phone,
        u.location,
        u.farm_location,
        u.barangay,
        u.purok,
        u.profile_image,
        u.role,
        u.is_verified,
        u.is_active,
        u.verification_document,
        u.verification_status,
        u.verification_note,
        u.verification_submitted_at,
        u.rsbsa_number,
        u.created_at,
        COUNT(l.id) AS listings
      FROM users u
      LEFT JOIN livestock_listings l ON u.id = l.farmer_id
      WHERE u.role NOT IN ('admin', 'mao_staff')
      GROUP BY u.id
      ORDER BY u.created_at DESC
    `);

    // Verification documents are private files; give the admin short-lived
    // links to them.
    for (const user of users) {
      user.verification_document = withSignedUrls(user.verification_document);
    }

    const farmers = users.filter((u) => u.role === "farmer");
    const buyers = users.filter((u) => u.role === "buyer");
    const verifiedFarmers = farmers.filter((u) => u.is_verified).length;
    // Only farmers who actually sent documents are waiting on MAO — ones
    // who never submitted aren't in anyone's review queue.
    const verificationQueue = farmers.filter((u) => u.verification_status === "Pending");

    res.json({
      stats: {
        farmers: farmers.length,
        buyers: buyers.length,
        pendingVerification: verificationQueue.length,
        verifiedRate:
          farmers.length > 0
            ? `${Math.round((verifiedFarmers / farmers.length) * 100)}%`
            : "0%",
      },
      users,
      verificationQueue,
    });
  } catch (error) {
    console.error("Admin users error:", error);
    res.status(500).json({ message: "Server error loading users" });
  }
};

const deleteUser = async (req, res) => {
  try {
    const [[user]] = await db.query(
      "SELECT id, verification_document FROM users WHERE id = ? AND role NOT IN ('admin', 'mao_staff')",
      [req.params.id]
    );

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    try {
      await db.query("DELETE FROM users WHERE id = ?", [user.id]);
    } catch (error) {
      if (error.code === "ER_ROW_IS_REFERENCED_2" || error.code === "ER_ROW_IS_REFERENCED") {
        return res.status(409).json({
          message:
            "Can't delete this account — it has listings, transactions, or messages on record. Deactivate it instead.",
        });
      }
      throw error;
    }

    deletePrivateFiles(user.verification_document);
    await db.query("DELETE FROM document_fingerprints WHERE user_id = ?", [user.id]);

    res.json({ message: "User deleted successfully" });
  } catch (error) {
    console.error("Delete user error:", error);
    res.status(500).json({ message: "Server error deleting user" });
  }
};

// Farmers waiting for account verification, with short-lived links to
// their ID and barangay certificate. Open to MAO staff as well as the
// Super Admin — MAO is who checks that a farmer is who they say they are
// and lives in Veruela — unlike the full user list, which is admin-only.
const getFarmerVerificationQueue = async (req, res) => {
  try {
    const [farmers] = await db.query(`
      SELECT
        id,
        full_name,
        email,
        phone,
        barangay,
        purok,
        farm_location,
        profile_image,
        verification_document,
        verification_submitted_at,
        rsbsa_number,
        verification_status,
        verification_reviewed_by,
        auto_check,
        created_at
      FROM users
      WHERE role = 'farmer' AND (verification_status = 'Pending'
        OR (verification_status = 'Approved' AND verification_reviewed_by IS NULL AND auto_check IS NOT NULL))
      ORDER BY verification_submitted_at ASC
    `);

    const pending = farmers.filter((farmer) => farmer.verification_status === "Pending");
    const autoVerified = farmers.filter(isAutoVerified);

    for (const farmer of farmers) {
      farmer.verification_document = withSignedUrls(farmer.verification_document);
      farmer.auto_check = parseAutoCheck(farmer.auto_check);
    }

    res.json({ farmers: pending, autoVerified });
  } catch (error) {
    console.error("Farmer verification queue error:", error);
    res.status(500).json({ message: "Server error loading farmer verifications" });
  }
};

const REJECT_REASON_MAX_LENGTH = 500;

// MAO staff review farmers who submitted documents; the Super Admin can
// also verify a farmer directly, as before.
const findFarmerToReview = async (req) => {
  const [[user]] = await db.query(
    "SELECT id, full_name, verification_status, verification_reviewed_by, is_verified, auto_check, verification_document FROM users WHERE id = ? AND role = 'farmer'",
    [req.params.id]
  );

  if (!user) return { error: { status: 404, message: "Farmer not found" } };

  if (req.user.role !== "admin" && user.verification_status !== "Pending" && !isAutoVerified(user)) {
    return { error: { status: 409, message: "This farmer has no verification request waiting for review" } };
  }

  return { user };
};

const CHANGED_MESSAGE = "This verification just changed. Please reload the page and check it again.";

const verifyUser = async (req, res) => {
  try {
    const { user, error } = await findFarmerToReview(req);
    if (error) return res.status(error.status).json({ message: error.message });

    if (!user.verification_document) {
      return res.status(409).json({ message: "This farmer hasn't submitted an ID and barangay certificate yet" });
    }

    // Not if they changed since they were opened.
    const [updated] = await db.query(
      `UPDATE users
       SET is_verified = 1, verification_status = 'Approved', verification_note = NULL,
           verification_reviewed_by = ?, verification_reviewed_at = NOW()
       WHERE id = ? AND verification_status <=> ? AND verification_document <=> ?`,
      [req.user.id, user.id, user.verification_status, user.verification_document]
    );
    if (!updated.affectedRows) return res.status(409).json({ message: CHANGED_MESSAGE });

    res.json({ message: "Farmer verified successfully" });
  } catch (error) {
    console.error("Verify user error:", error);
    res.status(500).json({ message: "Server error verifying user" });
  }
};

const rejectVerification = async (req, res) => {
  try {
    const reason = String(req.body.reason || "").trim();

    // The farmer sees this reason and needs it to know what to resubmit.
    if (!reason) {
      return res.status(400).json({ message: "Please give a reason for rejecting this verification" });
    }
    if (reason.length > REJECT_REASON_MAX_LENGTH) {
      return res.status(400).json({ message: `The reason must be ${REJECT_REASON_MAX_LENGTH} characters or fewer` });
    }

    const { user, error } = await findFarmerToReview(req);
    if (error) return res.status(error.status).json({ message: error.message });

    const [updated] = await db.query(
      `UPDATE users
       SET is_verified = 0, verification_status = 'Rejected', verification_note = ?,
           verification_reviewed_by = ?, verification_reviewed_at = NOW()
       WHERE id = ? AND verification_status <=> ? AND verification_document <=> ?`,
      [reason, req.user.id, user.id, user.verification_status, user.verification_document]
    );
    if (!updated.affectedRows) return res.status(409).json({ message: CHANGED_MESSAGE });

    // A farmer who lost their verification can't keep selling.
    if (user.is_verified) {
      await db.query(
        "UPDATE livestock_listings SET status = 'Pending', auto_approved_at = NULL, reviewed_by = ?, reviewed_at = NULL WHERE farmer_id = ? AND status = 'Available'",
        [req.user.id, user.id]
      );
    }

    await createNotification(
      "Verification Request",
      "Farmer verification rejected",
      `${user.full_name}'s verification submission was rejected: ${reason}`,
      user.id
    );

    res.json({ message: "Verification rejected" });
  } catch (error) {
    console.error("Reject verification error:", error);
    res.status(500).json({ message: "Server error rejecting verification" });
  }
};

const setUserActive = async (req, res) => {
  try {
    const { isActive } = req.body;

    if (typeof isActive !== "boolean") {
      return res.status(400).json({ message: "isActive must be true or false" });
    }

    // System Settings > "Allow account deactivation". Reactivating stays
    // allowed so no one is left locked out after the switch is turned off.
    if (!isActive && (await getSystemSettings()).account_deactivation === 0) {
      return res.status(403).json({
        message: "Account deactivation is turned off in System Settings.",
      });
    }

    const [[user]] = await db.query(
      "SELECT id FROM users WHERE id = ? AND role NOT IN ('admin', 'mao_staff')",
      [req.params.id]
    );

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    await db.query("UPDATE users SET is_active = ? WHERE id = ?", [isActive, user.id]);

    res.json({
      message: isActive ? "Account reactivated successfully" : "Account deactivated successfully",
    });
  } catch (error) {
    console.error("Set user active error:", error);
    res.status(500).json({ message: "Server error updating account status" });
  }
};

module.exports = {
  getAdminUsers,
  getFarmerVerificationQueue,
  deleteUser,
  verifyUser,
  rejectVerification,
  setUserActive,
};