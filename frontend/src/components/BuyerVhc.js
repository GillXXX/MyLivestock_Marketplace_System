import { AlertTriangle, FileText } from "lucide-react";
import { VHC_LABEL, formatVhcDate, today } from "../utils/vhc";
import { isMaoApproved } from "./ListingReviewBadge";
import "./Vhc.css";

// The health certificate of a live animal, as a buyer sees it. onView opens
// the file; null when the listing has none. Without hasVhc, that file is the
// barangay certificate from before the VHC was required.
function BuyerVhc({ listing, hasVhc = true, onView }) {
  const expires = listing.vhc_expires_on;
  const expired = Boolean(expires) && expires < today();
  const details = [
    ["Certificate number", listing.vhc_number],
    ["Veterinarian", listing.vhc_vet_name],
    ["PRC license number", listing.vhc_prc_license],
    ["Animals covered", listing.vhc_head_count],
    ["Date issued", formatVhcDate(listing.vhc_issued_on)],
    ["Expiry date", formatVhcDate(expires)],
  ].filter(([, value]) => value);

  return (
    <section className="vhc-panel">
      <div className="vhc-panel-head">
        <h4>{hasVhc ? VHC_LABEL : "Health Document"}</h4>
        {hasVhc && onView && expires && (
          <span className={`vhc-badge ${expired ? "expired" : "approved"}`}>{expired ? "Expired" : "Not expired"}</span>
        )}
      </div>

      {!onView ? (
        <p className="vhc-notice">
          <AlertTriangle size={16} />
          <span>The seller hasn't uploaded a veterinary health certificate for this listing yet.</span>
        </p>
      ) : (
        <>
          {!hasVhc && (
            <p className="vhc-notice">
              <AlertTriangle size={16} />
              <span>
                This listing has an older barangay health certificate. The seller hasn't uploaded a {VHC_LABEL} yet.
              </span>
            </p>
          )}

          {hasVhc && expired && (
            <p className="vhc-notice expired">
              <AlertTriangle size={16} />
              <span>
                This certificate expired on {formatVhcDate(expires)}. Ask the seller for a new one before you buy.
              </span>
            </p>
          )}

          {hasVhc && !isMaoApproved(listing) && listing.auto_approved_at && (
            <p className="vhc-notice">
              <AlertTriangle size={16} />
              <span>The system compared this certificate with the listing. MAO hasn't reviewed it.</span>
            </p>
          )}

          {hasVhc && !isMaoApproved(listing) && !listing.auto_approved_at && (
            <p className="vhc-notice">
              <AlertTriangle size={16} />
              <span>MAO hasn't reviewed this certificate. The details are as entered by the seller.</span>
            </p>
          )}

          {hasVhc && details.length > 0 && (
            <dl>
              {details.map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )}

          <button type="button" className="vhc-upload-btn" onClick={onView}>
            <FileText size={16} />
            View health certificate
          </button>
        </>
      )}
    </section>
  );
}

export default BuyerVhc;
