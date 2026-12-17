// The farmer's side of the Veterinary Health Certificate (VHC): what's
// accepted, what status the farmer sees, and who may replace it.

const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { installFakeDb, fakeRes } = require("./helpers");

const db = installFakeDb();
const { getVhcStatus, readVhc, validateVhc, validateNewVhc, validateVhcFile, withVhc } = require("../utils/vhc");
const { updateListing, updateListingVhc, createListing, publishListing } = require("../controllers/listingController");

const VHC = {
  vhcNumber: "VHC-2026-001",
  vhcVetName: "Dr. Ana Reyes",
  vhcPrcLicense: "0012345",
  vhcHeadCount: "2",
  vhcIssuedOn: "2026-01-05",
  vhcExpiresOn: "2099-01-05",
};
const FILE = { mimetype: "application/pdf", size: 1000, filename: "new.pdf" };
const REQ = { protocol: "http", get: () => "localhost" };
const BODY = {
  livestockType: "Goat",
  category: "livestock",
  unit: "head",
  breed: "Boer",
  age: "1 year",
  weight: "30",
  price: "5000",
  quantity: "1",
  healthStatus: "Healthy",
  location: "Poblacion",
};
const ROW = {
  livestock_type: "Goat",
  category: "livestock",
  unit: "head",
  price: 5000,
  quantity: 1,
  weight: "30",
  status: "Available",
  documents: JSON.stringify([
    { type: "vet_health", url: "/uploads/old.pdf" },
    { type: "supporting", url: "/uploads/x.pdf" },
  ]),
  ...readVhc(VHC),
};

const respondWith = (row, settings = {}, affectedRows = 1) => {
  db.respond = (sql) => {
    if (sql.includes("FROM livestock_listings")) return [row ? [row] : []];
    if (sql.includes("system_settings")) {
      return [[{ default_listing_status: "Auto Approved", document_verification: 1, ...settings }]];
    }
    if (sql.includes("FROM users")) return [[{ full_name: "Juan", is_verified: 1 }]];
    if (sql.trim().startsWith("SELECT")) return [[{ n: 0, count: 0 }]];
    return [{ affectedRows, insertId: 1 }];
  };
};

const run = async (handler, { body = VHC, file = FILE } = {}) => {
  const res = fakeRes();
  const files = file ? { doc_vet_health: [file] } : {};
  await handler({ ...REQ, user: { id: 10 }, params: { id: "500" }, body, files }, res);
  const write = db.queries.find((q) => /^(UPDATE|INSERT INTO) livestock_listings/.test(q.sql.trim()));
  return { res, write };
};

beforeEach(() => db.reset());

test("every VHC detail is required and the dates have to make sense", () => {
  assert.equal(validateNewVhc(readVhc(VHC)), null);
  for (const field of Object.keys(VHC)) {
    assert.match(validateVhc(readVhc({ ...VHC, [field]: "  " })), /is required/);
  }
  const check = (changes) => validateNewVhc(readVhc({ ...VHC, ...changes }));
  assert.match(check({ vhcExpiresOn: VHC.vhcIssuedOn }), /after the date issued/);
  assert.match(check({ vhcExpiresOn: "2025-12-31" }), /after the date issued/);
  assert.match(check({ vhcIssuedOn: "2026-02-31" }), /valid date/);
  assert.match(check({ vhcIssuedOn: "2098-01-01" }), /future/);
  assert.match(check({ vhcIssuedOn: "2020-01-01", vhcExpiresOn: "2020-02-01" }), /already expired/);
  assert.match(check({ vhcPrcLicense: "abc" }), /numbers only/);
  assert.match(check({ vhcNumber: "x".repeat(51) }), /50 characters/);
});

