// The automatic document checks: what's rejected, what's left to MAO, and
// what a farmer may see of the result.

const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { installFakeDb, fakeRes } = require("./helpers");

const db = installFakeDb();
// System Settings: Automatic (1) unless a test switches to Recommend only (0).
const settings = { auto_document_decisions: 1 };
const settingsPath = require.resolve("../utils/systemSettings");
require.cache[settingsPath] = {
  id: settingsPath,
  filename: settingsPath,
  loaded: true,
  exports: { getSystemSettings: async () => settings },
};

// Stands in for OCR: the text "read" from the next documents.
let reads = {};
const readerPath = require.resolve("../utils/readDocument");
require.cache[readerPath] = {
  id: readerPath,
  filename: readerPath,
  loaded: true,
  exports: { readDocument: async (p) => reads[path.basename(p || "")] || { status: "unavailable" } },
};
const { sameName, normalizePrc, publicAutoCheck, autoCheckListing, autoCheckAccount } = require("../utils/autoCheck");
const { updateListing } = require("../controllers/listingController");
const { addVeterinarian } = require("../controllers/adminVeterinarianController");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "autocheck-"));
test.after(() => fs.rmSync(dir, { recursive: true }));
const file = (text) => {
  const name = path.join(dir, text);
  fs.writeFileSync(name, text);
  return { path: name };
};
const sha = (text) => crypto.createHash("sha256").update(text).digest("hex");

const LISTING = {
  id: 500,
  farmer_id: 10,
  livestock_type: "Goat",
  category: "livestock",
  status: "Pending",
  documents: JSON.stringify([{ type: "vet_health", url: "/uploads/a.pdf" }]),
  vhc_number: "VHC-1",
  vhc_vet_name: "Dr. Ana M. Reyes",
  vhc_prc_license: "0012345",
  quantity: 2,
  vhc_head_count: 5,
  vhc_issued_on: "2026-01-05",
  vhc_expires_on: "2099-01-05",
};

const runListing = async ({ numbers = [], files = [], vets = [], prints, listing = LISTING, sold = 0 }) => {
  db.reset();
  db.respond = (sql) => {
    if (sql.includes("FROM transactions")) return [[{ count: sold }]];
    if (sql.includes("FROM veterinarians")) return [vets];
    if (sql.includes("REGEXP_REPLACE")) return [numbers];
    if (sql.includes("f.sha256")) return [files];
    if (sql.includes("FROM document_fingerprints")) return [prints || [{ doc_type: "vet_health", sha256: sha("a") }]];
    if (sql.includes("FROM livestock_listings")) return [[listing]];
    return [{ affectedRows: 1 }];
  };
  const { rejected: note = null, approved } = await autoCheckListing("500", 10);
  const saved = db.queries.find((q) => q.sql.includes("SET auto_check = ?"));
  return {
    note,
    approved,
    summary: saved && JSON.parse(saved.params[0]),
    rejected: db.queries.some((q) => q.sql.includes("status = 'Rejected'")),
  };
};
const resultOf = ({ summary }, label) => summary.checks.find((c) => c.label === label).result;

beforeEach(() => {
  reads = {};
  db.reset();
});

test("a listing with no problem passes its checks but still waits for MAO", async () => {
  const run = await runListing({ vets: [{ full_name: "Ana Reyes, DVM", is_active: 1 }] });
  assert.equal(run.note, null);
  assert.equal(run.rejected, false);
  assert.equal(resultOf(run, "Certificate number"), "passed");
  assert.equal(resultOf(run, "Veterinarian"), "passed");
  assert.equal(run.summary.result, "review");
});

