const db = require("../config/db");
const { normalizePrc } = require("../utils/autoCheck");

// The licensed veterinarians MAO recognizes. The automatic check compares
// the one on each VHC with this list.

const getVeterinarians = async (req, res) => {
  try {
    const [veterinarians] = await db.query(
      "SELECT id, full_name, prc_license, is_active FROM veterinarians ORDER BY is_active DESC, full_name"
    );
    res.json({ veterinarians });
  } catch (error) {
    console.error("Get veterinarians error:", error);
    res.status(500).json({ message: "Server error loading the veterinarian list" });
  }
};

const addVeterinarian = async (req, res) => {
  try {
    const fullName = String(req.body?.fullName ?? "").trim();
    const license = String(req.body?.prcLicense ?? "").trim();
    const prc = normalizePrc(license);

    if (fullName.split(/\s+/).length < 2 || fullName.length > 100) {
      return res.status(400).json({ message: "Please enter the veterinarian's first and last name" });
    }
    if (!/^\d[\d-]*$/.test(license) || !prc || license.length > 20) {
      return res.status(400).json({ message: "PRC license number must contain numbers only" });
    }

    await db.query("INSERT INTO veterinarians (full_name, prc_license, added_by) VALUES (?, ?, ?)", [
      fullName,
      prc,
      req.user.id,
    ]);
    res.status(201).json({ message: "Veterinarian added" });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ message: "That PRC license number is already on the list" });
    }
    console.error("Add veterinarian error:", error);
    res.status(500).json({ message: "Server error adding the veterinarian" });
  }
};

const setVeterinarianActive = async (req, res) => {
  try {
    const [result] = await db.query("UPDATE veterinarians SET is_active = ? WHERE id = ?", [
      req.body?.isActive ? 1 : 0,
      req.params.id,
    ]);
    if (!result.affectedRows) return res.status(404).json({ message: "Veterinarian not found" });
    res.json({ message: "Veterinarian list updated" });
  } catch (error) {
    console.error("Update veterinarian error:", error);
    res.status(500).json({ message: "Server error updating the veterinarian list" });
  }
};

module.exports = { getVeterinarians, addVeterinarian, setVeterinarianActive };
