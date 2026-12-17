// Map accuracy tests (server side): the Veruela map data the server checks
// pins against, the farm-pin check on the farmer profile, and the location
// privacy offset buyers see. Run with: npm run test:map
// The frontend has the matching tests in src/utils/mapAccuracy.test.js.

const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { installFakeDb, fakeRes } = require("./helpers");

const db = installFakeDb();
console.error = () => {};
console.log = () => {};

const {
  VERUELA_BARANGAY_POINTS,
  NEAR_BOUNDARY_KM,
  FARM_PIN_OUTSIDE_MESSAGE,
  haversineDistanceKm,
  isInsideVeruela,
  kmOutsideVeruela,
  farmPinStatus,
} = require("../utils/veruelaMap");
const { approximateFarmLocation, applyFarmLocationPrivacy } = require("../utils/locationPrivacy");
const { updateFarmerProfile } = require("../controllers/farmerController");

beforeEach(() => db.reset());

const point = (name) => VERUELA_BARANGAY_POINTS.find((b) => b.name === name);

// ---------- Map data ----------

test("The server checks pins against the same boundary and barangay points the map shows", () => {
  for (const file of ["veruelaBoundary.json", "veruelaBarangays.json"]) {
    const server = JSON.parse(fs.readFileSync(path.join(__dirname, "../data", file), "utf8"));
    const map = JSON.parse(fs.readFileSync(path.join(__dirname, "../../frontend/src/data", file), "utf8"));
    assert.deepEqual(server, map, `${file} differs between backend/data and frontend/src/data`);
  }
});

test("Veruela has its 20 barangays, each at its PhilAtlas point inside or just beyond the mapped boundary", () => {
  assert.equal(VERUELA_BARANGAY_POINTS.length, 20);
  for (const b of VERUELA_BARANGAY_POINTS) {
    assert.notEqual(farmPinStatus(b.lat, b.lng), "outside", `${b.name} is far outside the boundary`);
  }
  assert.equal(farmPinStatus(point("Poblacion").lat, point("Poblacion").lng), "inside");
});

test("The boundary tells places in Veruela from places outside it", () => {
  assert.equal(isInsideVeruela(8.0721, 125.9549), true); // Poblacion
  assert.equal(isInsideVeruela(14.5995, 120.9842), false); // Manila
  assert.equal(isInsideVeruela(8.9475, 125.5406), false); // Butuan City
  assert.equal(isInsideVeruela(7.0731, 125.6128), false); // Davao City
  assert.equal(kmOutsideVeruela(8.0721, 125.9549), 0);
  assert.ok(kmOutsideVeruela(8.9475, 125.5406) > 50);
});

test("Straight-line distances match known values (Haversine)", () => {
  // One degree of latitude is 111.19 km on a 6371 km sphere.
  assert.ok(Math.abs(haversineDistanceKm(8, 125, 9, 125) - 111.19) < 0.01);
  assert.equal(haversineDistanceKm(8.0721, 125.9549, 8.0721, 125.9549), 0);
  // Poblacion to Butuan City is about 104 km in a straight line.
  const km = haversineDistanceKm(8.0721, 125.9549, 8.9475, 125.5406);
  assert.ok(km > 100 && km < 110, `got ${km}`);
});

// ---------- Farm pin on the farmer profile ----------

const saveFarmPin = async (body) => {
  db.respond = () => [[{ affectedRows: 1 }]];
  const res = fakeRes();
  await updateFarmerProfile({ user: { id: 1, role: "farmer" }, body }, res);
  const update = db.queries.find((q) => /UPDATE users/i.test(q.sql));
  return { res, update };
};

test("The server refuses a farm pin far outside Veruela, even if the page is bypassed", async () => {
  const { res, update } = await saveFarmPin({ farm_lat: "14.5995", farm_lng: "120.9842" }); // Manila
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.message, FARM_PIN_OUTSIDE_MESSAGE);
  assert.equal(update, undefined, "nothing was saved");
});

