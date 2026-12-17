// Data accuracy and authenticity tests: each one tries to put false or
// wrong data into VOLT (through the real app: every route, middleware and
// check of server.js, with a stand-in for the database) and checks that it
// is refused, held for MAO, or recorded exactly. Run with: npm run test:data

const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { installFakeDb, tokenFor, fakeRes } = require("./helpers");

const db = installFakeDb();

// System Settings as VOLT ships them: the document checks only recommend
// to MAO, and new listings wait for MAO's review. "Require document
// verification" is off here, to show it can't make health documents optional
// for live animals.
const settings = {
  auto_document_decisions: 0,
  document_verification: 0,
  default_listing_status: "Pending Approval",
  admin_notifications: 1,
};
const settingsPath = require.resolve("../utils/systemSettings");
require.cache[settingsPath] = { id: settingsPath, filename: settingsPath, loaded: true, exports: { getSystemSettings: async () => settings } };

// Stands in for OCR: the text "read" from a document, by file name.
let reads = {};
const readerPath = require.resolve("../utils/readDocument");
require.cache[readerPath] = {
  id: readerPath,
  filename: readerPath,
  loaded: true,
  exports: { readDocument: async (p) => reads[path.basename(p || "")] || { status: "unavailable" } },
};

process.env.VOLT_NO_LISTEN = "1";
// Controllers that go on past the check being tested log their own error
// on the stand-in database; each test checks the outcome itself.
console.error = () => {};
const app = require("../server");
const { autoCheckListing, autoCheckAccount } = require("../utils/autoCheck");
const { validateNewVhc, validateHeadCount } = require("../utils/vhc");
const { submitVerification } = require("../controllers/farmerController");
const { createListing } = require("../controllers/listingController");
const { PUBLIC_UPLOAD_DIR } = require("../utils/storage");

let server;
let base;
before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "volt-data-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

// Accounts the fake database knows. A session is open for each.
const ACCOUNTS = {
  1: { role: "buyer", is_active: 1 },
  2: { role: "farmer", is_active: 1 },
  3: { role: "admin", is_active: 1 },
};
// What the database answers in a test, besides sign-in. Return undefined
// for the default: no rows for a SELECT, one row changed otherwise.
let answer = () => undefined;
beforeEach(() => {
  db.reset();
  reads = {};
  answer = () => undefined;
  db.respond = (sql, params) => {
    if (sql.includes("SELECT role, is_active FROM users")) return [[ACCOUNTS[params[0]]].filter(Boolean)];
    if (sql.includes("FROM user_sessions")) return [[{ user_id: params[1] }]];
    const given = answer(sql, params);
    if (given !== undefined) return given;
    return sql.trim().startsWith("SELECT") ? [[]] : [{ affectedRows: 1, insertId: 77 }];
  };
});

