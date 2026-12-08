const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { installFakeDb, fakeRes } = require("./helpers");

const db = installFakeDb();
const { travelPermitBlock, validateDestination, withTravelPermitLink } = require("../utils/travelPermit");
const {
  confirmTransaction,
  setTravelDestination,
  uploadTravelPermit,
} = require("../controllers/buyerTransactionController");

beforeEach(() => db.reset());

test("farm products never need a travel permit", () => {
  assert.equal(travelPermitBlock({ livestock_type: "Eggs", category: "product" }), null);
});

test("a livestock deal needs a destination, and a permit only when leaving Caraga", () => {
  const cattle = { livestock_type: "Cattle", category: "livestock" };
  assert.match(travelPermitBlock(cattle), /Choose where the animals are going/);
  assert.equal(travelPermitBlock({ ...cattle, travel_scope: "within_region" }), null);
  assert.match(travelPermitBlock({ ...cattle, travel_scope: "outside_region" }), /Upload the livestock travel permit/);
  assert.equal(
    travelPermitBlock({ ...cattle, travel_scope: "outside_region", travel_permit_file: "upload-1-a.pdf" }),
    null
  );
});

test("the destination must be named when leaving the region", () => {
  assert.match(validateDestination({}).error, /within Caraga or go outside/);
  assert.deepEqual(validateDestination({ scope: "within_region", destination: "x" }), {
    scope: "within_region",
    destination: null,
  });
  assert.match(validateDestination({ scope: "outside_region", destination: "  " }).error, /where the animals are going/);
  assert.deepEqual(validateDestination({ scope: "outside_region", destination: " Davao City " }), {
    scope: "outside_region",
    destination: "Davao City",
  });
});

test("a private permit file is sent as a signed link, never by its raw name", () => {
  const row = withTravelPermitLink({ id: 1, travel_permit_file: "upload-1-abc.pdf" });
  assert.equal(row.travel_permit_file, undefined);
  assert.match(row.travel_permit_url, /^\/private-files\/upload-1-abc\.pdf\?expires=\d+&sig=[0-9a-f]+$/);
  assert.equal(withTravelPermitLink({ id: 2, travel_permit_file: null }).travel_permit_url, null);
});

const confirmRow = (extra) => ({
  id: 7,
  buyer_id: 5,
  listing_id: 3,
  workflow_step: "Confirmation",
  status: "Pending",
  unit: "head",
  livestock_type: "Swine",
  category: "livestock",
  farmer_name: "Seller",
  ...extra,
});

const respondConfirm = (row) => {
  db.respond = (sql) => {
    if (/FROM transactions t/.test(sql)) return [[row]];
    if (/system_settings/.test(sql)) return [[]];
    if (/^\s*UPDATE transactions/.test(sql)) return [{ affectedRows: 1 }];
    return [[]];
  };
};

test("the buyer can't complete a livestock deal going outside Caraga without the permit", async () => {
  respondConfirm(confirmRow({ travel_scope: "outside_region", travel_permit_file: null }));
  const res = fakeRes();
  await confirmTransaction({ user: { id: 5 }, params: { id: "7" } }, res);
  assert.equal(res.statusCode, 400);
  assert.match(res.body.message, /travel permit/);
  assert.ok(!db.queries.some((q) => /SET workflow_step = 'Completed'/.test(q.sql)));
});

test("the buyer can't complete a livestock deal before choosing the destination", async () => {
  respondConfirm(confirmRow({ travel_scope: null }));
  const res = fakeRes();
  await confirmTransaction({ user: { id: 5 }, params: { id: "7" } }, res);
  assert.equal(res.statusCode, 400);
  assert.match(res.body.message, /Choose where the animals are going/);
});

test("a deal within Caraga completes without a permit", async () => {
  respondConfirm(confirmRow({ travel_scope: "within_region" }));
  const res = fakeRes();
  await confirmTransaction({ user: { id: 5 }, params: { id: "7" } }, res);
  assert.equal(res.statusCode, 200);
  const update = db.queries.find((q) => /SET workflow_step = 'Completed'/.test(q.sql));
  assert.match(update.sql, /travel_scope = 'within_region'/);
  assert.deepEqual(update.params, ["7", 1]);
});

test("a farm product deal completes with no destination at all", async () => {
  respondConfirm(confirmRow({ livestock_type: "Eggs", category: "product", unit: "tray", travel_scope: null }));
  const res = fakeRes();
  await confirmTransaction({ user: { id: 5 }, params: { id: "7" } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(db.queries.find((q) => /SET workflow_step = 'Completed'/.test(q.sql)).params, ["7", 0]);
});

const dealRow = (extra) => ({
  id: 7,
  buyer_id: 5,
  farmer_id: 9,
  listing_id: 3,
  status: "Pending",
  livestock_type: "Cattle",
  category: "livestock",
  travel_scope: null,
  travel_destination: null,
  travel_permit_file: null,
  ...extra,
});

const respondDeal = (row) => {
  db.respond = (sql) => {
    if (/FROM transactions t/.test(sql)) return [[row]];
    if (/^\s*UPDATE transactions/.test(sql)) return [{ affectedRows: 1 }];
    if (/FROM conversations/.test(sql)) return [[{ id: 4 }]];
    return [{ affectedRows: 1, insertId: 1 }];
  };
};

test("only the buyer of the deal sets the destination", async () => {
  respondDeal(dealRow({ buyer_id: 6 }));
  const res = fakeRes();
  await setTravelDestination({ user: { id: 5 }, params: { id: "7" }, body: { scope: "within_region" } }, res);
  assert.equal(res.statusCode, 403);
});

test("going outside Caraga is saved and posted in the deal chat", async () => {
  respondDeal(dealRow());
  const res = fakeRes();
  await setTravelDestination(
    { user: { id: 5 }, params: { id: "7" }, body: { scope: "outside_region", destination: "Davao City" } },
    res
  );
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.needsPermit, true);
  assert.deepEqual(db.queries.find((q) => /SET travel_scope/.test(q.sql)).params, ["outside_region", "Davao City", 7]);
  assert.ok(db.queries.some((q) => /INSERT INTO messages/.test(q.sql) && /Davao City/.test(q.params[2])));
});

test("a permit can't be uploaded before choosing a destination outside Caraga", async () => {
  respondDeal(dealRow({ travel_scope: "within_region" }));
  const res = fakeRes();
  await uploadTravelPermit(
    { user: { id: 5 }, params: { id: "7" }, file: { filename: "upload-1-a.pdf" } },
    res
  );
  assert.equal(res.statusCode, 400);
});

test("the uploaded permit is stored as a private file", async () => {
  respondDeal(dealRow({ travel_scope: "outside_region", travel_destination: "Davao City" }));
  const res = fakeRes();
  await uploadTravelPermit(
    { user: { id: 5 }, params: { id: "7" }, file: { filename: "upload-1-a.pdf" } },
    res
  );
  assert.equal(res.statusCode, 200);
  assert.deepEqual(db.queries.find((q) => /SET travel_permit_file/.test(q.sql)).params, ["upload-1-a.pdf", 7]);
});

test("farm products can't have a travel permit", async () => {
  respondDeal(dealRow({ livestock_type: "Eggs", category: "product" }));
  const res = fakeRes();
  await setTravelDestination({ user: { id: 5 }, params: { id: "7" }, body: { scope: "within_region" } }, res);
  assert.equal(res.statusCode, 400);
});
