import { AlertTriangle, UploadCloud } from "lucide-react";
import { VHC_LABEL, formatVhcDate } from "../utils/vhc";
import { isAutoRejection } from "./AutoCheckList";
import "./Vhc.css";

const LABELS = {
  Pending: "Pending",
  Approved: "Approved",
  Rejected: "Rejected",
  Expired: "Expired",
  Missing: "Not submitted",
};

export function VhcBadge({ status }) {
  if (!LABELS[status]) return null;
  return <span className={`vhc-badge ${status.toLowerCase()}`}>VHC: {LABELS[status]}</span>;
}

// What the farmer has to do about a listing's VHC, or null.
export function vhcAlertText(listing) {
  if (listing.vhc_status === "Rejected") {
    if (isAutoRejection(listing.review_note)) return listing.review_note;
    return listing.review_note
      ? `Reason from MAO: ${listing.review_note}`
      : "MAO didn't accept this listing. No reason was given.";
  }
  if (listing.vhc_status === "Expired") {
    return `The certificate expired on ${formatVhcDate(listing.vhc_expires_on)}.`;
  }
  if (listing.vhc_status === "Missing") {
    return `This listing has no ${VHC_LABEL} yet.`;
  }
  return null;
}

// A sold-out listing gets its new VHC from the edit form, with the new stock.
export const canUploadVhc = (listing) => Boolean(listing.vhc_status) && listing.status !== "Sold";

// The VHC section of a listing's details.
function VhcStatus({ listing, onUpload }) {
  if (!listing.vhc_status) return null;

  const alertText = vhcAlertText(listing);
  const details = [
    ["Certificate number", listing.vhc_number],
    ["Veterinarian", listing.vhc_vet_name],
    ["PRC license number", listing.vhc_prc_license],
    ["Animals covered", listing.vhc_head_count],
    ["Date issued", formatVhcDate(listing.vhc_issued_on)],
    ["Expiry date", formatVhcDate(listing.vhc_expires_on)],
  ].filter(([, value]) => value);

  return (
    <section className="vhc-panel">
      <div className="vhc-panel-head">
        <h4>{VHC_LABEL}</h4>
        <VhcBadge status={listing.vhc_status} />
      </div>

      {alertText && (
        <p className={`vhc-notice ${listing.vhc_status.toLowerCase()}`}>
          <AlertTriangle size={16} />
          <span>{alertText}</span>
        </p>
      )}

      {details.length > 0 && (
        <dl>
          {details.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}

      {canUploadVhc(listing) && (
        <button type="button" className="vhc-upload-btn" onClick={onUpload}>
          <UploadCloud size={16} />
          {alertText ? "Upload new VHC" : "Replace VHC"}
        </button>
      )}
    </section>
  );
}

export default VhcStatus;
