// Map accuracy tests (what the map shows): barangay points against their
// published source, the Veruela boundary, the distance formula against an
// independent reference, and the road-distance and distance-label helpers.
// The server-side tests are in backend/test/mapAccuracy.test.js.
import {
  VERUELA_BARANGAYS,
  isInsideVeruela,
  kmOutsideVeruela,
  farmPinStatus,
  NEAR_BOUNDARY_KM,
} from "./veruelaGeo";
import { haversineDistanceKm, formatDistance, remainingAlongRoute, APPROXIMATE_FARM_RADIUS_M } from "./geo";

// Each barangay's "situated at approximately" coordinates on PhilAtlas
// (philatlas.com/mindanao/r13/agusan-del-sur/veruela/<barangay>.html),
// checked on 2026-12-08.
const PHILATLAS = [
  ["Anitap", 7.9596, 125.7892],
  ["Bacay II", 8.086, 125.8808],
  ["Binongan", 8.0232, 125.9783],
  ["Caigangan", 8.0583, 125.8619],
  ["Candiis", 7.9376, 125.8796],
  ["Del Monte", 7.9876, 125.8821],
  ["Don Mateo", 8.0888, 125.8895],
  ["Katipunan", 7.9756, 125.8548],
  ["La Fortuna", 8.0257, 125.9137],
  ["Limot", 7.953, 125.8752],
  ["Magsaysay", 8.0542, 125.9312],
  ["Masayan", 8.0641, 125.9032],
  ["Poblacion", 8.0721, 125.9549],
  ["Sampaguita", 8.0209, 125.9508],
  ["San Gabriel", 8.0927, 125.9202],
  ["Santa Cruz", 7.984, 125.8385],
  ["Santa Emelia", 7.9436, 125.903],
  ["Sawagan", 8.0155, 125.8708],
  ["Sinobong", 7.9631, 125.9214],
  ["Sisimon", 7.9655, 125.8632],
];

// Vincenty's inverse formula on the WGS-84 ellipsoid (what GPS uses): an
// independent, more exact reference for the map's Haversine distances.
function vincentyKm(lat1, lng1, lat2, lng2) {
  const a = 6378137;
  const f = 1 / 298.257223563;
  const b = a * (1 - f);
  const rad = (d) => (d * Math.PI) / 180;
  const L = rad(lng2 - lng1);
  const U1 = Math.atan((1 - f) * Math.tan(rad(lat1)));
  const U2 = Math.atan((1 - f) * Math.tan(rad(lat2)));
  const [sinU1, cosU1, sinU2, cosU2] = [Math.sin(U1), Math.cos(U1), Math.sin(U2), Math.cos(U2)];
  let lambda = L;
  let sinSigma, cosSigma, sigma, cosSqAlpha, cos2SigmaM;
  for (let i = 0; i < 200; i++) {
    const sinLambda = Math.sin(lambda);
    const cosLambda = Math.cos(lambda);
    sinSigma = Math.hypot(cosU2 * sinLambda, cosU1 * sinU2 - sinU1 * cosU2 * cosLambda);
    if (sinSigma === 0) return 0;
    cosSigma = sinU1 * sinU2 + cosU1 * cosU2 * cosLambda;
    sigma = Math.atan2(sinSigma, cosSigma);
    const sinAlpha = (cosU1 * cosU2 * sinLambda) / sinSigma;
    cosSqAlpha = 1 - sinAlpha * sinAlpha;
    cos2SigmaM = cosSqAlpha ? cosSigma - (2 * sinU1 * sinU2) / cosSqAlpha : 0;
    const C = (f / 16) * cosSqAlpha * (4 + f * (4 - 3 * cosSqAlpha));
    const prev = lambda;
    lambda =
      L +
      (1 - C) * f * sinAlpha * (sigma + C * sinSigma * (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM ** 2)));
    if (Math.abs(lambda - prev) < 1e-12) break;
  }
  const uSq = (cosSqAlpha * (a * a - b * b)) / (b * b);
  const A = 1 + (uSq / 16384) * (4096 + uSq * (-768 + uSq * (320 - 175 * uSq)));
  const B = (uSq / 1024) * (256 + uSq * (-128 + uSq * (74 - 47 * uSq)));
  const deltaSigma =
    B *
    sinSigma *
    (cos2SigmaM +
      (B / 4) *
        (cosSigma * (-1 + 2 * cos2SigmaM ** 2) -
          (B / 6) * cos2SigmaM * (-3 + 4 * sinSigma ** 2) * (-3 + 4 * cos2SigmaM ** 2)));
  return (b * A * (sigma - deltaSigma)) / 1000;
}

