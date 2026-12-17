import { Store, Truck } from "lucide-react";
import { fulfillmentLabel } from "../utils/dealTerms";
import "./FulfillmentBadge.css";

// "Pickup only" / "Delivery only" / "Pickup or delivery" on a listing, so a
// buyer knows how they'd get it before starting a deal.
function FulfillmentBadge({ options, className = "" }) {
  const value = options || "both";
  return (
    <span className={`fulfillment-badge ${value} ${className}`}>
      {value !== "delivery" && <Store size={12} />}
      {value !== "pickup" && <Truck size={12} />}
      {fulfillmentLabel(value)}
    </span>
  );
}

export default FulfillmentBadge;
