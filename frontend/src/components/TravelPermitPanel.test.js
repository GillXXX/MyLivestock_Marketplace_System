import { render, screen } from "@testing-library/react";
import TravelPermitPanel, { travelPermitStatus } from "./TravelPermitPanel";

const cattle = { id: 1, livestock_type: "Cattle", category: "livestock", status: "Pending" };

test("the status says when a permit is still needed", () => {
  expect(travelPermitStatus(cattle).tone).toBe("todo");
  expect(travelPermitStatus({ ...cattle, travel_scope: "within_region" }).text).toMatch(/no travel permit needed/);
  expect(
    travelPermitStatus({ ...cattle, travel_scope: "outside_region", travel_destination: "Davao City" }).text
  ).toMatch(/Davao City — travel permit needed/);
});

test("farm products show no travel permit panel", () => {
  const { container } = render(
    <TravelPermitPanel transaction={{ id: 2, livestock_type: "Eggs", category: "product", status: "Pending" }} editable />
  );
  expect(container).toBeEmptyDOMElement();
});

test("the seller sees the permit link but no form", () => {
  render(
    <TravelPermitPanel
      transaction={{
        ...cattle,
        travel_scope: "outside_region",
        travel_destination: "Davao City",
        travel_permit_url: "/private-files/upload-1-a.pdf?expires=1&sig=x",
      }}
    />
  );
  expect(screen.getByText("View permit")).toBeInTheDocument();
  expect(screen.queryByRole("radiogroup")).toBeNull();
});

test("the buyer can choose the destination and upload once it's outside the region", () => {
  render(
    <TravelPermitPanel
      transaction={{ ...cattle, travel_scope: "outside_region", travel_destination: "Davao City" }}
      editable
    />
  );
  expect(screen.getByRole("radio", { name: /Outside Caraga/ })).toHaveAttribute("aria-checked", "true");
  expect(screen.getByText("Upload travel permit")).toBeInTheDocument();
});
