import { useEffect, useState } from "react";
import { CheckCircle, AlertTriangle, FileText, ShieldCheck, UserCheck, ListChecks, MailCheck } from "lucide-react";
import { API_URL } from "../config";
import { printReport } from "../utils/printReport";
import "./DataVerificationReport.css";

const dateOf = (value) => (value ? new Date(value).toLocaleDateString() : "");

export const CERTIFICATION =
  "I certify that the verified farmers listed in this report were checked against the records of the " +
  "Municipal Agriculture Office of Veruela, including its RSBSA records, and that their names, barangays " +
  "and RSBSA numbers as recorded in VOLT are true and correct.";

const ROLE_NAMES = { admin: "Administrator", mao_staff: "MAO Staff", farmer: "Farmer", buyer: "Buyer" };

// How an account was confirmed to belong to a real person.
export const METHOD_LABELS = {
  email_code: "Email code",
  google: "Google account",
  before_record: "Before this record",
  sample: "Sample data",
};

const dateTimeOf = (value) => (value ? new Date(value).toLocaleString() : "");

// Explains the registration record: what it proves and how emails are
// protected. Shared by the page and the printed report.
export const registrationNote = (reg) =>
  [
    "Every farmer and buyer account is opened only after the person enters a 6-digit code sent to their email, or signs in with a Google account whose email Google has verified.",
    "Each code VOLT sends is recorded with the time and the ID the mail server gave it, which matches the email in the Sent folder of VOLT's Gmail account; the code itself is never kept.",
    reg.recordStarted
      ? `Accounts registered before ${dateOf(reg.recordStarted)} are shown as "Before this record" and are checked in that Sent folder.`
      : "",
    "Email addresses are partly hidden to protect privacy under the Data Privacy Act of 2012.",
  ]
    .filter(Boolean)
    .join(" ");

