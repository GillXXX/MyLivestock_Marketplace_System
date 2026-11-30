// Buyers see "MAO verified" on an Available listing with a review time
// (reviewed_at). An edit that keeps a listing on the marketplace without
// MAO seeing it again must clear that review, or the badge would vouch for
// content MAO never checked — or for a listing MAO actually rejected.

const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { installFakeDb, fakeRes } = require("./helpers");

const db = installFakeDb();
const { updateListing } = require("../controllers/listingController");

const BODY = {
  livestockType: "Swine",
  category: "livestock",
  unit: "head",
  breed: "Landrace",
  age: "6 months",
  weight: "90",
  price: "9000",
  quantity: "2",
  healthStatus: "Healthy",
  location: "Poblacion",
  description: "",
  vhcNumber: "VHC-1",
  vhcVetName: "Dr. Reyes",
  vhcPrcLicense: "0012345",
  vhcHeadCount: "2",
  vhcIssuedOn: "2026-01-05",
  vhcExpiresOn: "2099-01-05",
};

const VET_CERTIFICATE = JSON.stringify([{ type: "vet_health", url: "/uploads/cert.pdf" }]);

const editListing = async ({ previousStatus, defaultListingStatus, documents = VET_CERTIFICATE }) => {
  db.respond = (sql) => {
    if (sql.includes("FROM livestock_listings WHERE id = ? AND farmer_id = ?")) {
      return [[{ status: previousStatus, documents, livestock_type: "Swine", unit: "head", quantity: 2, vhc_head_count: 2, price: 9000, weight: 90, image_url: "", vhc_number: BODY.vhcNumber, vhc_vet_name: BODY.vhcVetName, vhc_prc_license: BODY.vhcPrcLicense, vhc_issued_on: BODY.vhcIssuedOn, vhc_expires_on: BODY.vhcExpiresOn }]];
    }
    if (sql.includes("system_settings")) {
      return [[{ default_listing_status: defaultListingStatus, document_verification: 1 }]];
    }
    if (sql.includes("FROM users")) return [[{ full_name: "Juan Dela Cruz", is_verified: 1 }]];
    if (sql.startsWith("SELECT")) return [[{ n: 0, count: 0 }]];
    return [{ affectedRows: 1, insertId: 1 }];
  };

  const res = fakeRes();
  await updateListing({ user: { id: 10 }, params: { id: "500" }, body: { ...BODY }, files: {} }, res);
  const update = db.queries.find((q) => q.sql.trim().startsWith("UPDATE livestock_listings"));
  return { res, update };
};

beforeEach(() => db.reset());

test("with auto-approval, editing an approved listing clears MAO's review", async () => {
  const { res, update } = await editListing({ previousStatus: "Available", defaultListingStatus: "Auto Approved" });
  assert.equal(res.statusCode, 200);
  assert.ok(update.params.includes("Available"));
  assert.match(update.sql, /reviewed_by = NULL, reviewed_at = NULL/);
});

test("with auto-approval, a fixed rejected live animal still goes back to MAO", async () => {
  const { update } = await editListing({ previousStatus: "Rejected", defaultListingStatus: "Auto Approved" });
  assert.ok(update.params.includes("Pending"));
  assert.doesNotMatch(update.sql, /reviewed_at = NULL/);
});

test("with MAO approval on, an edited listing goes back for review and keeps its history", async () => {
  const { update } = await editListing({ previousStatus: "Available", defaultListingStatus: "Pending Approval" });
  assert.ok(update.params.includes("Pending"));
  assert.doesNotMatch(update.sql, /reviewed_at/);
});

test("editing a listing that is waiting for review leaves the review fields alone", async () => {
  const { update } = await editListing({ previousStatus: "Pending", defaultListingStatus: "Pending Approval" });
  assert.ok(update.params.includes("Pending"));
  assert.doesNotMatch(update.sql, /reviewed_at/);
});

test("an old listing with only the barangay certificate must add the veterinary certificate when edited", async () => {
  const { res, update } = await editListing({
    previousStatus: "Available",
    defaultListingStatus: "Pending Approval",
    documents: '["/uploads/old-barangay.pdf"]',
  });
  assert.equal(res.statusCode, 400);
  assert.match(res.body.message, /Veterinary Health Certificate \(VHC\)/);
  assert.equal(update, undefined);
});

test("a listing's location must be one of Veruela's barangays", async () => {
  const { cleanListingLocation } = require("../utils/veruelaPlaces");
  assert.equal(cleanListingLocation("Binongan"), "Binongan, Veruela, Agusan del Sur");
  assert.equal(cleanListingLocation("Binongan, Veruela, Agusan del Sur"), "Binongan, Veruela, Agusan del Sur");
  for (const bad of ["Manila", "Poblacion, Davao", "", null]) assert.equal(cleanListingLocation(bad), null);
  db.reset();
  db.respond = () => [[{ id: 5, status: "Draft", is_verified: 1 }]];
  const res = fakeRes();
  await updateListing({ user: { id: 10 }, params: { id: "5" }, body: { ...BODY, location: "Manila" } }, res);
  assert.equal(res.statusCode, 400);
});
