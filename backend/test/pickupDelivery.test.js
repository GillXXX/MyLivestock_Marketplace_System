const { test } = require("node:test");
const assert = require("node:assert/strict");
const { computeDealAmount, methodsFor, paymentOptionsFor } = require("../utils/dealTerms");
const { validateOffer } = require("../controllers/dealController");

// A date a few days from now, as "YYYY-MM-DD" in local time.
const soon = () => {
  const d = new Date();
  d.setDate(d.getDate() + 3);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const offer = (overrides) => ({
  unitPrice: 8500,
  method: "pickup",
  pickupDate: soon(),
  pickupPlace: "Farm in Brgy. Poblacion",
  payment: "Cash on pickup",
  ...overrides,
});

test("a listing offers pickup, delivery, or both", () => {
  assert.deepEqual(methodsFor("pickup"), ["pickup"]);
  assert.deepEqual(methodsFor("delivery"), ["delivery"]);
  assert.deepEqual(methodsFor("both"), ["pickup", "delivery"]);
});

test("payment choices match the method", () => {
  assert.ok(paymentOptionsFor("pickup").includes("Cash on pickup"));
  assert.ok(paymentOptionsFor("delivery").includes("Cash on delivery"));
  assert.ok(!paymentOptionsFor("delivery").includes("Cash on pickup"));
});

test("a delivery fee is added on top of the deal amount", () => {
  assert.equal(computeDealAmount({ unit: "head", unitPrice: 8500, quantity: 3, deliveryFee: 500 }), 26000);
  assert.equal(
    computeDealAmount({ unit: "kg_live", unitPrice: 180, quantity: 2, actualWeightKg: 201.5, deliveryFee: 750 }),
    37020
  );
});

test("a pickup offer is accepted and carries no delivery fee", () => {
  const result = validateOffer(offer({ deliveryFee: 300 }), { fulfillment_options: "both" });
  assert.equal(result.error, undefined);
  assert.equal(result.method, "pickup");
  assert.equal(result.deliveryFee, null);
});

test("a delivery offer needs a fee, and 0 means free delivery", () => {
  const listing = { fulfillment_options: "both" };
  const delivery = { method: "delivery", pickupPlace: "Purok 3, Brgy. Sinobong", payment: "Cash on delivery" };

  assert.match(validateOffer(offer(delivery), listing).error, /delivery fee/);
  assert.equal(validateOffer(offer({ ...delivery, deliveryFee: 0 }), listing).deliveryFee, 0);
  assert.equal(validateOffer(offer({ ...delivery, deliveryFee: "450.5" }), listing).deliveryFee, 450.5);
  assert.match(validateOffer(offer({ ...delivery, deliveryFee: -1 }), listing).error, /delivery fee/);
});

test("the method must be one the listing offers", () => {
  const delivery = offer({ method: "delivery", deliveryFee: 0, payment: "Cash on delivery" });
  assert.match(validateOffer(delivery, { fulfillment_options: "pickup" }).error, /doesn't deliver/);
  assert.match(validateOffer(offer(), { fulfillment_options: "delivery" }).error, /delivery only/);
  assert.match(validateOffer(offer({ method: "" }), { fulfillment_options: "both" }).error, /pickup or delivery/);
});

test("payment wording has to match the method", () => {
  const result = validateOffer(
    offer({ method: "delivery", deliveryFee: 0, payment: "Cash on pickup" }),
    { fulfillment_options: "both" }
  );
  assert.match(result.error, /payment/);
});