test("the VHC file must be a JPG, PNG or PDF of at most 5MB", () => {
  const MB = 1024 * 1024;
  for (const mimetype of ["image/jpeg", "image/png", "application/pdf"]) {
    assert.equal(validateVhcFile({ mimetype, size: 5 * MB }), null);
  }
  assert.match(validateVhcFile({ mimetype: "image/webp", size: 1 }), /JPG, PNG, or PDF/);
  assert.match(validateVhcFile({ mimetype: "image/png", size: 5 * MB + 1 }), /5MB/);
});

test("the status follows the listing's review and the expiry date", () => {
  const status = (changes) => getVhcStatus({ ...ROW, ...changes });
  assert.equal(status({}), "Approved");
  assert.equal(status({ status: "Pending" }), "Pending");
  assert.equal(status({ status: "Rejected" }), "Rejected");
  assert.equal(status({ vhc_expires_on: new Date(2020, 0, 1) }), "Expired");
  assert.equal(status({ documents: '["/uploads/barangay.pdf"]' }), "Missing");
  assert.equal(status({ livestock_type: "Eggs", category: "product" }), null);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());
  assert.equal(status({ vhc_expires_on: today }), "Approved");
});

test("dates reach the farmer unshifted, and nothing is asked when MAO requires no documents", () => {
  assert.equal(withVhc({ ...ROW, vhc_issued_on: new Date(2026, 0, 5) }).vhc_issued_on, "2026-01-05");
  assert.equal(withVhc({ ...ROW, documents: null }, false).vhc_status, null);
});

for (const previous of ["Available", "Rejected", "Flagged", "Pending"]) {
  test(`replacing the VHC of a ${previous} listing makes it Pending, even with auto-approval`, async () => {
    respondWith({ ...ROW, status: previous });
    const { res, write } = await run(updateListingVhc);
    assert.equal(res.statusCode, 200);
    assert.ok(write.params.includes("Pending"));
    const documents = JSON.parse(write.params.find((p) => String(p).startsWith("[")));
    assert.match(documents[0].url, /new\.pdf$/);
    assert.equal(documents[1].url, "/uploads/x.pdf");
    assert.match(write.sql, /farmer_id = \?/);
  });
}

test("a draft's VHC can be replaced without submitting the draft", async () => {
  respondWith({ ...ROW, status: "Draft" });
  const { write } = await run(updateListingVhc);
  assert.ok(write.params.includes("Draft"));
});

test("only the owner can replace the VHC", async () => {
  respondWith(null);
  const { res, write } = await run(updateListingVhc);
  assert.equal(res.statusCode, 404);
  assert.equal(write, undefined);
  assert.deepEqual(db.queries[0].params, ["500", 10]);
  assert.match(db.queries[0].sql, /farmer_id = \?/);
});

test("a replacement needs a file, valid details, and a listing that isn't sold or a farm product", async () => {
  const attempt = async (row, options) => {
    db.reset();
    respondWith({ ...ROW, ...row });
    const { res, write } = await run(updateListingVhc, options);
    assert.equal(write, undefined);
    return res;
  };
  assert.match((await attempt({}, { file: null })).body.message, /attach/);
  assert.match((await attempt({}, { body: { ...VHC, vhcVetName: "" } })).body.message, /veterinarian name/);
  assert.equal((await attempt({}, { file: { ...FILE, size: 6e6 } })).statusCode, 400);
  assert.equal((await attempt({ status: "Sold" })).statusCode, 409);
  assert.equal((await attempt({ livestock_type: "Eggs", category: "product" })).statusCode, 400);
});

test("a listing that changed meanwhile isn't overwritten", async () => {
  respondWith(ROW, {}, 0);
  assert.equal((await run(updateListingVhc)).res.statusCode, 409);
});

test("posting a live animal needs the VHC details and saves them", async () => {
  respondWith(ROW);
  assert.match((await run(createListing, { body: BODY })).res.body.message, /Certificate number is required/);

  db.reset();
  respondWith(ROW);
  const { res, write } = await run(createListing, { body: { ...BODY, ...VHC } });
  assert.equal(res.statusCode, 201);
  assert.ok(write.params.includes(VHC.vhcNumber));
  assert.equal(write.params.length, (write.sql.match(/\?/g) || []).length);
});