test("The server refuses half a pin", async () => {
  const { res, update } = await saveFarmPin({ farm_lat: "8.0721" });
  assert.equal(res.statusCode, 400);
  assert.equal(update, undefined);
});

test("A pin inside Veruela is saved exactly as picked", async () => {
  const { res, update } = await saveFarmPin({ farm_lat: "8.0721", farm_lng: "125.9549" });
  assert.notEqual(res.statusCode, 400);
  assert.ok(update, "the pin was saved");
  assert.deepEqual(update.params[0], { farm_lat: 8.0721, farm_lng: 125.9549 });
});

test(`A pin just beyond the mapped boundary (within ${NEAR_BOUNDARY_KM} km, like Anitap's point) is saved for MAO to confirm`, async () => {
  const anitap = point("Anitap");
  assert.equal(farmPinStatus(anitap.lat, anitap.lng), "near");
  const { res, update } = await saveFarmPin({ farm_lat: String(anitap.lat), farm_lng: String(anitap.lng) });
  assert.notEqual(res.statusCode, 400);
  assert.ok(update, "the pin was saved");
});

// ---------- Location privacy ----------

test("Buyers see the farm 200–500 m from the real pin, so it's near but not the farmer's house", () => {
  const farm = point("Poblacion");
  for (let id = 1; id <= 500; id += 1) {
    const shown = approximateFarmLocation(farm.lat, farm.lng, id);
    const meters = haversineDistanceKm(farm.lat, farm.lng, shown.lat, shown.lng) * 1000;
    // Coordinates are rounded to 5 decimals (about 1 m), hence the 2 m margin.
    assert.ok(meters >= 198 && meters <= 502, `farmer ${id}: ${meters.toFixed(1)} m`);
  }
});

test("The offset is fixed per farmer, so asking again can't average it out", () => {
  const farm = point("Poblacion");
  const first = approximateFarmLocation(farm.lat, farm.lng, 42);
  for (let i = 0; i < 20; i += 1) assert.deepEqual(approximateFarmLocation(farm.lat, farm.lng, 42), first);
  assert.notDeepEqual(approximateFarmLocation(farm.lat, farm.lng, 43), first);
});

test("A buyer with an agreed deal gets the exact pin; others get the approximate one", () => {
  const row = { farmer_id: 7, farm_lat: 8.0721, farm_lng: 125.9549 };
  const exact = applyFarmLocationPrivacy(row, "farmer_id", new Set([7]));
  assert.equal(exact.farm_lat, 8.0721);
  assert.equal(exact.farm_lng, 125.9549);
  assert.equal(exact.farm_location_approximate, false);

  const approx = applyFarmLocationPrivacy(row, "farmer_id", new Set());
  assert.equal(approx.farm_location_approximate, true);
  assert.notEqual(approx.farm_lat, 8.0721);
});

// ---------- Pin Accuracy Check ----------

const {
  recordMapAccuracyCheck,
  deleteMapAccuracyCheck,
  summarize,
  MAX_GPS_ACCURACY_M,
} = require("../controllers/mapAccuracyController");

const recordCheck = async (body, farm = { id: 5, farm_lat: "8.0721000", farm_lng: "125.9549000" }) => {
  db.respond = (sql) => {
    if (sql.includes("FROM users WHERE id = ?")) return [[farm].filter(Boolean)];
    if (sql.includes("INSERT INTO map_accuracy_checks")) return [{ insertId: 77 }];
    return [[]];
  };
  const res = fakeRes();
  await recordMapAccuracyCheck({ user: { id: 3, role: "mao_staff" }, body }, res);
  const insert = db.queries.find((q) => q.sql.includes("INSERT INTO map_accuracy_checks"));
  return { res, insert };
};

