const express = require("express");
const router = express.Router();

const protect = require("../middleware/authMiddleware");
const requireRole = require("../middleware/roleMiddleware");
const { dealLimiter } = require("../middleware/rateLimiter");
const { privateUpload } = require("../middleware/uploadMiddleware");

const {
  getBuyerTransactions,
  confirmTransaction,
  cancelTransaction,
  setTravelDestination,
  uploadTravelPermit,
} = require("../controllers/buyerTransactionController");

router.get("/", protect, requireRole("buyer"), getBuyerTransactions);

router.put("/:id/confirm", protect, requireRole("buyer"), dealLimiter, confirmTransaction);

router.put("/:id/cancel", protect, requireRole("buyer"), dealLimiter, cancelTransaction);

// Livestock travel permit (needed for animals leaving the region).
router.put("/:id/destination", protect, requireRole("buyer"), dealLimiter, setTravelDestination);

router.post(
  "/:id/travel-permit",
  protect,
  requireRole("buyer"),
  dealLimiter,
  privateUpload.single("travel_permit"),
  uploadTravelPermit
);

module.exports = router;