// Deal terms: what a buyer and seller agree on during Negotiation.
// Mirrors backend/utils/dealTerms.js — keep both in sync.

// How the sale is handed over. A listing offers pickup, delivery, or both;
// each deal settles on one.
export const FULFILLMENT_CHOICES = [
  { value: "pickup", label: "Pickup only", hint: "The buyer collects at your farm" },
  { value: "delivery", label: "Delivery only", hint: "You deliver to the buyer" },
  { value: "both", label: "Pickup or delivery", hint: "The buyer can choose either" },
];

export const methodsFor = (fulfillmentOptions) =>
  fulfillmentOptions === "pickup" || fulfillmentOptions === "delivery"
    ? [fulfillmentOptions]
    : ["pickup", "delivery"];

// Short wording for listing cards: "Pickup only" / "Delivery only" /
// "Pickup or delivery".
export const fulfillmentLabel = (fulfillmentOptions) =>
  (FULFILLMENT_CHOICES.find((c) => c.value === fulfillmentOptions) || FULFILLMENT_CHOICES[2]).label;

export const methodLabel = (method) =>
  method === "delivery" ? "Delivery" : method === "pickup" ? "Pickup" : "Pickup / delivery";

// A deal's method for tables and printed reports: "Pickup",
// "Delivery (₱500 fee)", "Delivery (free)", or "—" before terms are offered.
export const handoverSummary = (t) => {
  if (t.offer_method === "delivery") {
    const fee = Number(t.offer_delivery_fee);
    return `Delivery (${fee > 0 ? `₱${fee.toLocaleString()} fee` : "free"})`;
  }
  if (t.offer_method === "pickup") return "Pickup";
  return t.offer_pickup_date ? "Pickup / delivery" : "—";
};

// Payment choices read "on pickup" or "on delivery" to match the method.
export const paymentOptionsFor = (method) => {
  const when = method === "delivery" ? "delivery" : "pickup";
  return [`Cash on ${when}`, `Down payment, balance on ${when}`, "Bank / GCash transfer"];
};

// What a deal comes to at a given price per unit of the listing's pricing
// basis. Sold by live weight, it's price per kg times the actual weight
// once the animals have been weighed, and an estimate from the listing's
// average weight per head until then. A delivery fee, when agreed, is
// added on top.
export function computeDealAmount({ unit, unitPrice, quantity, listingWeight, actualWeightKg, deliveryFee }) {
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

// What the price is per: "kg" for live weight, otherwise the unit itself.
export function priceBasis(unit) {
  return unit === "kg_live" ? "kg" : unit || "head";
}

export function peso(n) {
  return `₱${Number(n).toLocaleString()}`;
}

// "Oct 20, 2026"
export function formatDealDate(date) {
  if (!date) return "";
  return new Date(date).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" });
}

// "YYYY-MM-DD" in local time, for <input type="date">.
export function toDateInputValue(date) {
  const d = date ? new Date(date) : new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
