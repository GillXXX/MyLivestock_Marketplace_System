// Account verification: an ID and barangay certificate, plus an optional RSBSA number.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { installFakeDb, fakeRes } = require("./helpers");

const db = installFakeDb();
const { submitVerification } = require("../controllers/farmerController");

const submit = async (body, fields = ["government_id", "barangay_certificate"]) => {
  db.reset();
  db.respond = (sql) => (sql.trim().startsWith("SELECT") ? [[{ full_name: "Juan" }]] : [{ affectedRows: 1, insertId: 1 }]);
  const files = Object.fromEntries(fields.map((f) => [f, [{ filename: `upload-${f}.png` }]]));
  const res = fakeRes();
  await submitVerification({ user: { id: 10 }, body, files }, res);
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
