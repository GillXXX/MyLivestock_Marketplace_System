// Veruela on the map: the municipal boundary, the barangay points, and the
// rules for a farm's map pin. Mirrors frontend/src/utils/veruelaGeo.js and
// frontend/src/utils/geo.js; backend/data/*.json are copies of
// frontend/src/data/*.json (a test checks that they match).
//
// Sources
// - Boundary: OpenStreetMap administrative relation 11768990 (via
//   Nominatim). It covers about 312 km², while PSA / PhilAtlas give Veruela's
//   area as 385.45 km², so parts of the municipality fall outside it.
// - Barangay points: PhilAtlas (philatlas.com/mindanao/r13/agusan-del-sur/
//   veruela/<barangay>.html), "situated at approximately". Anitap's point is
//   4.5 km and Binongan's 0.6 km beyond the OSM boundary.
//
// Because of that gap, a farm pin up to NEAR_BOUNDARY_KM beyond the mapped
// boundary is accepted and marked for MAO to confirm; one farther away
// can't be in Veruela and is refused.
const boundary = require("../data/veruelaBoundary.json");
const barangays = require("../data/veruelaBarangays.json");

const EARTH_RADIUS_KM = 6371;
const NEAR_BOUNDARY_KM = 5;
const RING = boundary.geojson.coordinates[0];

const toRad = (deg) => (deg * Math.PI) / 180;

// Great-circle distance (Haversine), as in frontend/src/utils/geo.js.
const haversineDistanceKm = (lat1, lng1, lat2, lng2) => {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

// Ray casting against the boundary polygon.
const isInsideVeruela = (lat, lng) => {
  let inside = false;
  for (let i = 0, j = RING.length - 1; i < RING.length; j = i++) {
    const [xi, yi] = RING[i];
    const [xj, yj] = RING[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

// How far a point is beyond the boundary in km; 0 inside it. Flat
// projection around the point: accurate to meters at this scale.
const kmOutsideVeruela = (lat, lng) => {
  if (isInsideVeruela(lat, lng)) return 0;
  const kx = 111.32 * Math.cos(toRad(lat));
  const ky = 110.57;
  let best = Infinity;
  for (let i = 0; i < RING.length - 1; i++) {
    const ax = (RING[i][0] - lng) * kx;
    const ay = (RING[i][1] - lat) * ky;
    const dx = (RING[i + 1][0] - lng) * kx - ax;
    const dy = (RING[i + 1][1] - lat) * ky - ay;
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
};

// "inside" | "near" (beyond the mapped boundary by at most
// NEAR_BOUNDARY_KM: MAO confirms it) | "outside" (refused).
const farmPinStatus = (lat, lng) => {
  const km = kmOutsideVeruela(lat, lng);
  if (km === 0) return "inside";
  return km <= NEAR_BOUNDARY_KM ? "near" : "outside";
};

const FARM_PIN_OUTSIDE_MESSAGE = "That spot is outside Veruela. Please pin a location within the municipality.";

module.exports = {
  VERUELA_BARANGAY_POINTS: barangays,
  NEAR_BOUNDARY_KM,
  FARM_PIN_OUTSIDE_MESSAGE,
  haversineDistanceKm,
  isInsideVeruela,
  kmOutsideVeruela,
  farmPinStatus,
};
