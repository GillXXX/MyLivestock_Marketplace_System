import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  IdCard,
  RotateCw,
  ShieldCheck,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import logo from "../assets/logo.png";
import { API_URL } from "../config";
import AutoCheckList from "./AutoCheckList";
import "./DocumentViewer.css";

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4;

// Private files come back as signed links on this server
// ("/private-files/..."); listing documents are full URLs.
const fileHref = (url) => (url && url.startsWith("/") ? `${API_URL}${url}` : url);

const isPdf = (url) => /\.pdf$/i.test(String(url || "").split(/[?#]/)[0]);

// Shows a farmer's submitted ID or certificates inside the app instead of
// as a bare picture or PDF in a new tab.
//   documents: [{ label, url, issuer? }]
//   details:   [{ label, value }] shown beside the document (blank ones are skipped)
//   actions:   [{ label, icon, tone, onClick }] e.g. Approve / Reject; each closes the viewer
function DocumentViewer({ title, owner, documents, startIndex = 0, details = [], status, note, autoCheck, actions = [], onClose }) {
  const [index, setIndex] = useState(Math.min(startIndex, documents.length - 1));
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [failed, setFailed] = useState(false);
  const dialogRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const total = documents.length;
  const doc = documents[index];
  const url = fileHref(doc?.url);
  const pdf = isPdf(url);

  const show = (next) => {
    setIndex((next + total) % total);
    setZoom(1);
    setRotation(0);
    setFailed(false);
  };

  // Keyboard, scroll lock, and focus: in on open, back where it was on close.
  useEffect(() => {
    const opener = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialogRef.current?.focus();

    return () => {
      document.body.style.overflow = overflow;
      opener?.focus?.();
    };
  }, []);

  const onKeyDown = (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onCloseRef.current();
    } else if (e.key === "ArrowRight" && total > 1) show(index + 1);
    else if (e.key === "ArrowLeft" && total > 1) show(index - 1);
    else if (e.key === "Tab") {
      const items = dialogRef.current.querySelectorAll("button:not([disabled]), a[href], iframe");
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  if (!doc) return null;

  const changeZoom = (step) => setZoom((z) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z + step)));
  const shownDetails = details.filter((d) => d.value);

  // Portalled to <body> so a page's own overflow or stacking can't clip it.
  // Clicks are stopped here so they don't also close a modal underneath.
  return createPortal(
    <div
      className="docviewer-overlay"
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="docviewer"
        role="dialog"
        aria-modal="true"
        aria-label={`${title}: ${doc.label}`}
        tabIndex={-1}
        ref={dialogRef}
        onKeyDown={onKeyDown}
      >
        <header className="docviewer-header">
          <img src={logo} alt="" />
          <div className="docviewer-heading">
            <span>{title}</span>
            <h2>{doc.label}</h2>
          </div>
          <a className="docviewer-icon-btn" href={url} download title="Download" aria-label="Download">
            <Download size={18} />
          </a>
          <button type="button" className="docviewer-icon-btn" onClick={onClose} title="Close" aria-label="Close">
            <X size={18} />
          </button>
        </header>

        <div className="docviewer-body">
          <div className="docviewer-main">
            <div className="docviewer-stage">
              {failed ? (
                <div className="docviewer-error" role="alert">
                  <AlertTriangle size={30} />
                  <strong>This file couldn't be opened</strong>
                  <p>The link may have expired or the file may have been removed. Reload the page and try again.</p>
                </div>
              ) : pdf ? (
                <iframe key={url} src={`${url}#toolbar=0&navpanes=0&view=FitH`} title={doc.label} />
              ) : (
                <div className="docviewer-scroll">
                  <img
                    key={url}
                    src={url}
                    alt={doc.label}
                    onError={() => setFailed(true)}
                    style={{
                      width: `${zoom * 100}%`,
                      height: `${zoom * 100}%`,
                      transform: `rotate(${rotation}deg)`,
                    }}
                  />
                </div>
              )}

              {total > 1 && (
                <>
                  <button
                    type="button"
                    className="docviewer-nav prev"
                    onClick={() => show(index - 1)}
                    aria-label="Previous document"
                  >
                    <ChevronLeft size={22} />
                  </button>
                  <button
                    type="button"
                    className="docviewer-nav next"
                    onClick={() => show(index + 1)}
                    aria-label="Next document"
                  >
                    <ChevronRight size={22} />
                  </button>
                </>
              )}
            </div>

            <div className="docviewer-toolbar">
              <span>
                Document {index + 1} of {total}
              </span>
              {!pdf && !failed && (
                <div>
                  <button type="button" onClick={() => changeZoom(-0.25)} disabled={zoom <= MIN_ZOOM} aria-label="Zoom out">
                    <ZoomOut size={17} />
                  </button>
                  <output>{Math.round(zoom * 100)}%</output>
                  <button type="button" onClick={() => changeZoom(0.25)} disabled={zoom >= MAX_ZOOM} aria-label="Zoom in">
                    <ZoomIn size={17} />
                  </button>
                  <button type="button" onClick={() => setRotation((r) => r + 90)} aria-label="Rotate">
                    <RotateCw size={17} />
                  </button>
                </div>
              )}
            </div>
          </div>

          <aside className="docviewer-side">
            <div className="docviewer-owner">
              <span className="docviewer-avatar">{(owner || "?").charAt(0).toUpperCase()}</span>
              <div>
                <strong>{owner}</strong>
                {status && <em className={`docviewer-status ${status.toLowerCase().replace(/\s+/g, "-")}`}>{status}</em>}
              </div>
            </div>

            {(shownDetails.length > 0 || doc.issuer) && (
              <dl className="docviewer-details">
                {doc.issuer && (
                  <div>
                    <dt>Issued by</dt>
                    <dd>{doc.issuer}</dd>
                  </div>
                )}
                {shownDetails.map((d) => (
                  <div key={d.label}>
                    <dt>{d.label}</dt>
                    <dd>{d.value}</dd>
                  </div>
                ))}
              </dl>
            )}

            <AutoCheckList autoCheck={autoCheck} showRecommendation />

            {note && (
              <p className="docviewer-note">
                <AlertTriangle size={15} />
                <span>{note}</span>
              </p>
            )}

            <h3>Documents</h3>
            <ul className="docviewer-list">
              {documents.map((item, i) => (
                <li key={`${item.label}-${i}`}>
                  <button type="button" aria-current={i === index} onClick={() => show(i)}>
                    {/\bID\b/.test(item.label) ? <IdCard size={18} /> : <FileText size={18} />}
                    <span>
                      <strong>{item.label}</strong>
                      <small>{isPdf(item.url) ? "PDF file" : "Photo"}</small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>

            {actions.length > 0 && (
              <div className="docviewer-actions">
                {actions.map(({ label, icon: Icon = ShieldCheck, tone, onClick }) => (
                  <button
                    key={label}
                    type="button"
                    className={tone}
                    onClick={() => {
                      onClose();
                      onClick();
                    }}
                  >
                    <Icon size={17} />
                    {label}
                  </button>
                ))}
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>,
    document.body
  );
}

export default DocumentViewer;