test("another farmer's certificate number from the same veterinarian is rejected", async () => {
  const other = { id: 7, farmer_id: 20, status: "Available", vhc_prc_license: "12345" };
  const run = await runListing({ numbers: [other] });
  assert.equal(run.rejected, true);
  assert.match(run.note, /^Automatic check: .*already used/);
  assert.doesNotMatch(run.note, /DOC-7/);

  for (const change of [{ vhc_prc_license: "999" }, { status: "Rejected" }, { farmer_id: 10 }]) {
    const doubtful = await runListing({ numbers: [{ ...other, ...change }] });
    assert.equal(doubtful.rejected, false);
    assert.equal(resultOf(doubtful, "Certificate number"), "review");
  }
});

test("another farmer's file is rejected, the farmer's own reused file isn't", async () => {
  const other = { user_id: 20, listing_id: 7, status: "Pending" };
  assert.equal((await runListing({ files: [other] })).rejected, true);
  assert.equal((await runListing({ files: [{ ...other, user_id: 10 }] })).rejected, false);
  assert.equal((await runListing({ files: [{ ...other, status: "Removed" }] })).rejected, false);
});

test("the health and ownership certificates can't be the same file", async () => {
  const prints = ["vet_health", "ownership"].map((doc_type) => ({ doc_type, sha256: sha("a") }));
  assert.equal((await runListing({ prints })).rejected, true);
});

test("a veterinarian that's unknown, inactive or named differently goes to MAO", async () => {
  for (const vets of [[], [{ full_name: "Ana Reyes", is_active: 0 }], [{ full_name: "Ben Cruz", is_active: 1 }]]) {
    const run = await runListing({ vets });
    assert.equal(run.rejected, false);
    assert.equal(resultOf(run, "Veterinarian"), "review");
  }
});

test("a check that breaks leaves the listing for MAO", async () => {
  db.respond = () => {
    throw new Error("expected by this test");
  };
  assert.deepEqual(await autoCheckListing(500, 10), {});
});

const runAccount = async ({ id = "id", cert = "cert", matches = [], user = {}, before = [] }) => {
  db.reset();
  db.respond = (sql) => {
    if (sql.includes("f.sha256")) return [matches];
    if (sql.includes("FROM document_fingerprints") && sql.trim().startsWith("SELECT")) return [before];
    if (sql.includes("FROM users")) return [[user]];
    return [{ affectedRows: 1 }];
  };
  const outcome = await autoCheckAccount(10, { governmentId: file(id), barangayCertificate: file(cert), rsbsaNumber: "" });
  return outcome.approved ? "approved" : outcome.rejected || null;
};

test("an account's documents are rejected when copied or identical", async () => {
  assert.equal(await runAccount({}), null);
  assert.match(await runAccount({ matches: [{ user_id: 20, verification_status: "Approved" }] }), /another account/);
  assert.match(await runAccount({ id: "same", cert: "same" }), /same file/);
  assert.equal(await runAccount({ matches: [{ user_id: 20, verification_status: "Rejected" }] }), null);
});

test("submitting the same rejected files again, or being verified already, leaves it to MAO", async () => {
  const matches = [{ user_id: 20, verification_status: "Approved" }];
  const before = [
    { doc_type: "government_id", sha256: sha("id") },
    { doc_type: "barangay_certificate", sha256: sha("cert") },
  ];
  const auto_check = JSON.stringify({ result: "failed", checks: [] });
  assert.equal(await runAccount({ matches, before, user: { auto_check } }), null);
  assert.notEqual(await runAccount({ matches, before: before.slice(1), user: { auto_check } }), null);
  assert.equal(await runAccount({ matches, user: { is_verified: 1 } }), null);
});

