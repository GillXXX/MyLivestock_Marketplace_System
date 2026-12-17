// Account verification: an ID and barangay certificate, plus an optional RSBSA number.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { installFakeDb, fakeRes } = require("./helpers");

const db = installFakeDb();
const { submitVerification } = require("../controllers/farmerController");

const submit = async (body, fields = ["government_id", "barangay_certificate"], account = { full_name: "Juan Cruz", barangay: "Poblacion" }, affectedRows = 1) => {
  db.reset();
  db.respond = (sql) => (sql.trim().startsWith("SELECT") ? [[account]] : [{ affectedRows, insertId: 1 }]);
  const files = Object.fromEntries(fields.map((f) => [f, [{ filename: `upload-${f}.png` }]]));
  const res = fakeRes();
  await submitVerification({ user: { id: 10 }, body: { certified: "1", ...body }, files }, res);
  return { res, update: db.queries.find((q) => q.sql.trim().startsWith("UPDATE users")) };
};

test("the RSBSA number is optional and saved when given", async () => {
  const blank = await submit({});
  assert.equal(blank.res.statusCode, 200);
  assert.equal(blank.update.params[1], null);

  const given = await submit({ rsbsa_number: " 16-03-01-001-000001 " });
  assert.equal(given.update.params[1], "16-03-01-001-000001");
  assert.equal(JSON.parse(given.update.params[0]).length, 2);
});

test("an invalid RSBSA number or a missing document is refused", async () => {
  for (const attempt of [await submit({ rsbsa_number: "<b>" }), await submit({}, ["government_id"])]) {
    assert.equal(attempt.res.statusCode, 400);
    assert.equal(attempt.update, undefined);
  }
});

test("only an unverified farmer with a barangay, nothing pending, and the confirmation can submit", async () => {
  const farmer = { full_name: "Juan Cruz", barangay: "Poblacion" };
  const attempts = [
    [await submit({ certified: "" }), 400],
    [await submit({}, undefined, { ...farmer, barangay: null }), 400],
    [await submit({}, undefined, { ...farmer, is_verified: 1 }), 409],
    [await submit({}, undefined, farmer, 0), 409],
  ];
  for (const [{ res }, status] of attempts) assert.equal(res.statusCode, status);
  // Checked again by the write itself, against two submissions at once.
  assert.match((await submit({})).update.sql, /is_verified = 0 AND .*<> 'Pending'/);
});

test("MAO can't verify without documents, or documents that changed meanwhile", async () => {
  const { verifyUser } = require("../controllers/adminUserController");
  const verify = async (document, affectedRows) => {
    db.reset();
    db.respond = (sql) =>
      sql.trim().startsWith("SELECT")
        ? [[{ id: 10, verification_status: "Pending", verification_document: document }]]
        : [{ affectedRows }];
    const res = fakeRes();
    await verifyUser({ user: { id: 1, role: "mao_staff" }, params: { id: "10" } }, res);
    return res.statusCode;
  };
  assert.equal(await verify(null, 1), 409);
  assert.equal(await verify("[]", 0), 409);
  assert.equal(await verify("[]", 1), 200);
});

test("a listing of an unverified farmer can't be approved", async () => {
  const { setListingReviewStatus } = require("../controllers/adminListingController");
  db.reset();
  db.respond = () => [[{ is_verified: 0 }]];
  assert.equal((await setListingReviewStatus(5, "Available", null, 1)).status, 409);
});

test("a verified farmer, or one being reviewed, can't change the name that was checked", async () => {
  const { updateFarmerProfile } = require("../controllers/farmerController");
  const rename = async (state) => {
    db.reset();
    db.respond = (sql) => (sql.trim().startsWith("SELECT") ? [[{ full_name: "Juan Cruz", ...state }]] : [{ affectedRows: 1 }]);
    const res = fakeRes();
    await updateFarmerProfile({ user: { id: 10 }, body: { full_name: "Pedro Santos" } }, res);
    return res.statusCode;
  };
  assert.equal(await rename({ is_verified: 1 }), 409);
  assert.equal(await rename({ verification_status: "Pending" }), 409);
  assert.equal(await rename({ is_verified: 0, verification_status: "Rejected" }), 200);
});

test("a farmer's location comes from the chosen barangay, never from typed text", async () => {
  const { updateFarmerProfile } = require("../controllers/farmerController");
  const save = async (body) => {
    db.reset();
    db.respond = (sql) => (sql.trim().startsWith("SELECT") ? [[{}]] : [{ affectedRows: 1 }]);
    const res = fakeRes();
    await updateFarmerProfile({ user: { id: 10 }, body }, res);
    return { status: res.statusCode, fields: db.queries.find((q) => q.sql.startsWith("UPDATE users"))?.params[0] };
  };
  const ok = await save({ barangay: "Binongan", purok: "Purok 1", location: "Manila" });
  assert.equal(ok.status, 200);
  assert.equal(ok.fields.location, "Binongan, Veruela, Agusan del Sur");
  assert.equal((await save({ barangay: "Manila", purok: "Purok 1" })).status, 400);
});
