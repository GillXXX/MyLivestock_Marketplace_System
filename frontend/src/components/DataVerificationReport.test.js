import { fireEvent, render, screen } from "@testing-library/react";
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

const registrations = {
  available: true,
  recordStarted: "2026-12-01T08:00:00Z",
  codesSent: 3,
  codesSentThroughMailServer: 3,
  codesVerified: 2,
  codesThatOpenedAccount: 2,
  accounts: { total: 3, emailCode: 1, google: 1, beforeRecord: 1, sample: 0 },
  list: [
    { id: 11, email: "ju***@gmail.com", role: "farmer", method: "email_code", code_sent_at: "2026-12-01T08:00:00Z", code_verified_at: "2026-12-01T08:02:00Z", registered_at: "2026-12-01T08:05:00Z" },
    { id: 13, email: "pe***@gmail.com", role: "buyer", method: "google", code_sent_at: null, code_verified_at: null, registered_at: "2026-12-04T08:00:00Z" },
    { id: 10, email: "ol***@gmail.com", role: "buyer", method: "before_record", code_sent_at: null, code_verified_at: null, registered_at: "2026-11-20T08:00:00Z" },
  ],
};

test("shows how each account was verified, with partly hidden emails", async () => {
  showWith({ ...report([check("a", 0)]), registrations });
  expect(await screen.findByText("Registration verification")).toBeInTheDocument();
  expect(screen.getByText("ju***@gmail.com")).toBeInTheDocument();
  expect(screen.getByText("Email code")).toBeInTheDocument();
  expect(screen.getByText("Google account")).toBeInTheDocument();
  expect(screen.getByText("Before this record")).toBeInTheDocument();
  expect(screen.getByText("Verification codes sent")).toBeInTheDocument();
  expect(screen.getByText(/the code itself is never kept/)).toBeInTheDocument();
});

test("can show only the accounts that signed in with Google", async () => {
  showWith({ ...report([check("a", 0)]), registrations });
  fireEvent.click(await screen.findByRole("button", { name: "Google account (1)" }));
  expect(screen.getByText("pe***@gmail.com")).toBeInTheDocument();
  expect(screen.queryByText("ju***@gmail.com")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "All (3)" }));
  expect(screen.getByText("ju***@gmail.com")).toBeInTheDocument();
});

test("explains that the record starts once the database update is applied", async () => {
  showWith({ ...report([check("a", 0)]), registrations: { available: false } });
  expect(await screen.findByText(/migration 0041/)).toBeInTheDocument();
});
