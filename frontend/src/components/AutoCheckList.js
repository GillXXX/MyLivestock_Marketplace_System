import { AlertTriangle, CheckCircle, XCircle } from "lucide-react";
import "./AutoCheck.css";

const ICONS = { passed: CheckCircle, review: AlertTriangle, failed: XCircle };
const RESULTS = { passed: "Passed", review: "For MAO to check", failed: "Problem found" };

// Text the backend puts before a reason that came from the automatic check
// instead of MAO (backend/utils/autoCheck.js).
export const isAutoRejection = (note) => String(note || "").startsWith("Automatic check:");

// What the system recommends to MAO after checking (MAO decides).
const RECOMMENDATIONS = {
  passed: "OK to approve",
  failed: "Recommend reject",
  review: "Check manually",
};

// The reason to prefill when MAO rejects what the system flagged: the
// problems it found, in the words the farmer would see.
export const suggestedRejectReason = (autoCheck) =>
  (autoCheck?.checks || [])
    .filter((c) => c.result === "failed")
    .map((c) => c.message)
    .join(" ");

export function AutoCheckBadge({ autoCheck }) {
  if (!RECOMMENDATIONS[autoCheck?.result]) return null;
  return (
    <span className={`auto-check-badge ${autoCheck.result}`}>System: {RECOMMENDATIONS[autoCheck.result]}</span>
  );
}

// What the automatic check found. detail is only sent to MAO.
// showRecommendation: for MAO, what the system recommends they decide.
function AutoCheckList({ autoCheck, title = "Automatic check", showRecommendation = false }) {
  if (!autoCheck?.checks?.length) return null;

  return (
    <section className="auto-check">
      <h4>{title}</h4>
      {showRecommendation && RECOMMENDATIONS[autoCheck.result] && (
        <p className={`auto-check-recommendation ${autoCheck.result}`}>
          System recommendation: <strong>{RECOMMENDATIONS[autoCheck.result]}</strong>
          <span>Re-check the document before you decide.</span>
        </p>
      )}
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
