import boundaryData from "../data/veruelaBoundary.json";
import barangaysData from "../data/veruelaBarangays.json";

// Sources (mirrored in backend/utils/veruelaMap.js and backend/data/):
// - Boundary: OpenStreetMap administrative relation 11768990 (via
//   Nominatim). It covers about 312 km², while PSA / PhilAtlas give
//   Veruela's area as 385.45 km², so parts of the municipality fall outside it.
// - Barangay points and the municipal center: PhilAtlas
//   (philatlas.com/mindanao/r13/agusan-del-sur/veruela/<barangay>.html).
//   Anitap's point is 4.5 km and Binongan's 0.6 km beyond the OSM boundary.

export const VERUELA_BARANGAYS = barangaysData;

export const VERUELA_BOUNDARY_GEOJSON = boundaryData.geojson;

export const VERUELA_CENTER = [8.0698, 125.9554];

// Leaflet-style bounds: [[south, west], [north, east]]
export const VERUELA_BOUNDS = [
  [boundaryData.boundingBox.south, boundaryData.boundingBox.west],
  [boundaryData.boundingBox.north, boundaryData.boundingBox.east],
];

/**
 * Ray-casting point-in-polygon test against the real Veruela municipal
 * boundary (OpenStreetMap administrative relation), so pins can be
 * validated as actually falling within municipality scope rather than
 * just within a bounding box.
 */
export function isInsideVeruela(lat, lng) {
  const ring = VERUELA_BOUNDARY_GEOJSON.coordinates[0];
  let inside = false;

  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];

    const intersects =
      (yi > lat) !== (yj > lat) &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;

    if (intersects) inside = !inside;
  }

  return inside;
}

// How far a point is beyond the boundary in km; 0 inside it.
export function kmOutsideVeruela(lat, lng) {
  if (isInsideVeruela(lat, lng)) return 0;
  const ring = VERUELA_BOUNDARY_GEOJSON.coordinates[0];
  const kx = 111.32 * Math.cos((lat * Math.PI) / 180);
  const ky = 110.57;
  let best = Infinity;
  for (let i = 0; i < ring.length - 1; i++) {
    const ax = (ring[i][0] - lng) * kx;
    const ay = (ring[i][1] - lat) * ky;
    const dx = (ring[i + 1][0] - lng) * kx - ax;
    const dy = (ring[i + 1][1] - lat) * ky - ay;
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

// Because the mapped boundary leaves out part of Veruela, a farm pin up to
// this far beyond it is accepted and marked for MAO to confirm.
export const NEAR_BOUNDARY_KM = 5;

// "inside" | "near" (MAO confirms it) | "outside" (refused). Mirrors
// farmPinStatus in backend/utils/veruelaMap.js.
export function farmPinStatus(lat, lng) {
  const km = kmOutsideVeruela(lat, lng);
  if (km === 0) return "inside";
  return km <= NEAR_BOUNDARY_KM ? "near" : "outside";
}

export function findBarangay(name) {
  return VERUELA_BARANGAYS.find((b) => b.name === name) || null;
}

// The location of a listing in that barangay. Mirrors barangayLocation in
// backend/utils/veruelaPlaces.js.
export const barangayLocation = (name) => `${name}, Veruela, Agusan del Sur`;

// The same for a location typed before it was a dropdown ("Purok 3,
// Anitap, Veruela"); blank when it doesn't name exactly one barangay.
export function toBarangayLocation(text) {
  const parts = String(text || "").split(",").map((part) => part.trim().toLowerCase());
  const found = VERUELA_BARANGAYS.filter((b) => parts.includes(b.name.toLowerCase()));
  return found.length === 1 ? barangayLocation(found[0].name) : "";
}

// Purok choices on the profile. A generic numbered list until the official
// per-barangay list is available — "Other" lets a farmer type theirs.
// Mirrors backend/utils/veruelaPlaces.js.
export const PUROK_OPTIONS = Array.from({ length: 15 }, (_, i) => `Purok ${i + 1}`);