test("farm products need no VHC", async () => {
  respondWith(ROW);
  const body = { ...BODY, livestockType: "Eggs", category: "product", unit: "tray" };
  assert.equal((await run(createListing, { body, file: null })).res.statusCode, 201);
});

test("the edit form: a changed or re-uploaded VHC goes to review, an untouched one doesn't", async () => {
  const edit = async (changes, file = null, row = {}) => {
    db.reset();
    respondWith({ ...ROW, ...row });
    const { res, write } = await run(updateListing, { body: { ...BODY, ...VHC, ...changes }, file });
    assert.equal(res.statusCode, 200);
    assert.equal(write.params.length, (write.sql.match(/\?/g) || []).length);
    return write.params;
  };
  assert.ok((await edit({})).includes("Available"));
  assert.ok((await edit({ vhcNumber: "NEW" })).includes("Pending"));
  assert.ok((await edit({}, FILE)).includes("Pending"));
  assert.ok((await edit({}, FILE, { status: "Sold" })).includes("Pending"));
  // An expired VHC that isn't being changed doesn't block other edits.
  const expired = { vhcIssuedOn: "2020-01-01", vhcExpiresOn: "2020-02-01" };
  assert.ok((await edit(expired, null, readVhc({ ...VHC, ...expired }))).includes("Available"));
});

test("a draft with an expired or incomplete VHC can't be submitted", async () => {
  for (const changes of [{ vhc_expires_on: "2026-01-06" }, { vhc_number: null }]) {
    db.reset();
    respondWith({ ...ROW, status: "Draft", ...changes });
    assert.equal((await run(publishListing)).write, undefined);
  }
  db.reset();
  respondWith({ ...ROW, status: "Draft" });
  assert.equal((await run(publishListing)).res.statusCode, 200);
});

test("the certificate has to cover every animal offered, and raising the quantity goes to review", async () => {
  respondWith(ROW);
  const { res, write } = await run(createListing, { body: { ...BODY, ...VHC, quantity: "3" } });
  assert.match(res.body.message, /covers 2/);
  assert.equal(write, undefined);

  db.reset();
  respondWith(ROW);
  assert.ok((await run(updateListing, { body: { ...BODY, ...VHC, quantity: "2" }, file: null })).write.params.includes("Pending"));

  db.reset();
  respondWith({ ...ROW, quantity: 3 });
  assert.match((await run(updateListingVhc)).res.body.message, /covers 2/);
});

test("\"Auto Approved\" doesn't publish a live animal unchecked", async () => {
  respondWith(ROW);
  assert.ok((await run(createListing, { body: { ...BODY, ...VHC } })).write.params.includes("Pending"));
  db.reset();
  respondWith(ROW);
  const eggs = { ...BODY, livestockType: "Eggs", category: "product", unit: "tray" };
  assert.ok((await run(createListing, { body: eggs, file: null })).write.params.includes("Available"));
});

test("documents are stored privately and reach viewers only through signed links", async () => {
  respondWith(ROW);
  const { write } = await run(updateListingVhc, { file: { ...FILE, filename: "upload-1-a.pdf" } });
  const stored = write.params.find((p) => String(p).startsWith("["));
  assert.match(stored, /"\/private-files\/upload-1-a\.pdf"/);
  assert.match(withVhc({ ...ROW, documents: stored }).documents, /\/private-files\/upload-1-a\.pdf\?expires=\d+&sig=/);
});

test("an expired certificate is noticed", () => {
  const { isVhcExpired } = require("../utils/vhc");
  assert.equal(isVhcExpired({ vhc_expires_on: "2020-01-01" }), true);
  assert.equal(isVhcExpired({ vhc_expires_on: "2099-01-01" }), false);
  assert.equal(isVhcExpired({}), false);
});