const cookieFor = (id) => `volt_session=${tokenFor({ id, role: ACCOUNTS[id].role })}`;
const call = async (method, url, { as, body } = {}) => {
  const res = await fetch(base + url, {
    method,
    headers: { ...(as ? { Cookie: cookieFor(as) } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};
const queriesLike = (text) => db.queries.filter((q) => q.sql.includes(text));

const GOAT = {
  livestockType: "Goat",
  breed: "Boer",
  age: "1 year",
  weight: "30",
  price: "8000",
  quantity: "2",
  unit: "head",
  healthStatus: "Healthy, vaccinated",
  location: "Poblacion",
};
const verifiedFarmer = (sql) => (sql.includes("SELECT is_verified FROM users") ? [[{ is_verified: 1 }]] : undefined);

// ---------- 1. Only real, verified farmers ----------

test("A farmer whose account MAO hasn't verified can't post anything for sale (403)", async () => {
  answer = (sql) => (sql.includes("SELECT is_verified FROM users") ? [[{ is_verified: 0 }]] : undefined);
  const res = await call("POST", "/api/listings", { as: 2, body: GOAT });
  assert.equal(res.status, 403);
  assert.equal(queriesLike("INSERT INTO livestock_listings").length, 0);
});

test("Verification needs both a government ID and a barangay certificate", async () => {
  const res = await call("POST", "/api/farmer/verification", { as: 2, body: { certified: "1" } });
  assert.equal(res.status, 400);
  assert.match(res.body.message, /government ID and a barangay certificate/);
});

test("An RSBSA number that can't be a real one is refused", async () => {
  for (const rsbsa of ["<b>", "12", "x".repeat(41)]) {
    const res = fakeRes();
    const files = { government_id: [{ filename: "upload-a.png" }], barangay_certificate: [{ filename: "upload-b.png" }] };
    await submitVerification({ user: { id: 2 }, body: { certified: "1", rsbsa_number: rsbsa }, files }, res);
    assert.equal(res.statusCode, 400, rsbsa);
  }
});

test("A farmer's address must be one of Veruela's 20 barangays", async () => {
  const res = await call("PUT", "/api/farmer/profile", { as: 2, body: { barangay: "Cebu City", purok: "Purok 1" } });
  assert.equal(res.status, 400);
  assert.equal(res.body.message, "Please choose your barangay");
});

test("A verified farmer can't change the name their ID was checked against (409)", async () => {
  answer = (sql) =>
    sql.includes("SELECT full_name, is_verified")
      ? [[{ full_name: "Juan Dela Cruz", is_verified: 1, verification_status: "Approved" }]]
      : undefined;
  const res = await call("PUT", "/api/farmer/profile", { as: 2, body: { full_name: "Pedro Santos" } });
  assert.equal(res.status, 409);
  assert.equal(queriesLike("UPDATE users").length, 0);
});

test("A phone number that isn't a real number is refused at sign-up", async () => {
  const res = await call("POST", "/api/auth/register/complete", {
    body: { email: "a@example.test", role: "farmer", fullName: "Juan Dela Cruz", phone: "call me", password: "Secret123", confirmPassword: "Secret123" },
  });
  assert.equal(res.status, 400);
  assert.match(res.body.message, /valid phone number/);
});

// ---------- 2. Listing details must be complete and possible ----------

test("A listing's location must be a barangay of Veruela, chosen from the list", async () => {
  answer = verifiedFarmer;
  const res = await call("POST", "/api/listings", { as: 2, body: { ...GOAT, location: "Manila" } });
  assert.equal(res.status, 400);
  assert.equal(queriesLike("INSERT INTO livestock_listings").length, 0);
});

test("A price of zero, below zero, not a number, or impossibly high is refused", async () => {
  answer = verifiedFarmer;
  for (const price of ["0", "-500", "abc", "100000000"]) {
    const res = await call("POST", "/api/listings", { as: 2, body: { ...GOAT, price } });
    assert.equal(res.status, 400, price);
    assert.equal(res.body.message, "Please enter a valid price");
  }
});

test("A quantity must be a whole number of at least 1", async () => {
  answer = verifiedFarmer;
  for (const quantity of ["0", "-2", "1.5"]) {
    const res = await call("POST", "/api/listings", { as: 2, body: { ...GOAT, quantity } });
    assert.equal(res.status, 400, quantity);
  }
});

test("A live animal's weight must be a real weight in kg (more than 0, at most 5,000)", async () => {
  answer = verifiedFarmer;
  for (const weight of ["0", "-1", "heavy", "9000"]) {
    const res = await call("POST", "/api/listings", { as: 2, body: { ...GOAT, weight } });
    assert.equal(res.status, 400, weight);
  }
});

test("A live animal needs its breed, age, weight and health status", async () => {
  answer = verifiedFarmer;
  for (const field of ["breed", "age", "healthStatus"]) {
    const res = await call("POST", "/api/listings", { as: 2, body: { ...GOAT, [field]: "" } });
    assert.equal(res.status, 400, field);
  }
});

// The VHC as the listing form sends it, with its file.
const VHC_FORM = {
  vhcNumber: "VHC-2026-001",
  vhcVetName: "Dr. Ana M. Reyes",
  vhcPrcLicense: "0012345",
  vhcHeadCount: "5",
  vhcIssuedOn: "2026-01-05",
  vhcExpiresOn: "2099-01-05",
};
const VHC_FILE = { fieldname: "doc_vet_health", mimetype: "application/pdf", size: 1000, filename: "upload-vhc.pdf" };

test("A new listing is saved exactly as entered and waits for MAO; it isn't shown to buyers yet", async () => {
  answer = (sql) =>
    verifiedFarmer(sql) || (sql.includes("SELECT full_name FROM users") ? [[{ full_name: "Juan Dela Cruz" }]] : undefined);
  const res = fakeRes();
  await createListing(
    { protocol: "http", get: () => "localhost", user: { id: 2 }, body: { ...GOAT, ...VHC_FORM }, files: { doc_vet_health: [VHC_FILE] } },
    res
  );
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.message, "Listing submitted for review");
  const [insert] = queriesLike("INSERT INTO livestock_listings");
  const [farmerId, type, , breed, age, weight, price, quantity, unit, health, location] = insert.params;
  assert.deepEqual(
    { farmerId, type, breed, age, weight, price, quantity, unit, health, location, status: insert.params[15] },
    {
      farmerId: 2,
      type: "Goat",
      breed: "Boer",
      age: "1 year",
      weight: "30",
      price: 8000,
      quantity: 2,
      unit: "head",
      health: "Healthy, vaccinated",
      location: "Poblacion, Veruela, Agusan del Sur",
      status: "Pending",
    }
  );
});

// ---------- 3. The Veterinary Health Certificate (VHC) ----------

test("A live animal can't be posted without its VHC, even with document verification turned off in Settings", async () => {
  answer = verifiedFarmer;
  const res = await call("POST", "/api/listings", { as: 2, body: { ...GOAT, ...VHC_FORM } });
  assert.equal(res.status, 400);
  assert.match(res.body.message, /Veterinary Health Certificate/);
  assert.equal(queriesLike("INSERT INTO livestock_listings").length, 0);
});

test("A large animal also needs its certificate of ownership (CTLC)", async () => {
  answer = verifiedFarmer;
  const res = fakeRes();
  await createListing(
    {
      protocol: "http",
      get: () => "localhost",
      user: { id: 2 },
      body: { ...GOAT, livestockType: "Cattle", weight: "300", ...VHC_FORM },
      files: { doc_vet_health: [VHC_FILE] },
    },
    res
  );
  assert.equal(res.statusCode, 400);
  assert.match(res.body.message, /ownership/);
  assert.equal(queriesLike("INSERT INTO livestock_listings").length, 0);
});

const VHC = {
  vhc_number: "VHC-2026-001",
  vhc_vet_name: "Dr. Ana M. Reyes",
  vhc_prc_license: "0012345",
  vhc_head_count: "5",
  vhc_issued_on: "2026-01-05",
  vhc_expires_on: "2099-01-05",
};

test("A VHC that has expired, is dated in the future, or expires before it was issued is refused", () => {
  assert.equal(validateNewVhc(VHC), null);
  assert.match(validateNewVhc({ ...VHC, vhc_expires_on: "2026-01-06", vhc_issued_on: "2026-01-05" }), /already expired/);
  assert.match(validateNewVhc({ ...VHC, vhc_issued_on: "2098-01-01" }), /can't be in the future/);
  assert.match(validateNewVhc({ ...VHC, vhc_issued_on: "2026-03-01", vhc_expires_on: "2026-02-01" }), /after the date issued/);
  assert.match(validateNewVhc({ ...VHC, vhc_issued_on: "2026-02-30" }), /valid date/);
});

test("A VHC must give the veterinarian's PRC license (numbers only) and every detail", () => {
  assert.match(validateNewVhc({ ...VHC, vhc_prc_license: "ABC123" }), /numbers only/);
  for (const field of Object.keys(VHC)) {
    assert.match(validateNewVhc({ ...VHC, [field]: null }), /is required/, field);
  }
});

test("A listing can't offer more animals than its VHC covers", () => {
  assert.equal(validateHeadCount(VHC, 5), null);
  assert.match(validateHeadCount(VHC, 6), /covers 5 animal\(s\), but the listing offers 6/);
});

// ---------- 4. Copied or false documents are caught ----------

const sha = (text) => crypto.createHash("sha256").update(text).digest("hex");
const LISTING = {
  id: 500,
  farmer_id: 10,
  livestock_type: "Goat",
  category: "livestock",
  status: "Pending",
  documents: JSON.stringify([{ type: "vet_health", url: "/uploads/a.pdf" }]),
  quantity: 2,
  ...VHC,
};
// Runs the automatic checks on a listing; returns what MAO is shown.
const checkListing = async ({ numbers = [], files = [], vets = [{ full_name: "Ana Reyes", is_active: 1 }], prints, listing = LISTING }) => {
  db.reset();
  db.respond = (sql) => {
    if (sql.includes("FROM transactions")) return [[{ count: 0 }]];
    if (sql.includes("FROM veterinarians")) return [vets];
    if (sql.includes("REGEXP_REPLACE")) return [numbers];
    if (sql.includes("f.sha256")) return [files];
    if (sql.includes("FROM document_fingerprints")) return [prints || [{ doc_type: "vet_health", sha256: sha("a") }]];
    if (sql.includes("FROM livestock_listings")) return [[listing]];
    return [{ affectedRows: 1 }];
  };
  await autoCheckListing("500", 10);
  const saved = db.queries.find((q) => q.sql.includes("SET auto_check = ?"));
  const summary = JSON.parse(saved.params[0]);
  const notice = db.queries.find((q) => q.sql.includes("INSERT INTO notifications"));
  return {
    checks: summary.checks,
    resultOf: (label) => summary.checks.find((c) => c.label === label)?.result,
    statusChanged: db.queries.some((q) => /SET status = '(Available|Rejected)'/.test(q.sql)),
    notice: notice?.params[1],
  };
};

test("A VHC number already used by another farmer is flagged to MAO and the listing isn't published", async () => {
  const run = await checkListing({ numbers: [{ id: 7, farmer_id: 20, status: "Available", vhc_prc_license: "12345" }] });
  assert.equal(run.resultOf("Certificate number"), "failed");
  assert.equal(run.statusChanged, false);
  assert.equal(run.notice, "System check: problem found");
});

test("A certificate file already submitted by another farmer is flagged to MAO", async () => {
  const run = await checkListing({ files: [{ user_id: 20, listing_id: 7, status: "Pending" }] });
  assert.ok(run.checks.some((c) => c.result === "failed" && /already submitted by another farmer/.test(c.message)));
  assert.equal(run.statusChanged, false);
});

test("The same file can't be both the health certificate and the ownership certificate", async () => {
  const prints = ["vet_health", "ownership"].map((doc_type) => ({ doc_type, sha256: sha("a") }));
  const run = await checkListing({ prints });
  assert.equal(run.resultOf("Different documents"), "failed");
});

test("A veterinarian who isn't on MAO's list, is inactive, or whose name doesn't match the license is checked by MAO", async () => {
  for (const vets of [[], [{ full_name: "Ana Reyes", is_active: 0 }], [{ full_name: "Ben Cruz", is_active: 1 }]]) {
    const run = await checkListing({ vets });
    assert.equal(run.resultOf("Veterinarian"), "review");
  }
  assert.equal((await checkListing({})).resultOf("Veterinarian"), "passed");
});

test("A VHC whose text names a different farmer, animal or number is held for MAO (read by OCR)", async () => {
  const name = "upload-data-test.png";
  fs.mkdirSync(PUBLIC_UPLOAD_DIR, { recursive: true });
  fs.writeFileSync(path.join(PUBLIC_UPLOAD_DIR, name), "x");
  try {
    const listing = {
      ...LISTING,
      documents: JSON.stringify([{ type: "vet_health", url: "http://x/uploads/" + name }]),
      farmer_name: "Juan P. Dela Cruz",
      farmer_verified: 1,
    };
    const text =
      "VETERINARY HEALTH CERTIFICATE No. VHC-2026-001\nOwner: Juan Dela Cruz  Species: Goat  Heads: 5\n" +
      "Issued: January 5, 2026  Valid until: 01/05/2099\nDr. Ana M. Reyes, DVM  PRC No. 0012345";
    reads = { [name]: { status: "read", text } };
    assert.equal((await checkListing({ listing })).resultOf("Veterinary health certificate content"), "passed");

    for (const wrong of [text.replace("Juan Dela Cruz", "Pedro Santos"), text.replace("Goat", "Pig"), text.replace("VHC-2026-001", "VHC-2026-999")]) {
      reads = { [name]: { status: "read", text: wrong } };
      const run = await checkListing({ listing });
      assert.equal(run.resultOf("Veterinary health certificate content"), "review");
      assert.equal(run.statusChanged, false);
    }
  } finally {
    fs.rmSync(path.join(PUBLIC_UPLOAD_DIR, name), { force: true });
  }
});

test("An ID or barangay certificate already submitted by another account is flagged to MAO", async () => {
  const file = (text) => {
    const name = path.join(dir, text);
    fs.writeFileSync(name, text);
    return { path: name };
  };
  db.reset();
  db.respond = (sql) => {
    if (sql.includes("f.sha256")) return [[{ user_id: 20, verification_status: "Approved" }]];
    if (sql.includes("FROM document_fingerprints") && sql.trim().startsWith("SELECT")) return [[]];
    if (sql.includes("FROM users")) return [[{ full_name: "Juan Dela Cruz", barangay: "Poblacion", verification_document: "[]" }]];
    return [{ affectedRows: 1 }];
  };
  await autoCheckAccount(10, { governmentId: file("id"), barangayCertificate: file("cert"), rsbsaNumber: "" });
  const summary = JSON.parse(db.queries.find((q) => q.sql.includes("SET auto_check = ?")).params[0]);
  assert.equal(summary.result, "failed");
  assert.ok(summary.checks.some((c) => /already submitted by another account/.test(c.message)));
  assert.equal(db.queries.some((q) => q.sql.includes("verification_status = 'Rejected'")), false);
});

// ---------- 5. MAO's decisions are recorded ----------

test("When MAO verifies a farmer, VOLT records which staff member did it and when", async () => {
  answer = (sql) =>
    sql.includes("FROM users WHERE id = ? AND role = 'farmer'")
      ? [[{ id: 5, full_name: "Juan Dela Cruz", verification_status: "Pending", verification_document: "[{}]", is_verified: 0 }]]
      : undefined;
  const res = await call("PUT", "/api/admin/users/5/verify", { as: 3 });
  assert.equal(res.status, 200);
  const [update] = queriesLike("verification_reviewed_by = ?");
  assert.match(update.sql, /verification_reviewed_at = NOW\(\)/);
  assert.equal(update.params[0], 3);
  assert.equal(update.params[1], 5);
});

// A listing as MAO reviews it: a goat with its VHC on file.
const TO_REVIEW = {
  is_verified: 1,
  livestock_type: "Goat",
  category: "livestock",
  quantity: 2,
  documents: JSON.stringify([{ type: "vet_health", url: "/private-files/upload-v.pdf" }]),
  vhc_number: "VHC-2026-001",
  vhc_vet_name: "Dr. Ana M. Reyes",
  vhc_prc_license: "0012345",
  vhc_head_count: "5",
  vhc_issued_on: "2026-01-05",
  vhc_expires_on: "2099-01-05",
};
const reviewing = (listing) => (sql) => (sql.includes("SELECT u.is_verified") ? [[{ ...TO_REVIEW, ...listing }]] : undefined);

test("When MAO approves a listing, VOLT records which staff member did it and when", async () => {
  answer = reviewing({});
  const res = await call("PUT", "/api/admin/listings/9/status", { as: 3, body: { status: "Available" } });
  assert.equal(res.status, 200);
  const [update] = queriesLike("reviewed_by = ?, reviewed_at = NOW()");
  assert.equal(update.params[0], "Available");
  assert.equal(update.params.at(-3), 3); // the MAO staff member signed in
  assert.equal(update.params.at(-2), "9");
});

test("MAO can't publish a listing of a farmer who isn't verified (409)", async () => {
  answer = reviewing({ is_verified: 0 });
  const res = await call("PUT", "/api/admin/listings/9/status", { as: 3, body: { status: "Available" } });
  assert.equal(res.status, 409);
  assert.equal(queriesLike("reviewed_by = ?").length, 0);
});

test("MAO can't publish a live animal whose health documents are missing, incomplete or expired (409)", async () => {
  const cases = [
    [{ documents: null }, /missing the Veterinary Health Certificate/],
    [{ documents: JSON.stringify(["/uploads/old-barangay-cert.png"]) }, /missing the Veterinary Health Certificate/],
    [{ livestock_type: "Carabao" }, /certificate of ownership/i],
    [{ vhc_prc_license: null }, /incomplete/],
    [{ vhc_issued_on: "2019-01-05", vhc_expires_on: "2020-01-05" }, /expired on 2020-01-05/],
    [{ quantity: 9 }, /covers 5 animal/],
  ];
  for (const [listing, reason] of cases) {
    db.queries = [];
    answer = reviewing(listing);
    const res = await call("PUT", "/api/admin/listings/9/status", { as: 3, body: { status: "Available" } });
    assert.equal(res.status, 409, JSON.stringify(listing));
    assert.match(res.body.message, reason);
    assert.equal(queriesLike("reviewed_by = ?").length, 0);
  }
  // A farm product needs no health document.
  db.queries = [];
  answer = reviewing({ livestock_type: "Eggs", category: "product", documents: null, vhc_number: null });
  assert.equal((await call("PUT", "/api/admin/listings/9/status", { as: 3, body: { status: "Available" } })).status, 200);
});

test("Rejecting a farmer's verification needs a reason the farmer can act on", async () => {
  const res = await call("PUT", "/api/admin/users/5/reject-verification", { as: 3, body: { reason: "" } });
  assert.equal(res.status, 400);
  assert.equal(queriesLike("UPDATE users").length, 0);
});

// ---------- 6. What buyers see and pay is what is stored ----------

const STORED = {
  id: 9,
  livestock_type: "Goat",
  category: "livestock",
  breed: "Boer",
  price: "8000.00",
  quantity: 5,
  unit: "head",
  weight: "30",
  location: "Poblacion, Veruela, Agusan del Sur",
  status: "Available",
  seller_id: 2,
  seller_name: "Juan Dela Cruz",
  seller_verified: 1,
  documents: JSON.stringify([{ type: "vet_health", url: "/private-files/upload-v.pdf" }]),
  ...VHC,
};

test("Buyers see only listings MAO approved, with the details exactly as stored", async () => {
  answer = (sql) => (sql.includes("FROM livestock_listings l") && sql.includes("JOIN users u") ? [[STORED]] : undefined);
  const res = await call("GET", "/api/marketplace", { as: 1 });
  assert.equal(res.status, 200);
  assert.match(queriesLike("FROM livestock_listings l")[0].sql, /WHERE l\.status = 'Available'/);
  const [shown] = res.body.listings;
  for (const key of ["livestock_type", "breed", "price", "quantity", "unit", "weight", "location", "seller_name", "seller_verified", ...Object.keys(VHC)]) {
    assert.equal(String(shown[key]), String(STORED[key]), key);
  }
});

const buy = (quantity, extra = {}, reserved = 1) => {
  answer = (sql) => {
    if (sql.includes("FROM livestock_listings WHERE id = ?")) return [[{ ...STORED, farmer_id: 2, vhc_expires_on: "2099-01-05", ...extra }]];
    if (sql.includes("SET quantity = quantity - ?")) return [{ affectedRows: reserved }];
    return undefined;
  };
  return call("POST", "/api/marketplace/9/transactions", { as: 1, body: { quantity, amount: 1, price: 1 } });
};

test("The amount of a deal comes from the stored price, not from what the buyer sends", async () => {
  const res = await buy(2);
  assert.equal(res.status, 201);
  const [insert] = queriesLike("INSERT INTO transactions");
  assert.equal(insert.params[3], 16000); // 2 x 8,000
  assert.equal(insert.params[5], 2);
});

test("A buyer can't order more animals than the listing has (stock is checked when reserved)", async () => {
  const res = await buy(6, {}, 0);
  assert.equal(res.status, 400);
  assert.match(res.body.message, /Only 5 available/);
  assert.equal(queriesLike("INSERT INTO transactions").length, 0);
});

test("A listing whose VHC has expired can't be bought until a new VHC is uploaded (409)", async () => {
  const res = await buy(1, { vhc_expires_on: "2020-01-01" });
  assert.equal(res.status, 409);
  assert.equal(queriesLike("INSERT INTO transactions").length, 0);
});

test("A live animal shown without complete health documents can't be bought (409)", async () => {
  for (const extra of [{ documents: null }, { vhc_number: null }, { livestock_type: "Cattle" }]) {
    db.queries = [];
    const res = await buy(1, extra);
    assert.equal(res.status, 409, JSON.stringify(extra));
    assert.match(res.body.message, /health documents are incomplete/);
    assert.equal(queriesLike("INSERT INTO transactions").length, 0);
  }
});

// ---------- 7. The Data Verification Report finds records that don't add up ----------

test("Only MAO and the admin can open the Data Verification Report", async () => {
  assert.equal((await call("GET", "/api/admin/reports/data-verification", { as: 1 })).status, 403);
  assert.equal((await call("GET", "/api/admin/reports/data-verification", { as: 2 })).status, 403);
  assert.equal((await call("GET", "/api/admin/reports/data-verification", { as: 3 })).status, 200);
});

test("The Data Verification Report finds every planted wrong record, and nothing in correct ones", async () => {
  const docs = JSON.stringify([{ type: "Government ID", file: "a.png" }, { type: "Barangay Certificate", file: "b.png" }]);
  const vhcDoc = JSON.stringify([{ type: "vet_health", url: "/private-files/upload-v.png" }]);
  const farmer = (id, change = {}) => ({
    id, full_name: `Farmer ${id}`, barangay: "Poblacion", rsbsa_number: null, is_verified: 1, is_active: 1,
    verification_status: "Approved", verification_document: docs, verification_reviewed_by: 3,
    verification_reviewed_at: new Date(), reviewer_name: "MAO Staff", reviewer_role: "mao_staff", ...change,
  });
  const listing = (id, change = {}) => ({
    id, farmer_id: 1, livestock_type: "Goat", category: "livestock", price: "8000.00", quantity: 2, unit: "head",
    location: "Poblacion, Veruela, Agusan del Sur", status: "Available", documents: vhcDoc, ...VHC,
    reviewed_by: 3, reviewed_at: new Date(), auto_approved_at: null, farmer_verified: 1, reviewer_name: "MAO Staff", ...change,
  });
  const farmers = [
    farmer(1, { farm_lat: 8.0721, farm_lng: 125.9549 }), // Poblacion
    farmer(2, { verification_document: null }),
    farmer(3, { verification_reviewed_by: null }),
    farmer(4, { barangay: "Cebu City" }),
    farmer(5, { rsbsa_number: "16-03-01-001" }),
    farmer(6, { rsbsa_number: "160301001" }),
    farmer(7, { farm_lat: 14.5995, farm_lng: 120.9842 }), // Manila
    farmer(8, { farm_lat: 7.9596, farm_lng: 125.7892 }), // Anitap: just beyond the mapped boundary
  ];
  const listings = [
    listing(10),
    listing(11, { farmer_verified: 0 }),
    listing(12, { reviewed_by: null }),
    listing(13, { documents: null }),
    listing(14, { vhc_expires_on: "2020-01-01" }),
    listing(15, { quantity: 9 }),
    listing(16, { location: "Manila" }),
    listing(17, { price: "0.00" }),
  ];
  const deals = [{ id: 20, amount: "16000.00", listing_found: 10 }, { id: 21, amount: "0.00", listing_found: 10 }, { id: 22, amount: "500.00", listing_found: null }];
  answer = (sql) => {
    if (sql.includes("WHERE u.role = 'farmer'")) return [farmers];
    if (sql.includes("FROM livestock_listings l") && sql.includes("l.status <> 'Removed'")) return [listings];
    if (sql.includes("FROM veterinarians")) return [[{ prc_license: "12345", is_active: 1 }]];
    if (sql.includes("FROM transactions t")) return [deals];
    return undefined;
  };
  const res = await call("GET", "/api/admin/reports/data-verification", { as: 3 });
  assert.equal(res.status, 200);
  const found = Object.fromEntries(res.body.integrity.map((c) => [c.key, c.ids]));
  assert.deepEqual(found, {
    "verified-without-documents": ["Farmer-2"],
    "verified-without-reviewer": ["Farmer-3"],
    "barangay-outside-veruela": ["Farmer-4"],
    "farm-pin-outside-veruela": ["Farmer-7"],
    "shared-rsbsa": ["Farmer-5", "Farmer-6"],
    "shown-unverified-farmer": ["DOC-11"],
    "shown-without-review": ["DOC-12"],
    "animal-without-vhc": ["DOC-13"],
    "animal-expired-vhc": ["DOC-14"],
    "more-than-vhc-covers": ["DOC-15"],
    "location-outside-veruela": ["DOC-16"],
    "impossible-price-quantity": ["DOC-17"],
    "deal-without-amount": ["TRX-21", "TRX-22"],
  });
  // Who verified: the MAO staff member, with every approval counted.
  assert.deepEqual(res.body.reviewers.map((r) => [r.name, r.farmersApproved]), [["MAO Staff", 7]]);
  assert.equal(res.body.farmers.verified, 8);
  assert.deepEqual(res.body.farmPins, { pinned: 3, inside: 1, nearBoundary: 1, nearBoundaryIds: ["Farmer-8"] });
  assert.equal(res.body.listings.vetOnMaoList, 8);
});
