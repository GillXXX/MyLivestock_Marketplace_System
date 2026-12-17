// Pin Accuracy Check: MAO staff stand at a farm (or a barangay hall) and
// record the phone's GPS position; the server measures how far that is from
// the spot saved on the map. The checks, with their summary, are the field
// evidence of the map's accuracy (Admin > Map Monitoring > Pin Accuracy).
const db = require("../config/db");
const { VERUELA_BARANGAY_POINTS, haversineDistanceKm, farmPinStatus } = require("../utils/veruelaMap");

// A phone fix worse than this can't tell a good pin from a bad one.
const MAX_GPS_ACCURACY_M = 50;
const MAX_NOTE_LENGTH = 255;

const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

const round1 = (n) => (n == null ? null : Math.round(n * 10) / 10);

// Summary of one kind of check (farm pins or barangay points).
const summarize = (checks) => {
  const errors = checks.map((c) => Number(c.error_m));
  const within = (m) => (errors.length ? Math.round((errors.filter((e) => e <= m).length / errors.length) * 100) : null);
  return {
    count: checks.length,
    medianErrorM: round1(median(errors)),
    maxErrorM: errors.length ? round1(Math.max(...errors)) : null,
    within20Pct: within(20),
    within50Pct: within(50),
    within100Pct: within(100),
    medianGpsAccuracyM: round1(median(checks.map((c) => Number(c.gps_accuracy_m)))),
  };
};

const numberIn = (value, min, max) => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};

const getMapAccuracy = async (req, res) => {
  try {
    const [farms] = await db.query(`
      SELECT id, full_name, barangay, purok, farm_lat, farm_lng
      FROM users
      WHERE role = 'farmer' AND farm_lat IS NOT NULL AND farm_lng IS NOT NULL
      ORDER BY barangay, full_name`);

    const [checks] = await db.query(`
      SELECT c.id, c.target_type, c.farmer_id, c.barangay, c.map_lat, c.map_lng, c.gps_lat, c.gps_lng,
             c.gps_accuracy_m, c.error_m, c.note, c.checked_by, c.checked_at,
             f.full_name AS farmer_name, f.barangay AS farmer_barangay,
             s.full_name AS checked_by_name
      FROM map_accuracy_checks c
      LEFT JOIN users f ON f.id = c.farmer_id
      LEFT JOIN users s ON s.id = c.checked_by
      ORDER BY c.checked_at DESC, c.id DESC`);

    res.json({
      maxGpsAccuracyM: MAX_GPS_ACCURACY_M,
      targets: {
        farms: farms.map((f) => ({
          id: f.id,
          full_name: f.full_name,
          barangay: f.barangay,
          purok: f.purok,
          lat: Number(f.farm_lat),
          lng: Number(f.farm_lng),
          pinStatus: farmPinStatus(Number(f.farm_lat), Number(f.farm_lng)),
        })),
        barangays: VERUELA_BARANGAY_POINTS,
      },
      summary: {
        farms: summarize(checks.filter((c) => c.target_type === "farm")),
        barangays: summarize(checks.filter((c) => c.target_type === "barangay")),
      },
      checks,
    });
  } catch (error) {
    console.error("Map accuracy load error:", error);
    res.status(500).json({ message: "Server error loading the pin accuracy checks" });
  }
};

const recordMapAccuracyCheck = async (req, res) => {
  try {
    const checkedBy = req.user.id || req.user.userId;
    const { target_type: type } = req.body;
    const gpsLat = numberIn(req.body.gps_lat, -90, 90);
    const gpsLng = numberIn(req.body.gps_lng, -180, 180);
    const accuracy = numberIn(req.body.gps_accuracy, 0, 100000);
    const note = typeof req.body.note === "string" ? req.body.note.trim() : "";

    if (gpsLat === null || gpsLng === null || accuracy === null) {
      return res.status(400).json({ message: "Get a GPS reading from the phone before saving the check" });
    }
    if (accuracy > MAX_GPS_ACCURACY_M) {
      return res.status(400).json({
        message: `The GPS reading is only accurate to ${Math.round(accuracy)} m. Wait in the open for a reading of ${MAX_GPS_ACCURACY_M} m or better.`,
      });
    }
    if (note.length > MAX_NOTE_LENGTH) {
      return res.status(400).json({ message: `Keep the note under ${MAX_NOTE_LENGTH} characters` });
    }

    // The spot on the map always comes from the server's own records.
    let target;
    if (type === "farm") {
      const [[farm]] = await db.query(
        "SELECT id, farm_lat, farm_lng FROM users WHERE id = ? AND role = 'farmer' AND farm_lat IS NOT NULL AND farm_lng IS NOT NULL",
        [req.body.farmer_id]
      );
      if (!farm) return res.status(404).json({ message: "That farm has no pin on the map" });
      target = { farmer_id: farm.id, barangay: null, lat: Number(farm.farm_lat), lng: Number(farm.farm_lng) };
    } else if (type === "barangay") {
      const point = VERUELA_BARANGAY_POINTS.find((b) => b.name === req.body.barangay);
      if (!point) return res.status(400).json({ message: "Choose one of Veruela's barangays" });
      target = { farmer_id: null, barangay: point.name, lat: point.lat, lng: point.lng };
    } else {
      return res.status(400).json({ message: "Choose a farm or a barangay to check" });
    }

    const errorM = round1(haversineDistanceKm(target.lat, target.lng, gpsLat, gpsLng) * 1000);

    const [result] = await db.query(
      `INSERT INTO map_accuracy_checks
         (target_type, farmer_id, barangay, map_lat, map_lng, gps_lat, gps_lng, gps_accuracy_m, error_m, note, checked_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [type, target.farmer_id, target.barangay, target.lat, target.lng, gpsLat, gpsLng, round1(accuracy), errorM, note || null, checkedBy]
    );

    res.status(201).json({ id: result.insertId, error_m: errorM, gps_accuracy_m: round1(accuracy) });
  } catch (error) {
    console.error("Map accuracy save error:", error);
    res.status(500).json({ message: "Server error saving the pin accuracy check" });
  }
};

// A check recorded by mistake (wrong farm chosen) can be removed by the
// person who recorded it, or by the admin.
const deleteMapAccuracyCheck = async (req, res) => {
  try {
    const userId = req.user.id || req.user.userId;
    const [[check]] = await db.query("SELECT id, checked_by FROM map_accuracy_checks WHERE id = ?", [req.params.id]);
    if (!check) return res.status(404).json({ message: "Check not found" });
    if (req.user.role !== "admin" && check.checked_by !== userId) {
      return res.status(403).json({ message: "Only the person who recorded this check, or the admin, can remove it" });
    }
    await db.query("DELETE FROM map_accuracy_checks WHERE id = ?", [check.id]);
    res.json({ message: "Check removed" });
  } catch (error) {
    console.error("Map accuracy delete error:", error);
    res.status(500).json({ message: "Server error removing the check" });
  }
};

module.exports = { getMapAccuracy, recordMapAccuracyCheck, deleteMapAccuracyCheck, summarize, MAX_GPS_ACCURACY_M };
