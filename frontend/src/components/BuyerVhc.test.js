import { render, screen, fireEvent } from "@testing-library/react";
import BuyerVhc from "./BuyerVhc";

const LISTING = {
  status: "Available",
  reviewed_at: "2026-02-01",
  vhc_number: "VHC-1",
  vhc_vet_name: "Dr. Reyes",
  vhc_prc_license: "0012345",
  vhc_issued_on: "2026-01-05",
  vhc_expires_on: "2099-01-05",
};

test("a buyer sees the details and can open the file", () => {
  const onView = jest.fn();
  render(<BuyerVhc listing={LISTING} onView={onView} />);
  expect(screen.getByText("Not expired")).toBeInTheDocument();
  expect(screen.getByText("Dr. Reyes")).toBeInTheDocument();
  expect(screen.queryByText(/hasn't reviewed/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByText("View health certificate"));
  expect(onView).toHaveBeenCalled();
});

test("an expired certificate is clearly marked", () => {
  render(<BuyerVhc listing={{ ...LISTING, vhc_expires_on: "2026-01-06" }} onView={() => {}} />);
  expect(screen.getByText(/expired on Jan 6, 2026/)).toBeInTheDocument();
});

test("a certificate MAO hasn't reviewed says so, even after an earlier review", () => {
  render(<BuyerVhc listing={{ ...LISTING, status: "Pending" }} onView={() => {}} />);
  expect(screen.getByText(/hasn't reviewed/)).toBeInTheDocument();
});

test("an older listing shows its barangay certificate, not called a VHC", () => {
  const onView = jest.fn();
  render(<BuyerVhc listing={{ status: "Available" }} hasVhc={false} onView={onView} />);
  expect(screen.getByText("Health Document")).toBeInTheDocument();
  fireEvent.click(screen.getByText("View health certificate"));
  expect(onView).toHaveBeenCalled();
});

test("a listing without one offers nothing to open", () => {
  render(<BuyerVhc listing={LISTING} onView={null} />);
  expect(screen.getByText(/hasn't uploaded/)).toBeInTheDocument();
  expect(screen.queryByText("View health certificate")).not.toBeInTheDocument();
});