test("a listing the system rejected is never published by just saving it", async () => {
  const row = {
    ...LISTING,
    unit: "head",
    price: 5000,
    weight: "30",
    status: "Rejected",
    auto_check: JSON.stringify({ result: "failed", checks: [] }),
  };
  db.respond = (sql) => {
    if (sql.includes("FROM livestock_listings")) return [[row]];
    if (sql.includes("system_settings")) return [[{ default_listing_status: "Auto Approved", document_verification: 1 }]];
    if (sql.includes("FROM users")) return [[{ full_name: "Juan", is_verified: 1 }]];
    if (sql.trim().startsWith("SELECT")) return [[{ n: 0 }]];
    return [{ affectedRows: 1 }];
  };
  const body = {
    livestockType: "Goat", category: "livestock", unit: "head", breed: "Boer", age: "1", weight: "30", price: "5000",
    quantity: "1", healthStatus: "Healthy", location: "Poblacion", vhcNumber: "VHC-1", vhcVetName: LISTING.vhc_vet_name,
    vhcPrcLicense: "0012345", vhcHeadCount: "5", vhcIssuedOn: "2026-01-05", vhcExpiresOn: "2099-01-05",
  };
  const res = fakeRes();
  await updateListing({ user: { id: 10 }, params: { id: "500" }, body, files: {}, protocol: "http", get: () => "x" }, res);
  assert.equal(res.statusCode, 200);
  const write = db.queries.find((q) => q.sql.trim().startsWith("UPDATE livestock_listings"));
  assert.ok(write.params.includes("Pending"));
  // Unchanged, so it's an appeal and isn't checked again.
  assert.equal(db.queries.some((q) => q.sql.includes("SET auto_check")), false);
});

test("farmers don't see references to other farmers' records", () => {
  const stored = JSON.stringify({ result: "failed", checks: [{ label: "x", result: "failed", message: "m", detail: "DOC-7" }] });
  assert.doesNotMatch(JSON.stringify(publicAutoCheck(stored)), /DOC-7/);
  assert.equal(publicAutoCheck(null), null);
});

test("names and license numbers are compared loosely, but not by one name alone", () => {
  assert.ok(sameName("Dr. Ana M. Reyes, DVM", "REYES, Ana"));
  assert.ok(sameName("Niño Peña", "Nino Pena"));
  assert.equal(sameName("Reyes", "Ana Reyes"), false);
  assert.equal(normalizePrc("00-12345"), "12345");
});

test("a veterinarian needs a full name and a numeric license", async () => {
  db.respond = () => [{ insertId: 1 }];
  const add = async (body) => {
    const res = fakeRes();
    await addVeterinarian({ user: { id: 1 }, body }, res);
    return res.statusCode;
  };
  assert.equal(await add({ fullName: "Ana", prcLicense: "123" }), 400);
  assert.equal(await add({ fullName: "Ana Reyes", prcLicense: "abc" }), 400);
  assert.equal(await add({ fullName: "Ana Reyes", prcLicense: "0123" }), 201);
  assert.equal(db.queries[0].params[1], "123");
});

const USER = { full_name: "Juan P. Dela Cruz", barangay: "Poblacion", verification_document: "[]" };
const ID_TEXT = { status: "read", text: "REPUBLIKA NG PILIPINAS\nPHILIPPINE IDENTIFICATION CARD\n1234-5678-9012-3456\nDELA CRUZ, JUAN" };
const isoDay = (days) => new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
const CERT_TEXT = {
  status: "read",
  text: "Barangay Poblacion, Veruela\nBARANGAY CERTIFICATION\nThis certifies that JUAN P. DELA CRUZ is a resident\nIssued " + isoDay(10),
};

test("an account whose ID and certificate match everything is approved", async () => {
  reads = { id: ID_TEXT, cert: CERT_TEXT };
  assert.equal(await runAccount({ user: USER }), "approved");
});