describe("Barangay points", () => {
  test("all 20 Veruela barangays are on the map at their PhilAtlas coordinates", () => {
    expect(VERUELA_BARANGAYS.map((b) => [b.name, b.lat, b.lng])).toEqual(PHILATLAS);
  });

  test(`every barangay point is inside the boundary or within ${NEAR_BOUNDARY_KM} km of it`, () => {
    for (const b of VERUELA_BARANGAYS) {
      expect([b.name, farmPinStatus(b.lat, b.lng)]).not.toEqual([b.name, "outside"]);
    }
    const inside = VERUELA_BARANGAYS.filter((b) => isInsideVeruela(b.lat, b.lng));
    expect(inside.length).toBeGreaterThanOrEqual(18);
  });
});

describe("Veruela boundary", () => {
  test("places in Veruela are inside it; other towns and cities are outside", () => {
    expect(isInsideVeruela(8.0721, 125.9549)).toBe(true); // Poblacion
    expect(isInsideVeruela(14.5995, 120.9842)).toBe(false); // Manila
    expect(isInsideVeruela(8.9475, 125.5406)).toBe(false); // Butuan City
    expect(isInsideVeruela(7.0731, 125.6128)).toBe(false); // Davao City
  });

  test("a farm pin far away is refused, one just beyond the mapped line is kept for MAO", () => {
    expect(farmPinStatus(8.0721, 125.9549)).toBe("inside");
    expect(farmPinStatus(7.9596, 125.7892)).toBe("near"); // Anitap
    expect(farmPinStatus(8.9475, 125.5406)).toBe("outside");
    expect(kmOutsideVeruela(8.0721, 125.9549)).toBe(0);
  });
});

describe("Distance formula", () => {
  // Haversine treats the earth as a sphere, so it can differ from the
  // ellipsoid by up to about 0.55%. Between Veruela's barangays (at most
  // 22 km apart) that is under 100 m.
  test("Haversine is within 0.6% and 100 m of the WGS-84 (Vincenty) distance between every pair of barangays", () => {
    let worstShare = 0;
    let worstMeters = 0;
    for (const p of VERUELA_BARANGAYS) {
      for (const q of VERUELA_BARANGAYS) {
        if (p === q) continue;
        const reference = vincentyKm(p.lat, p.lng, q.lat, q.lng);
        const difference = Math.abs(haversineDistanceKm(p.lat, p.lng, q.lat, q.lng) - reference);
        worstShare = Math.max(worstShare, difference / reference);
        worstMeters = Math.max(worstMeters, difference * 1000);
      }
    }
    expect(worstShare).toBeLessThan(0.006);
    expect(worstMeters).toBeLessThan(100);
  });

  test("a known distance: one degree of latitude", () => {
    expect(haversineDistanceKm(8, 125, 9, 125)).toBeCloseTo(111.19, 2);
    expect(vincentyKm(8, 125, 9, 125)).toBeCloseTo(110.6, 1);
  });

  test("distance labels round sensibly and mark approximate pins", () => {
    expect(formatDistance(0.452)).toBe("450 m away");
    expect(formatDistance(2.349)).toBe("2.35 km away");
    expect(formatDistance(12.44)).toBe("12.4 km away");
    expect(formatDistance(3.2, true)).toBe("About 3.20 km away");
    expect(APPROXIMATE_FARM_RADIUS_M).toBe(500);
  });
});

describe("Remaining road distance", () => {
  // An L-shaped road: 1 km north, then 1 km east (computed with the same formula).
  const start = [8.0, 125.9];
  const corner = [8.0 + 1 / 111.19, 125.9];
  const end = [corner[0], 125.9 + 1 / (111.19 * Math.cos((corner[0] * Math.PI) / 180))];
  const road = [start, corner, end];

  test("at the start, the whole road is left", () => {
    const left = remainingAlongRoute(road, { lat: start[0], lng: start[1] });
    expect(left.km).toBeCloseTo(2, 2);
    expect(left.offRouteKm).toBeCloseTo(0, 3);
  });

  test("halfway up the first stretch, 1.5 km is left", () => {
    const left = remainingAlongRoute(road, { lat: (start[0] + corner[0]) / 2, lng: start[1] });
    expect(left.km).toBeCloseTo(1.5, 2);
  });

  test("100 m off the road, it still measures along the road and says how far off", () => {
    const left = remainingAlongRoute(road, { lat: (start[0] + corner[0]) / 2, lng: start[1] - 0.1 / 110.1 });
    expect(left.km).toBeCloseTo(1.5, 2);
    expect(left.offRouteKm).toBeCloseTo(0.1, 2);
  });
});
