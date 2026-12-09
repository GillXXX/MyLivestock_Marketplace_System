import { render, screen } from "@testing-library/react";
import FulfillmentBadge from "./FulfillmentBadge";
import ListingDetailsModal from "./ListingDetailsModal";

jest.mock("react-router-dom", () => ({ useNavigate: () => jest.fn() }), { virtual: true });

test.each([
  ["pickup", "Pickup only"],
  ["delivery", "Delivery only"],
  ["both", "Pickup or delivery"],
])("a %s listing is labelled %s", (options, label) => {
  render(<FulfillmentBadge options={options} />);
  expect(screen.getByText(label)).toBeInTheDocument();
});

test("a listing saved before the option existed reads as pickup or delivery", () => {
  render(<FulfillmentBadge options={null} />);
  expect(screen.getByText("Pickup or delivery")).toBeInTheDocument();
});

test("the listing details show the buyer how they would get it", () => {
  const listing = {
    id: 1,
    livestock_type: "Eggs",
    category: "product",
    price: "250",
    unit: "tray",
    quantity: 5,
    location: "Poblacion, Veruela, Agusan del Sur",
    fulfillment_options: "delivery",
    documents: null,
  };
  render(<ListingDetailsModal listing={listing} onClose={() => {}} />);
  expect(screen.getByText("Delivery only")).toBeInTheDocument();
  expect(screen.getByText(/The seller delivers it to you/)).toBeInTheDocument();
});
