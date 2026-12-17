// Deal terms: what a buyer and seller agree on during Negotiation.
// Mirrors frontend/src/utils/dealTerms.js — keep both in sync.

// How the sale is handed over. A listing offers one of these, or both;
// each deal settles on one.
const FULFILLMENT_METHODS = ["pickup", "delivery"];
const FULFILLMENT_OPTIONS = ["pickup", "delivery", "both"];

const methodsFor = (fulfillmentOptions) =>
  fulfillmentOptions === "pickup" || fulfillmentOptions === "delivery" ? [fulfillmentOptions] : FULFILLMENT_METHODS;

// Payment choices read "on pickup" or "on delivery" to match the method.
const paymentOptionsFor = (method) => {
  const when = method === "delivery" ? "delivery" : "pickup";
  return [`Cash on ${when}`, `Down payment, balance on ${when}`, "Bank / GCash transfer"];
};

// Every payment wording, for checking deals made before methods existed.
const PAYMENT_OPTIONS = [...new Set([...paymentOptionsFor("pickup"), ...paymentOptionsFor("delivery")])];

// What a deal comes to at a given price per unit of the listing's pricing
// basis. Sold by live weight, it's price per kg times the actual weight
// once the animals have been weighed, and an estimate from the listing's
// average weight per head until then. A delivery fee, when agreed, is
// added on top.
function computeDealAmount({ unit, unitPrice, quantity, listingWeight, actualWeightKg, deliveryFee }) {
  const price = Number(unitPrice) || 0;
  let total;

  if (unit === "kg_live") {
    const actual = Number(actualWeightKg);
    total = actual > 0 ? price * actual : price * (parseFloat(listingWeight) || 0) * (Number(quantity) || 0);
  } else {
    total = price * (Number(quantity) || 0);
  }

  total += Number(deliveryFee) || 0;

  return Math.round(total * 100) / 100;
}

module.exports = {
  FULFILLMENT_METHODS,
  FULFILLMENT_OPTIONS,
  PAYMENT_OPTIONS,
  methodsFor,
  paymentOptionsFor,
  computeDealAmount,
};
