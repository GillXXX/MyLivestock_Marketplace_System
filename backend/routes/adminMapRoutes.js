const express = require("express");
const router = express.Router();

const protect = require("../middleware/authMiddleware");
const requireRole = require("../middleware/roleMiddleware");
const { getAdminMapData } = require("../controllers/adminMapController");
const {
  getMapAccuracy,
  recordMapAccuracyCheck,
  deleteMapAccuracyCheck,
} = require("../controllers/mapAccuracyController");

router.get("/", protect, requireRole("admin", "mao_staff"), getAdminMapData);

// Pin Accuracy Check: phone GPS at the farm vs the pin saved on the map.
router.get("/accuracy", protect, requireRole("admin", "mao_staff"), getMapAccuracy);
router.post("/accuracy", protect, requireRole("admin", "mao_staff"), recordMapAccuracyCheck);
router.delete("/accuracy/:id", protect, requireRole("admin", "mao_staff"), deleteMapAccuracyCheck);

module.exports = router;