test("an account isn't approved when anything differs, or MAO or a copy was involved", async () => {
  const attempts = [
    [{ ...ID_TEXT, text: "PILIPINAS DELA CRUZ, PEDRO" }, CERT_TEXT, {}],
    [{ ...ID_TEXT, text: "DELA CRUZ, JUAN" }, CERT_TEXT, {}],
    // The father's or son's ID, a certificate sent as the ID, and a
    // certificate for someone else that only has the words of the name.
    [{ ...ID_TEXT, text: ID_TEXT.text + " SR." }, CERT_TEXT, {}],
    [ID_TEXT, CERT_TEXT, { full_name: "Juan Dela Cruz Jr." }],
    [{ ...ID_TEXT, text: CERT_TEXT.text + " 1234-5678-9012-3456" }, CERT_TEXT, {}],
    [ID_TEXT, { ...CERT_TEXT, text: CERT_TEXT.text.replace("JUAN P. DELA CRUZ", "JUAN SANTOS, child of PEDRO DELA CRUZ,") }, {}],
    [ID_TEXT, { ...CERT_TEXT, text: CERT_TEXT.text.replace("Poblacion", "Binongan") }, {}],
    [ID_TEXT, { status: "unavailable" }, {}],
    [ID_TEXT, { ...CERT_TEXT, text: CERT_TEXT.text.replace(isoDay(10), isoDay(250)) }, {}],
    [{ ...ID_TEXT, text: ID_TEXT.text + "\nExpiry date 2020-01-01" }, CERT_TEXT, {}],
    [{ ...ID_TEXT, text: ID_TEXT.text.replace(/\d/g, "") }, CERT_TEXT, {}],
    [ID_TEXT, CERT_TEXT, { verification_reviewed_by: 1 }],
    [ID_TEXT, CERT_TEXT, { auto_check: JSON.stringify({ result: "failed", suspicious: true, checks: [] }) }],
  ];
  for (const [id, cert, change] of attempts) {
    reads = { id, cert };
    assert.equal(await runAccount({ user: { ...USER, ...change } }), null);
  }
  reads = { id: ID_TEXT, cert: CERT_TEXT };
  settings.auto_document_decisions = 0;
  assert.equal(await runAccount({ user: USER }), null);
  settings.auto_document_decisions = 1;
});

test("a photo that can't be read is sent back for a clearer one", async () => {
  reads = { id: { status: "unreadable" }, cert: CERT_TEXT };
  assert.match(await runAccount({ user: USER }), /clear, well-lit photo/);
});

test("the same ID photographed again by another account is rejected", async () => {
  reads = { id: ID_TEXT, cert: CERT_TEXT };
  db.reset();
  db.respond = (sql) => {
    if (sql.includes("'id_number' AND f.user_id")) return [[{ user_id: 20, verification_status: "Approved" }]];
    if (sql.includes("FROM users")) return [[USER]];
    if (sql.trim().startsWith("SELECT")) return [[]];
    return [{ affectedRows: 1 }];
  };
  const outcome = await autoCheckAccount(10, { governmentId: file("id"), barangayCertificate: file("cert") });
  assert.match(outcome.rejected, /already submitted by another account/);
  // Only a hash of the number is stored.
  assert.doesNotMatch(JSON.stringify(db.queries), /1234567890123456|1234-5678/);
});

const VHC_TEXT =
  "VETERINARY HEALTH CERTIFICATE No. VHC-2026-001\nOwner: Juan Dela Cruz  Species: Goat  Heads: 5\n" +
  "Issued: January 5, 2026  Valid until: 01/05/2099\nDr. Ana M. Reyes, DVM  PRC No. 0012345";

const approveListing = async (change = {}, text = VHC_TEXT, vets = [{ full_name: "Ana Reyes", is_active: 1 }], sold = 0) => {
  const name = "upload-1-test.png";
  const { PUBLIC_UPLOAD_DIR } = require("../utils/storage");
  fs.mkdirSync(PUBLIC_UPLOAD_DIR, { recursive: true });
  fs.writeFileSync(path.join(PUBLIC_UPLOAD_DIR, name), "x");
  try {
    reads = { [name]: { status: "read", text } };
    const documents = JSON.stringify([{ type: "vet_health", url: "http://x/uploads/" + name }]);
    const listing = { ...LISTING, vhc_number: "VHC-2026-001", documents, farmer_name: "Juan P. Dela Cruz", farmer_verified: 1 };
    return await runListing({ listing: { ...listing, ...change }, vets, sold });
  } finally {
    fs.rmSync(path.join(PUBLIC_UPLOAD_DIR, name), { force: true });
  }
};