test("A check measures the phone's GPS against the pin stored on the server, not one sent by the page", async () => {
  // 0.0003° north of the stored pin is 33.4 m.
  const { res, insert } = await recordCheck({
    target_type: "farm",
    farmer_id: 5,
    gps_lat: 8.0724,
    gps_lng: 125.9549,
    gps_accuracy: 6,
    map_lat: 0, // ignored: the page can't choose the pin it is compared with
    map_lng: 0,
  });
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.error_m, 33.4);
  const [type, farmerId, barangay, mapLat, mapLng, gpsLat, gpsLng, accuracy, errorM, , checkedBy] = insert.params;
  assert.deepEqual([type, farmerId, barangay, mapLat, mapLng], ["farm", 5, null, 8.0721, 125.9549]);
  assert.deepEqual([gpsLat, gpsLng, accuracy, errorM, checkedBy], [8.0724, 125.9549, 6, 33.4, 3]);
});

test(`A GPS reading less accurate than ${MAX_GPS_ACCURACY_M} m is refused, so it can't blur the result`, async () => {
  const { res, insert } = await recordCheck({ target_type: "farm", farmer_id: 5, gps_lat: 8.0724, gps_lng: 125.9549, gps_accuracy: 120 });
  assert.equal(res.statusCode, 400);
  assert.equal(insert, undefined);
});

test("A check needs a real GPS reading and a real target", async () => {
  assert.equal((await recordCheck({ target_type: "farm", farmer_id: 5, gps_accuracy: 5 })).res.statusCode, 400);
  assert.equal((await recordCheck({ target_type: "farm", farmer_id: 9, gps_lat: 8, gps_lng: 125.9, gps_accuracy: 5 }, null)).res.statusCode, 404);
  assert.equal((await recordCheck({ target_type: "barangay", barangay: "Cebu City", gps_lat: 8, gps_lng: 125.9, gps_accuracy: 5 })).res.statusCode, 400);
  assert.equal((await recordCheck({ target_type: "house", gps_lat: 8, gps_lng: 125.9, gps_accuracy: 5 })).res.statusCode, 400);
});

test("A barangay check compares against the PhilAtlas point of that barangay", async () => {
  const p = point("Poblacion");
  const { res, insert } = await recordCheck({ target_type: "barangay", barangay: "Poblacion", gps_lat: p.lat, gps_lng: p.lng, gps_accuracy: 4 });
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.error_m, 0);
  assert.deepEqual(insert.params.slice(0, 5), ["barangay", null, "Poblacion", p.lat, p.lng]);
});

test("The summary gives the median, the largest error and how many were within 20, 50 and 100 m", () => {
  const checks = [5, 12, 18, 40, 140].map((error_m, i) => ({ error_m: String(error_m), gps_accuracy_m: String(4 + i) }));
  assert.deepEqual(summarize(checks), {
    count: 5,
    medianErrorM: 18,
    maxErrorM: 140,
    within20Pct: 60,
    within50Pct: 80,
    within100Pct: 80,
    medianGpsAccuracyM: 6,
  });
  assert.deepEqual(summarize([]).count, 0);
});

test("Only the person who recorded a check, or the admin, can remove it", async () => {
  db.respond = (sql) => (sql.startsWith("SELECT") ? [[{ id: 4, checked_by: 3 }]] : [{ affectedRows: 1 }]);
  const other = fakeRes();
  await deleteMapAccuracyCheck({ user: { id: 8, role: "mao_staff" }, params: { id: "4" } }, other);
  assert.equal(other.statusCode, 403);
  const own = fakeRes();
  await deleteMapAccuracyCheck({ user: { id: 3, role: "mao_staff" }, params: { id: "4" } }, own);
  assert.equal(own.statusCode, 200);
  const admin = fakeRes();
  await deleteMapAccuracyCheck({ user: { id: 1, role: "admin" }, params: { id: "4" } }, admin);
  assert.equal(admin.statusCode, 200);
});
