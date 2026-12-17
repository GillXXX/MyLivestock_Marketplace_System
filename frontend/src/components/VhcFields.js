import { today } from "../utils/vhc";
import "./Vhc.css";

const FIELDS = [
  { name: "vhcNumber", label: "Certificate number", maxLength: 50, placeholder: "As printed on the certificate" },
  { name: "vhcVetName", label: "Issuing veterinarian name", maxLength: 100, placeholder: "Example: Dr. Ana Reyes" },
  { name: "vhcPrcLicense", label: "Veterinarian PRC license number", maxLength: 20, placeholder: "Example: 0012345" },
  { name: "vhcHeadCount", label: "Number of animals covered", maxLength: 5, placeholder: "Example: 5" },
  { name: "vhcIssuedOn", label: "Date issued", type: "date" },
  { name: "vhcExpiresOn", label: "Expiry date", type: "date" },
];

// The VHC details, used by the listing form and the "Upload new VHC" window.
function VhcFields({ values, errors, onChange, required = true }) {
  return (
    <div className="vhc-fields">
      {FIELDS.map(({ name, label, type = "text", ...rest }) => (
        <div className="vhc-field" key={name}>
          <label htmlFor={name}>
            {label} {!required && <span>(Optional)</span>}
          </label>
          <input
            id={name}
            name={name}
            type={type}
            value={values[name] || ""}
            onChange={onChange}
            max={name === "vhcIssuedOn" ? today() : undefined}
            inputMode={name === "vhcPrcLicense" || name === "vhcHeadCount" ? "numeric" : undefined}
            autoComplete="off"
            aria-required={required}
            aria-invalid={Boolean(errors[name])}
            aria-describedby={errors[name] ? `${name}-error` : undefined}
            {...rest}
          />
          {errors[name] && (
            <p className="vhc-error" id={`${name}-error`}>
              {errors[name]}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}

export function UploadProgress({ percent }) {
  return (
    <div className="vhc-progress">
      <div
        className="vhc-progress-track"
        role="progressbar"
        aria-label="Upload progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <span style={{ width: `${percent}%` }} />
      </div>
      <small>{percent < 100 ? `Uploading... ${percent}%` : "Upload complete. Saving..."}</small>
    </div>
  );
}

export default VhcFields;
