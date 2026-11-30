import { useState } from "react";
import { AlertTriangle, FileText, UploadCloud, X } from "lucide-react";
import VhcFields, { UploadProgress } from "./VhcFields";
import { EMPTY_VHC, VHC_LABEL, VHC_FILE_TYPES, pickVhc, uploadForm, validateVhc, validateVhcFile } from "../utils/vhc";
import "./Vhc.css";

// "Upload new VHC" for one of the farmer's own listings. onSaved gets the
// server's message.
function VhcUploadModal({ listing, onClose, onSaved }) {
  const [values, setValues] = useState(EMPTY_VHC);
  const [file, setFile] = useState(null);
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState("");
  const [progress, setProgress] = useState(null);
  const saving = progress !== null;

  const handleChange = (e) => {
    const { name, value } = e.target;
    setValues((prev) => ({ ...prev, [name]: value }));
    setErrors((prev) => ({ ...prev, [name]: undefined }));
  };

  const handleFile = (e) => {
    const chosen = e.target.files?.[0];
    e.target.value = "";
    if (!chosen) return;
    const error = validateVhcFile(chosen);
    setFile(error ? null : chosen);
    setErrors((prev) => ({ ...prev, file: error || undefined }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;
    setMessage("");

    const found = validateVhc(values, true, listing.quantity);
    if (!file) found.file = errors.file || "Choose a photo or scan of the certificate.";
    setErrors(found);
    if (Object.keys(found).length) return;

    const body = new FormData();
    Object.entries(pickVhc(values)).forEach(([key, value]) => body.append(key, value));
    body.append("doc_vet_health", file);

    setProgress(0);
    try {
      const { ok, data } = await uploadForm("PUT", `/api/listings/${listing.id}/vhc`, body, setProgress);
      if (ok) {
        onSaved(data.message);
        return;
      }
      setMessage(data.message || "Failed to upload the certificate");
    } catch (error) {
      setMessage("Cannot connect to backend server");
    }
    setProgress(null);
  };

  const close = () => !saving && onClose();

  return (
    <div className="vhc-modal-overlay" onClick={close}>
      <div
        className="vhc-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="vhc-modal-title"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === "Escape" && close()}
      >
        <div className="vhc-modal-head">
          <div>
            <h3 id="vhc-modal-title">Upload new VHC</h3>
            <p>
              {VHC_LABEL} for your {listing.livestock_type}
              {listing.breed ? ` (${listing.breed})` : ""} listing
            </p>
          </div>
          <button type="button" className="vhc-modal-close" onClick={close} aria-label="Close" disabled={saving}>
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate>
          {message && (
            <p className="vhc-notice rejected" role="alert">
              <AlertTriangle size={16} />
              <span>{message}</span>
            </p>
          )}

          {listing.status === "Available" && (
            <p className="vhc-notice expired">
              <AlertTriangle size={16} />
              <span>Your listing goes back to Pending and is hidden from buyers until MAO reviews the new VHC.</span>
            </p>
          )}

          <VhcFields values={values} errors={errors} onChange={handleChange} />

          <div className="vhc-field">
            <label htmlFor="vhc-file">VHC photo or scan</label>
            <label className="vhc-file" htmlFor="vhc-file">
              {file ? <FileText size={18} /> : <UploadCloud size={18} />}
              <span>{file ? file.name : "Choose file (JPG, PNG, or PDF, max 5 MB)"}</span>
            </label>
            <input
              id="vhc-file"
              className="vhc-file-input"
              type="file"
              accept={VHC_FILE_TYPES.join(",")}
              onChange={handleFile}
              aria-invalid={Boolean(errors.file)}
            />
            {errors.file && <p className="vhc-error">{errors.file}</p>}
          </div>

          {saving && <UploadProgress percent={progress} />}

          <button type="submit" className="vhc-upload-btn wide" disabled={saving}>
            <UploadCloud size={16} />
            {saving ? "Uploading..." : listing.status === "Draft" ? "Save VHC" : "Submit for review"}
          </button>
        </form>
      </div>
    </div>
  );
}

export default VhcUploadModal;