test("a listing whose VHC matches everything is approved", async () => {
  const run = await approveListing();
  assert.deepEqual(run.summary.checks.filter((c) => c.result !== "passed"), []);
  assert.equal(run.approved, true);
});

test("a listing isn't approved when a detail, the vet, or the farmer doesn't check out", async () => {
  const changes = [
    { farmer_name: "Pedro Santos" },
    { vhc_number: "VHC-2026-002" },
    { vhc_issued_on: "2026-01-06" },
    { livestock_type: "Pig" },
    { livestock_type: "Cattle" },
    { farmer_verified: 0 },
    { vhc_head_count: 50 },
    { quantity: 6 },
    { reviewed_by: 1 },
    { status: "Available" },
    { documents: JSON.stringify([{ type: "vet_health", url: "/uploads/elsewhere.pdf" }]) },
    { category: "product", livestock_type: "Eggs" },
  ];
  for (const change of changes) {
    const run = await approveListing(change);
    assert.equal(run.approved, undefined, JSON.stringify(change));
    assert.equal(run.rejected, false);
  }
  assert.equal((await approveListing({}, VHC_TEXT, [])).approved, undefined);
  assert.equal((await approveListing({}, VHC_TEXT, undefined, 1)).approved, undefined);
  assert.equal((await approveListing({}, VHC_TEXT.replace("0012345", "0012346"))).approved, undefined);
});

test("details are found however they're written, but never partly", () => {
  const { hasDate, hasNumber, hasName } = require("../utils/documentMatch");
  for (const text of ["Jan. 5, 2026", "5th day of January 2026", "2026-01-05", "1/5/2026"]) assert.ok(hasDate(text, "2026-01-05"), text);
  for (const text of ["January 15, 2026", "January 5, 2025", "11/05/2026"]) assert.equal(hasDate(text, "2026-01-05"), false, text);
  assert.ok(hasNumber("No. VHC 2026 - 001.", "vhc-2026-001"));
  assert.equal(hasNumber("VHC-2026-0011", "VHC-2026-001"), false);
  assert.equal(hasNumber("1", "1"), false);
  assert.equal(hasName("JUANITO DELA CRUZ", "Juan Dela Cruz"), false);
  assert.ok(hasName("PEÑA, NIÑO", "Nino Pena"));
});

test("editing a listing reads everything it decides with", async () => {
  db.respond = () => [[]];
  await updateListing({ user: { id: 10 }, params: { id: "500" }, body: {}, files: {} }, fakeRes());
  for (const column of ["quantity", "reviewed_by", "auto_check", "status", "documents"]) {
    assert.match(db.queries[0].sql, new RegExp(column));
  }
});

test("only valid Philippine government IDs are recognized", () => {
  const match = require("../utils/documentMatch");
  const PH = "REPUBLIC OF THE PHILIPPINES\n";
  for (const [good, number] of [
    ["PHILIPPINE IDENTIFICATION CARD 1234-5678-9012-3456", "1234567890123456"],
    [PH + "LAND TRANSPORTATION OFFICE DRIVER'S LICENSE A12-34-567890", "A1234567890"],
    [PH + "UNIFIED MULTI-PURPOSE ID 0111-2345678-9", "011123456789"],
    ["REPUBLIKA NG PILIPINAS PASAPORTE PASSPORT P1234567A", "P1234567A"],
    ["PHILIPPINE HEALTH INSURANCE CORPORATION 12-345678901-2", "123456789012"],
    [PH + "SOCIAL SECURITY SYSTEM 34-1234567-8", "3412345678"],
  ]) {
    assert.ok(match.isPhilippineId(good), good);
    assert.deepEqual(match.findIdNumbers(good), [number]);
  }
  for (const bad of [
    "UNITED STATES OF AMERICA PASSPORT P1234567A",
    "SOCIAL SECURITY ADMINISTRATION 34-1234567-8",
    "CALIFORNIA DRIVER LICENSE A12-34-567890",
    PH + "DRIVER'S LICENSE 1234-5678-9012-3456",
    "ABC COLLEGE STUDENT PHILHEALTH 12-345678901-2",
    "BARANGAY CERTIFICATION PHILSYS 1234-5678-9012-3456",
    "JUAN DELA CRUZ 1234-5678-9012-3456",
  ]) assert.ok(!match.isPhilippineId(bad), bad);

  const passport = "REPUBLIKA NG PILIPINAS PASSPORT P1234567A ";
  assert.ok(match.isCurrentId(passport + "01 JAN 2030", "2026-11-30"));
  assert.ok(!match.isCurrentId(passport + "01 JAN 2020", "2026-11-30"));
  assert.ok(!match.isCurrentId(passport, "2026-11-30"));
});

