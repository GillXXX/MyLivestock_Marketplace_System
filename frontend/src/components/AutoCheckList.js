import { AlertTriangle, CheckCircle, XCircle } from "lucide-react";
import "./AutoCheck.css";

const ICONS = { passed: CheckCircle, review: AlertTriangle, failed: XCircle };
const RESULTS = { passed: "Passed", review: "For MAO to check", failed: "Problem found" };

// Text the backend puts before a reason that came from the automatic check
// instead of MAO (backend/utils/autoCheck.js).
export const isAutoRejection = (note) => String(note || "").startsWith("Automatic check:");

export function AutoCheckBadge({ autoCheck }) {
  if (!RESULTS[autoCheck?.result]) return null;
  return <span className={`auto-check-badge ${autoCheck.result}`}>Auto check: {RESULTS[autoCheck.result]}</span>;
}

// What the automatic check found. detail is only sent to MAO.
function AutoCheckList({ autoCheck, title = "Automatic check" }) {
  if (!autoCheck?.checks?.length) return null;

  return (
    <section className="auto-check">
      <h4>{title}</h4>
      <ul>
        {autoCheck.checks.map(({ label, result, message, detail }) => {
          const Icon = ICONS[result] || AlertTriangle;
          return (
            <li key={label} className={result}>
              <Icon size={16} aria-hidden="true" />
              <div>
                <strong>
                  {label} <em>{RESULTS[result]}</em>
                </strong>
                <span>
                  {message} {detail}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export default AutoCheckList;
