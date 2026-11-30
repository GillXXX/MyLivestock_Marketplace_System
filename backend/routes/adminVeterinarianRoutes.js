const express = require("express");
const router = express.Router();

const protect = require("../middleware/authMiddleware");
const requireRole = require("../middleware/roleMiddleware");
const {
  getVeterinarians,
  addVeterinarian,
  setVeterinarianActive,
} = require("../controllers/adminVeterinarianController");

router.use(protect, requireRole("admin", "mao_staff"));

router.get("/", getVeterinarians);
router.post("/", addVeterinarian);
router.put("/:id", setVeterinarianActive);

module.exports = router;
