import { haversineDistanceKm, formatDistance, remainingAlongRoute } from "./geo";
import barangays from "../data/veruelaBarangays.json";

const at = (name) => barangays.find((b) => b.name === name);

// Distances between barangay centers in km by Vincenty's formula on the
// WGS-84 ellipsoid, the model GPS uses (computed separately). The app's
// Haversine formula treats the Earth as a sphere; within Veruela that is
// off by at most about 0.55%.
test.each([
  ["Bacay II", "Don Mateo", 1.0077],
  ["Poblacion", "Sampaguita", 5.6805],
  ["Santa Cruz", "Sinobong", 9.4275],
  ["Don Mateo", "Santa Cruz", 12.8819],
  ["Anitap", "Poblacion", 22.1014],
])("%s to %s is within 0.6%% of the WGS-84 distance", (from, to, referenceKm) => {
  const a = at(from);
  const b = at(to);
  const km = haversineDistanceKm(a.lat, a.lng, b.lat, b.lng);
  expect(Math.abs(km - referenceKm) / referenceKm).toBeLessThan(0.006);
});

test("one degree of latitude is about 111 km, and a point is 0 km from itself", () => {
  expect(haversineDistanceKm(8, 125.9, 9, 125.9)).toBeCloseTo(111.19, 1);
  expect(haversineDistanceKm(8.07, 125.95, 8.07, 125.95)).toBe(0);
});

test("distances to an approximate pin say so", () => {
  expect(formatDistance(2.345)).toBe("2.35 km away");
  expect(formatDistance(2.345, true)).toBe("About 2.35 km away");
  expect(formatDistance(0.4321)).toBe("430 m away");
});

test("the distance left along a road adds up the rest of the route", () => {
  const road = [[8.0, 125.9], [8.01, 125.9], [8.01, 125.91]];
  const left = remainingAlongRoute(road, { lat: 8.005, lng: 125.9 });
  const expected = haversineDistanceKm(8.005, 125.9, 8.01, 125.9) + haversineDistanceKm(8.01, 125.9, 8.01, 125.91);
  expect(left.km).toBeCloseTo(expected, 6);
  expect(left.offRouteKm).toBeCloseTo(0, 6);
});