test("a school or company ID is turned down; another card, or a foreign passport, goes to MAO", async () => {
  reads = { id: { status: "read", text: "ABC COLLEGE STUDENT DELA CRUZ, JUAN" }, cert: CERT_TEXT };
  assert.match(await runAccount({ user: USER }), /school and company IDs/);
  for (const text of ["PHILIPPINE POSTAL CORPORATION POSTAL ID DELA CRUZ, JUAN", "JAPAN PASSPORT P1234567A DELA CRUZ, JUAN 01 JAN 2099"]) {
    reads = { id: { status: "read", text }, cert: CERT_TEXT };
    assert.equal(await runAccount({ user: USER }), null);
  }
});

// Recommend only (the default in System Settings): the system checks and
// tells MAO, but never approves or rejects by itself.
const recommendOnly = async (run) => {
  settings.auto_document_decisions = 0;
  try {
    return await run();
  } finally {
    settings.auto_document_decisions = 1;
  }
};
const notices = () =>
  db.queries.filter((q) => q.sql.includes("INSERT INTO notifications")).map((q) => `${q.params[1]} | ${q.params[2]}`);

test("Recommend only: an account that passes every check is recommended, not approved", async () => {
  reads = { id: ID_TEXT, cert: CERT_TEXT };
  const outcome = await recommendOnly(() => runAccount({ user: USER }));
  assert.equal(outcome, null);
  assert.ok(!db.queries.some((q) => q.sql.includes("is_verified = 1")));
  assert.match(notices().join("\n"), /System check: OK to approve \| .*Juan P\. Dela Cruz.*Recommended: verify/);
});

test("Recommend only: an account with a clear problem is flagged for MAO, not rejected", async () => {
  reads = { id: { ...ID_TEXT, text: ID_TEXT.text + "\nSTUDENT ID" }, cert: CERT_TEXT };
  const outcome = await recommendOnly(() => runAccount({ user: USER }));
  assert.equal(outcome, null);
  assert.ok(!db.queries.some((q) => q.sql.includes("verification_status = 'Rejected'")));
  assert.match(notices().join("\n"), /System check: problem found \| .*school and company IDs.*Recommended: reject/);
});

test("Recommend only: a listing with a copied certificate is flagged, not rejected", async () => {
  const run = await recommendOnly(() =>
    runListing({ files: [{ user_id: 20, listing_id: 9, status: "Available" }] })
  );
  assert.equal(run.rejected, false);
  assert.equal(run.note, null);
  assert.equal(run.summary.result, "failed");
  assert.match(notices().join("\n"), /System check: problem found/);
});

test("Recommend only: a listing that passes everything is recommended, not published", async () => {
  const run = await recommendOnly(() => approveListing());
  assert.equal(run.approved, undefined);
  assert.ok(!db.queries.some((q) => q.sql.includes("status = 'Available'")));
  assert.match(notices().join("\n"), /System check: OK to approve/);
});