// How the records in VOLT were verified and by whom, plus integrity checks
// that should each find nothing. Exported as a report for MAO to check
// against its own records and sign.
function DataVerificationReport() {
  const [report, setReport] = useState(null);
  const [message, setMessage] = useState("");
  // Which accounts the registration table shows, e.g. only Google sign-ins.
  const [method, setMethod] = useState("all");

  useEffect(() => {
    const load = async () => {
      try {
        const res = await fetch(`${API_URL}/api/admin/reports/data-verification`, {
          headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
        });
        const data = await res.json();
        if (res.ok) setReport(data);
        else setMessage(data.message || "Failed to load the data verification report");
      } catch (error) {
        setMessage("Cannot connect to backend server");
      }
    };
    load();
  }, []);

  const card = (content) => (
    <section className="reports-layout single">
      <div className="report-card large data-verification">
        <div className="card-title">
          <div>
            <h3>Data Verification</h3>
            <p>How the records in VOLT were verified, by whom, and checks that should each find nothing.</p>
          </div>
          <span className="card-icon-badge">
            <ShieldCheck size={20} />
          </span>
        </div>
        {content}
      </div>
    </section>
  );

  if (message) return card(<p className="dv-note error">{message}</p>);
  if (!report) return card(<p className="dv-note">Loading the data verification report...</p>);

  const { farmers, listings, systemChecks, integrity, reviewers, verifiedFarmers } = report;
  const reg = report.registrations?.available ? report.registrations : null;
  const registrationColumns = [
    { label: "Account", value: (a) => a.email },
    { label: "Role", value: (a) => ROLE_NAMES[a.role] || a.role },
    { label: "Verified With", value: (a) => METHOD_LABELS[a.method] || a.method },
    { label: "Code Sent", value: (a) => dateTimeOf(a.code_sent_at) },
    { label: "Code Entered", value: (a) => dateTimeOf(a.code_verified_at) },
    { label: "Registered", value: (a) => dateOf(a.registered_at) },
  ];
  const shownAccounts = reg ? reg.list.filter((a) => method === "all" || a.method === method) : [];
  const problems = integrity.filter((check) => check.count > 0);
  const flagged = systemChecks.accounts.problemFound + systemChecks.listings.problemFound;
  // Farm pins just beyond the mapped Veruela boundary (which leaves out part
  // of the municipality): accepted, and listed here for MAO to confirm.
  const farmPins = report.farmPins;
  const pinNote =
    farmPins && farmPins.nearBoundary > 0
      ? `${farmPins.nearBoundary} of ${farmPins.pinned} farm pins are just beyond the mapped Veruela boundary (${farmPins.nearBoundaryIds.join(", ")}); MAO confirms them on site.`
      : "";

  const handleExport = () => {
    printReport(
      "Data Verification Report",
      [
        {
          title: "Data Integrity Checks",
          note: ["Each check looks for records that don't add up. A correct database finds 0 in every check.", pinNote]
            .filter(Boolean)
            .join(" "),
          columns: [
            { label: "Check", value: (c) => c.label },
            { label: "Found", value: (c) => c.count },
            { label: "Result", value: (c) => (c.count ? "Check these records" : "OK"), align: "center" },
            { label: "Records", value: (c) => c.ids.join(", ") },
          ],
          rows: integrity,
        },
        ...(reg
          ? [
              {
                title: "Registration Verification",
                note: `${reg.codesSent} codes sent (${reg.codesSentThroughMailServer} accepted by the mail server), ${reg.codesVerified} entered correctly, ${reg.codesThatOpenedAccount} opened an account. Accounts: ${reg.accounts.emailCode} by email code, ${reg.accounts.google} by Google, ${reg.accounts.beforeRecord} before this record, ${reg.accounts.sample} sample data. ${registrationNote(reg)}`,
                columns: registrationColumns,
                rows: reg.list,
              },
            ]
          : []),
        {
          title: "Who Verified the Records",
          columns: [
            { label: "Name", value: (r) => r.name },
            { label: "Role", value: (r) => ROLE_NAMES[r.role] || r.role },
            { label: "Farmers Verified", value: (r) => r.farmersApproved },
            { label: "Farmers Rejected", value: (r) => r.farmersRejected },
            { label: "Listings Approved", value: (r) => r.listingsApproved },
            { label: "Listings Rejected", value: (r) => r.listingsRejected },
            { label: "Last Review", value: (r) => dateOf(r.lastAction) },
          ],
          rows: reviewers,
        },
        {
          title: "Verified Farmers (for checking against MAO records)",
          note: "MAO checks each name, barangay and RSBSA number against its own records before signing.",
          columns: [
            { label: "Farmer", value: (f) => f.full_name },
            { label: "Barangay", value: (f) => f.barangay || "" },
            { label: "RSBSA No.", value: (f) => f.rsbsa_number || "" },
            { label: "Documents", value: (f) => f.documents },
            { label: "Verified By", value: (f) => f.verified_by || "Not recorded" },
            { label: "Verified On", value: (f) => dateOf(f.verified_at) },
            { label: "Matches MAO Records", value: () => "Yes / No", align: "center" },
          ],
          rows: verifiedFarmers,
        },
      ],
      {
        subtitle: "Authenticity and accuracy of the records in VOLT",
        highlights: [
          { label: "Verified Farmers", value: `${farmers.verified} of ${farmers.total}` },
          { label: "Verified by MAO Staff", value: farmers.verifiedByMao },
          { label: "Listings Shown to Buyers", value: listings.shown },
          { label: "Integrity Checks Passed", value: `${integrity.length - problems.length} of ${integrity.length}` },
        ],
        statement: CERTIFICATION,
        notedRole: "Certified correct by:",
      }
    );
  };

  return card(
    <>
      <div className="dv-actions">
        <span className={`dv-verdict ${problems.length ? "warn" : "ok"}`}>
          {problems.length ? <AlertTriangle size={16} /> : <CheckCircle size={16} />}
          {problems.length
            ? `${problems.length} of ${integrity.length} checks found records to look at`
            : `All ${integrity.length} integrity checks passed`}
        </span>
        <button type="button" className="barangay-report-export" onClick={handleExport}>
          <FileText size={16} />
          Export Report
        </button>
      </div>

      <div className="dv-figures">
        <div>
          <strong>
            {farmers.verified} <small>of {farmers.total}</small>
          </strong>
          <span>Farmers verified</span>
          <em>
            {farmers.verifiedByMao} by MAO staff · {farmers.verifiedBySystem} by system check
          </em>
        </div>
        <div>
          <strong>{farmers.pending}</strong>
          <span>Waiting for MAO</span>
          <em>
            {farmers.rejected} rejected · {farmers.notSubmitted} not submitted
          </em>
        </div>
        <div>
          <strong>{listings.shown}</strong>
          <span>Listings shown to buyers</span>
          <em>
            {listings.liveAnimalsWithVhc} of {listings.liveAnimalsShown} live animals have a VHC
          </em>
        </div>
        <div>
          <strong>{flagged}</strong>
          <span>Problems caught by system checks</span>
          <em>
            {systemChecks.accounts.problemFound} accounts · {systemChecks.listings.problemFound} listings
          </em>
        </div>
      </div>

      <h4 className="barangay-list-title">
        <ListChecks size={16} />
        Data integrity checks
        <span>
          {integrity.length - problems.length} of {integrity.length} OK
        </span>
      </h4>
      <div className="barangay-table-wrap">
        <table className="barangay-table dv-table">
          <thead>
            <tr>
              <th>Check</th>
              <th>Found</th>
              <th>Result</th>
              <th>Records</th>
            </tr>
          </thead>
          <tbody>
            {integrity.map((check) => (
              <tr key={check.key}>
                <td>
                  <span className="dv-check">{check.label}</span>
                  <span className="dv-meaning">{check.meaning}</span>
                </td>
                <td>{check.count}</td>
                <td>
                  <span className={`barangay-pill ${check.count ? "no" : "yes"}`}>
                    {check.count ? "Check these" : "OK"}
                  </span>
                </td>
                <td className="dv-ids">{check.ids.join(", ") || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pinNote && <p className="dv-note">{pinNote}</p>}

      <h4 className="barangay-list-title">
        <MailCheck size={16} />
        Registration verification
        {reg && <span>{reg.accounts.total}</span>}
      </h4>
      {!reg ? (
        <p className="dv-note">
          The record of emailed verification codes starts once the database update (migration 0041) is applied.
        </p>
      ) : (
        <>
          <div className="dv-figures">
            <div>
              <strong>{reg.codesSent}</strong>
              <span>Verification codes sent</span>
              <em>{reg.codesSentThroughMailServer} accepted by the mail server</em>
            </div>
            <div>
              <strong>{reg.codesVerified}</strong>
              <span>Codes entered correctly</span>
              <em>{reg.codesThatOpenedAccount} opened an account</em>
            </div>
            <div>
              <strong>
                {reg.accounts.emailCode + reg.accounts.google} <small>of {reg.accounts.total}</small>
              </strong>
              <span>Accounts verified on record</span>
              <em>
                {reg.accounts.emailCode} by email code · {reg.accounts.google} by Google
              </em>
            </div>
            <div>
              <strong>{reg.accounts.beforeRecord}</strong>
              <span>Registered before this record</span>
              <em>{reg.accounts.sample} sample accounts</em>
            </div>
          </div>
          <p className="dv-note">{registrationNote(reg)}</p>
          <div className="dv-filter" role="group" aria-label="Show accounts verified with">
            {[
              ["all", `All (${reg.accounts.total})`],
              ["email_code", `Email code (${reg.accounts.emailCode})`],
              ["google", `Google account (${reg.accounts.google})`],
            ].map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={method === key ? "active" : ""}
                aria-pressed={method === key}
                onClick={() => setMethod(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="barangay-table-wrap">
            <table className="barangay-table dv-registrations">
              <thead>
                <tr>
                  {registrationColumns.map((c) => (
                    <th key={c.label}>{c.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shownAccounts.length === 0 ? (
                  <tr>
                    <td colSpan={registrationColumns.length}>
                      {method === "all"
                        ? "No farmer or buyer accounts yet."
                        : `No accounts verified with ${METHOD_LABELS[method].toLowerCase()} yet.`}
                    </td>
                  </tr>
                ) : (
                  shownAccounts.map((a) => (
                    <tr key={a.id}>
                      {registrationColumns.map((c) => (
                        <td key={c.label}>{c.value(a) || "—"}</td>
                      ))}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      <h4 className="barangay-list-title">
        <UserCheck size={16} />
        Who verified the records
        <span>{reviewers.length}</span>
      </h4>
      <div className="barangay-table-wrap">
        <table className="barangay-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Role</th>
              <th>Farmers verified</th>
              <th>Farmers rejected</th>
              <th>Listings approved</th>
              <th>Listings rejected</th>
              <th>Last review</th>
            </tr>
          </thead>
          <tbody>
            {reviewers.length === 0 ? (
              <tr>
                <td colSpan="7">No reviews recorded yet.</td>
              </tr>
            ) : (
              reviewers.map((r) => (
                <tr key={r.id}>
                  <td>{r.name}</td>
                  <td>{ROLE_NAMES[r.role] || r.role || "—"}</td>
                  <td>{r.farmersApproved}</td>
                  <td>{r.farmersRejected}</td>
                  <td>{r.listingsApproved}</td>
                  <td>{r.listingsRejected}</td>
                  <td>{dateOf(r.lastAction) || "—"}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <h4 className="barangay-list-title">
        <ShieldCheck size={16} />
        Verified farmers
        <span>{verifiedFarmers.length}</span>
      </h4>
      <div className="barangay-table-wrap">
        <table className="barangay-table">
          <thead>
            <tr>
              <th>Farmer</th>
              <th>Barangay</th>
              <th>RSBSA No.</th>
              <th>Documents</th>
              <th>Verified by</th>
              <th>Verified on</th>
            </tr>
          </thead>
          <tbody>
            {verifiedFarmers.length === 0 ? (
              <tr>
                <td colSpan="6">No verified farmers yet.</td>
              </tr>
            ) : (
              verifiedFarmers.map((f) => (
                <tr key={f.id}>
                  <td>{f.full_name}</td>
                  <td>{f.barangay || "—"}</td>
                  <td>{f.rsbsa_number || "—"}</td>
                  <td>{f.documents}</td>
                  <td>{f.verified_by || <span className="dv-missing">Not recorded</span>}</td>
                  <td>{dateOf(f.verified_at) || "—"}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

export default DataVerificationReport;
