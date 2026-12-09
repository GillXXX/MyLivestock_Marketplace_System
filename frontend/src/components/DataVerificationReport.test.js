import { render, screen } from "@testing-library/react";
import DataVerificationReport from "./DataVerificationReport";

const check = (key, count, ids = []) => ({ key, label: `Check ${key}`, meaning: "Why it matters", count, ids });

const report = (integrity) => ({
  farmers: { total: 3, verified: 2, verifiedByMao: 2, verifiedBySystem: 0, pending: 1, rejected: 0, notSubmitted: 0, withRsbsa: 1 },
  listings: { total: 4, shown: 3, liveAnimalsShown: 2, liveAnimalsWithVhc: 2 },
  systemChecks: { accounts: { problemFound: 1 }, listings: { problemFound: 0 } },
  integrity,
  reviewers: [{ id: 4, name: "Maria Santos", role: "mao_staff", farmersApproved: 2, farmersRejected: 0, listingsApproved: 3, listingsRejected: 0, lastAction: "2026-12-01T00:00:00Z" }],
  verifiedFarmers: [
    { id: 1, full_name: "Juan Dela Cruz", barangay: "Poblacion", rsbsa_number: "16-03-01-001", documents: 2, verified_by: "Maria Santos", verified_at: "2026-12-01T00:00:00Z" },
    { id: 2, full_name: "Pedro Santos", barangay: "Anitap", rsbsa_number: null, documents: 0, verified_by: null, verified_at: null },
  ],
});

const showWith = (data) => {
  global.fetch = jest.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve(data) }));
  render(<DataVerificationReport />);
};

test("says all integrity checks passed when every check finds nothing", async () => {
  showWith(report([check("a", 0), check("b", 0)]));
  expect(await screen.findByText("All 2 integrity checks passed")).toBeInTheDocument();
  expect(screen.getAllByText("OK").length).toBe(2);
});

test("points to the records a check found, and to verifications with no reviewer", async () => {
  showWith(report([check("a", 0), check("b", 2, ["DOC-11", "DOC-12"])]));
  expect(await screen.findByText("1 of 2 checks found records to look at")).toBeInTheDocument();
  expect(screen.getByText("DOC-11, DOC-12")).toBeInTheDocument();
  expect(screen.getByText("Not recorded")).toBeInTheDocument();
  expect(screen.getAllByText("Maria Santos").length).toBeGreaterThan(0);
});
