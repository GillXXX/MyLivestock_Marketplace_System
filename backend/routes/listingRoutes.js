const express = require("express");
const router = express.Router();

const protect = require("../middleware/authMiddleware");
const requireRole = require("../middleware/roleMiddleware");
const { listingUpload: upload } = require("../middleware/uploadMiddleware");
const { listingLimiter } = require("../middleware/rateLimiter");
const {
  getMyListings,
  createListing,
  getListingById,
  updateListing,
  updateListingVhc,
  deleteListing,
  publishListing,
} = require("../controllers/listingController");

const listingUpload = upload.fields([
  { name: "image", maxCount: 1 },
  // One field per supporting document type (utils/livestockDocRequirements.js).
  { name: "doc_vet_health", maxCount: 1 },
  { name: "doc_ownership", maxCount: 1 },
  { name: "doc_supporting", maxCount: 1 },
]);

const vhcUpload = upload.fields([{ name: "doc_vet_health", maxCount: 1 }]);

router.get("/my-listings", protect, requireRole("farmer"), getMyListings);
router.post("/", protect, requireRole("farmer"), listingLimiter, listingUpload, createListing);
router.get("/:id", protect, requireRole("farmer"), getListingById);
router.put("/:id", protect, requireRole("farmer"), listingLimiter, listingUpload, updateListing);
router.put("/:id/vhc", protect, requireRole("farmer"), listingLimiter, vhcUpload, updateListingVhc);
router.put("/:id/publish", protect, requireRole("farmer"), listingLimiter, publishListing);
router.delete("/:id", protect, requireRole("farmer"), listingLimiter, deleteListing);

module.exports = router;