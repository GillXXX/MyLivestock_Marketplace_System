import { useEffect, useState } from "react";
import { FileText, Truck, Upload } from "lucide-react";
import { API_URL } from "../config";
import { isLivestock } from "../utils/productCatalog";
import "./TravelPermitPanel.css";

export const REGION_NAME = "Caraga";

// Private files come back as signed links on this server.
const fileHref = (url) => (url && url.startsWith("/") ? `${API_URL}${url}` : url);

// What the travel permit situation of a livestock deal is, in one line.
export function travelPermitStatus(t) {
  if (!t.travel_scope) return { tone: "todo", text: `Destination not chosen yet (within or outside ${REGION_NAME})` };
  if (t.travel_scope === "within_region") return { tone: "ok", text: `Within ${REGION_NAME} — no travel permit needed` };
  if (t.travel_permit_url) {
    return {
      tone: "ok",
      text: `Going to ${t.travel_destination} — travel permit uploaded${
        t.travel_permit_uploaded_at ? ` ${new Date(t.travel_permit_uploaded_at).toLocaleDateString()}` : ""
      }`,
    };
  }
  return { tone: "todo", text: `Going to ${t.travel_destination} — travel permit needed, not uploaded yet` };
}

// Live animals leaving the Caraga region need a livestock travel permit,
// uploaded by the buyer before the deal can be completed. The buyer
// chooses the destination and uploads here (editable); the seller and MAO
// see the status and can open the permit.
function TravelPermitPanel({ transaction: t, editable = false, compact = false, onChanged }) {
  const [scope, setScope] = useState(t.travel_scope || "");
  const [destination, setDestination] = useState(t.travel_destination || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setScope(t.travel_scope || "");
    setDestination(t.travel_destination || "");
  }, [t.travel_scope, t.travel_destination]);

  if (!isLivestock(t.livestock_type, t.category)) return null;

  const status = travelPermitStatus(t);

  // One line for a table cell (MAO's transaction list).
  if (compact) {
    return (
      <span className={`travel-permit-compact ${status.tone}`}>
        <Truck size={12} /> {status.text}
        {t.travel_permit_url && (
          <>
            {" · "}
            <a href={fileHref(t.travel_permit_url)} target="_blank" rel="noreferrer">
              View permit
            </a>
          </>
        )}
      </span>
    );
  }
  const canEdit = editable && t.status === "Pending";
  const destinationSaved = scope === t.travel_scope && (scope !== "outside_region" || destination.trim() === t.travel_destination);

  const send = async (path, options) => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`${API_URL}/api/buyer-transactions/${t.id}/${path}`, {
        ...options,
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}`, ...(options.headers || {}) },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.message || "Something went wrong. Please try again.");
      } else if (onChanged) {
        await onChanged();
      }
    } catch (err) {
      setError("Cannot connect to backend server");
    }
    setBusy(false);
  };

  const saveDestination = (nextScope = scope) =>
    send("destination", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope: nextScope, destination: nextScope === "outside_region" ? destination : "" }),
    });

  const chooseScope = (next) => {
    setScope(next);
    // Within the region there's nothing else to fill in, so save straight away.
    if (next === "within_region" && t.travel_scope !== "within_region") saveDestination(next);
  };

  const uploadPermit = (event) => {
    const file = event.target.files && event.target.files[0];
    event.target.value = "";
    if (!file) return;
    const form = new FormData();
    form.append("travel_permit", file);
    send("travel-permit", { method: "POST", body: form });
  };

  return (
    <div className={`travel-permit-panel ${status.tone}`}>
      <div className="travel-permit-head">
        <Truck size={18} />
        <div>
          <strong>Livestock travel permit</strong>
          <p>{status.text}</p>
        </div>
        {t.travel_permit_url && (
          <a className="travel-permit-view" href={fileHref(t.travel_permit_url)} target="_blank" rel="noreferrer">
            <FileText size={15} />
            View permit
          </a>
        )}
      </div>

      {canEdit && (
        <div className="travel-permit-form">
          <p className="travel-permit-hint">
            Where are the animals going? A travel permit is only needed when they leave the {REGION_NAME} region
            (Agusan del Norte, Agusan del Sur, Surigao del Norte, Surigao del Sur, Dinagat Islands).
          </p>

          <div className="travel-permit-choices" role="radiogroup" aria-label="Destination">
            <button
              type="button"
              role="radio"
              aria-checked={scope === "within_region"}
              className={scope === "within_region" ? "selected" : ""}
              disabled={busy}
              onClick={() => chooseScope("within_region")}
            >
              Within {REGION_NAME}
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={scope === "outside_region"}
              className={scope === "outside_region" ? "selected" : ""}
              disabled={busy}
              onClick={() => chooseScope("outside_region")}
            >
              Outside {REGION_NAME}
            </button>
          </div>

          {scope === "outside_region" && (
            <>
              <div className="travel-permit-row">
                <label htmlFor={`travel-destination-${t.id}`}>Destination (province / city)</label>
                <div className="travel-permit-inline">
                  <input
                    id={`travel-destination-${t.id}`}
                    type="text"
                    maxLength={150}
                    placeholder="e.g. Davao City"
                    value={destination}
                    onChange={(e) => setDestination(e.target.value)}
                  />
                  <button
                    type="button"
                    className="travel-permit-save"
                    disabled={busy || !destination.trim() || destinationSaved}
                    onClick={() => saveDestination()}
                  >
                    {destinationSaved ? "Saved" : "Save"}
                  </button>
                </div>
              </div>

              {t.travel_scope === "outside_region" && (
                <label className={`travel-permit-upload ${busy ? "busy" : ""}`}>
                  <Upload size={16} />
                  {busy ? "Uploading..." : t.travel_permit_url ? "Replace permit" : "Upload travel permit"}
                  <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={uploadPermit} disabled={busy} />
                </label>
              )}
              <p className="travel-permit-hint">
                JPG, PNG or PDF, up to 8MB. Only you, the seller and MAO can see it. The deal can't be completed
                until it's uploaded.
              </p>
            </>
          )}

          {error && <p className="travel-permit-error">{error}</p>}
        </div>
      )}
    </div>
  );
}

export default TravelPermitPanel;
