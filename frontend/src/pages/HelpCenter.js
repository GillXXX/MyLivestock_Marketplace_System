import { useEffect, useMemo, useState } from "react";
import { BookOpen, Download, Lightbulb, ListOrdered, MapPin, Printer, Search, X, ZoomIn } from "lucide-react";
import manuals from "../data/userManuals.json";
import "./HelpCenter.css";

// The in-app user manual. Same content as the downloadable PDF — both come
// from src/data/userManuals.json; the annotated screenshots and PDFs in
// public/user-manual are produced by scripts/user-manual (npm run manual).
// manualKey picks the manual (farmer / buyer / admin); within the admin
// manual, MAO staff get the edition without administrator-only sections.

const ASSET_BASE = `${process.env.PUBLIC_URL || ""}/user-manual`;
const DOC = manuals.document || {};

// **bold** and *italic* in the manual text.
function RichText({ text }) {
  const parts = String(text).split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**")) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) return <em key={i}>{part.slice(1, -1)}</em>;
    return part;
  });
}

const plain = (text) => String(text || "").replace(/\*/g, "").toLowerCase();

function currentRole() {
  try {
    return JSON.parse(localStorage.getItem("user") || "{}").role || "";
  } catch {
    return "";
  }
}

// Every piece of text in a section, for the search box.
function sectionText(section) {
  const blockText = (b) => {
    switch (b.type) {
      case "list":
        return b.items;
      case "table":
        return [...b.head, ...b.rows.flat()];
      case "flow":
        return b.steps.flatMap((s) => [s.who, s.title, s.text]);
      case "faq":
        return b.items.flatMap((f) => [f.q, f.a]);
      default:
        return [b.text || ""];
    }
  };
  return [
    section.title,
    section.summary,
    section.where,
    ...(section.tips || []),
    ...(section.blocks || []).flatMap(blockText),
    ...(section.figures || []).flatMap((f) => [f.caption, ...f.steps.map((s) => s.text)]),
  ]
    .map(plain)
    .join(" ");
}

function Legend() {
  return (
    <p className="help-legend">
      In every picture, a <span className="help-legend-box" /> highlighted box with a{" "}
      <span className="help-legend-badge">1</span> numbered badge and a short label points to the part you will
      use. The steps below the picture use the same numbers, in the order you will use them.
    </p>
  );
}

function List({ items }) {
  return (
    <ul className="help-bullets">
      {items.map((item, i) => (
        <li key={i}>
          <RichText text={item} />
        </li>
      ))}
    </ul>
  );
}

function Block({ block, account, role }) {
  switch (block.type) {
    case "h":
      return <h3 className="help-subhead">{block.text}</h3>;
    case "p":
      return (
        <p className="help-para">
          <RichText text={block.text} />
        </p>
      );
    case "list":
      return <List items={block.items} />;
    case "legend":
      return <Legend />;
    case "table":
      return (
        <div className="help-table-wrap">
          <table className="help-table">
            <thead>
              <tr>
                {block.head.map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, i) => (
                <tr key={i}>
                  {row.map((cell, j) => (
                    <td key={j} data-label={block.head[j]}>
                      <RichText text={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "flow":
      return (
        <ol className="help-flow">
          {block.steps.map((step, i) => (
            <li key={i}>
              <span className="help-flow-num">{i + 1}</span>
              <div>
                <span className="help-flow-who">{step.who}</span>
                <strong>{step.title}</strong>
                <p>
                  <RichText text={step.text} />
                </p>
              </div>
            </li>
          ))}
        </ol>
      );
    case "faq":
      return (
        <div className="help-faq">
          {block.items.map((item, i) => (
            <details key={i}>
              <summary>
                <RichText text={item.q} />
              </summary>
              <p>
                <RichText text={item.a} />
              </p>
            </details>
          ))}
        </div>
      );
    case "account":
      if (!account) return null;
      return (
        <div className="help-account">
          <p className="help-account-title">Your account: {role}</p>
          <p className="help-account-label">Who uses it</p>
          <p>
            <RichText text={account.who} />
          </p>
          <p className="help-account-label">What this account can do</p>
          <List items={account.can} />
          <p className="help-account-label">Where to find it in the menu</p>
          <List items={account.where} />
        </div>
      );
    default:
      return null;
  }
}

// editionKey picks an edition outright (the public manual page); otherwise
// the signed-in user's role does.
function HelpCenter({ manualKey, editionKey }) {
  const manual = manuals.manuals[manualKey];
  const userRole = editionKey || currentRole();
  const edition = manual.editions.find((e) => e.key === userRole) || manual.editions[0];
  const role = edition.title.replace(/\s*Guide$/i, "");
  const account = edition.account || manual.account;

  const sections = useMemo(
    () => manual.sections.filter((s) => !(edition.hide || []).includes(s.id)),
    [manual, edition]
  );

  // Figures are numbered through the whole manual, like the PDF.
  const figureNumbers = useMemo(() => {
    const map = {};
    let n = 0;
    sections.forEach((s) =>
      (s.figures || []).forEach((f) => {
        n += 1;
        map[`${s.id}/${f.id}`] = n;
      })
    );
    return map;
  }, [sections]);

  const [query, setQuery] = useState("");
  const [zoomed, setZoomed] = useState(null);
  const [showBack, setShowBack] = useState(false);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sections;
    return sections.filter((section) => sectionText(section).includes(q));
  }, [query, sections]);

  // The scroll container may be the page or the portal's main area.
  useEffect(() => {
    const onScroll = () => {
      const contents = document.getElementById("help-contents");
      if (contents) setShowBack(contents.getBoundingClientRect().bottom < 0);
    };
    window.addEventListener("scroll", onScroll, true);
    return () => window.removeEventListener("scroll", onScroll, true);
  }, []);

  useEffect(() => {
    if (!zoomed) return undefined;
    const onKey = (e) => e.key === "Escape" && setZoomed(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomed]);

  // The PDF is fetched by the page and handed over as a blob instead of a
  // plain link. A plain link makes the browser's download manager fetch it
  // again on its own, which fails ("Can't download") wherever the page's
  // certificate was only accepted by hand — the self-signed dev HTTPS,
  // especially on phones. Falls back to opening the file directly.
  const [pdfBusy, setPdfBusy] = useState("");
  const loadPdf = async () => {
    const res = await fetch(pdfUrl);
    if (!res.ok) throw new Error(`PDF request failed (${res.status})`);
    return URL.createObjectURL(await res.blob());
  };

  const downloadPdf = async (e) => {
    e.preventDefault();
    setPdfBusy("download");
    try {
      const url = await loadPdf();
      const a = document.createElement("a");
      a.href = url;
      a.download = edition.pdf;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      window.location.href = pdfUrl;
    } finally {
      setPdfBusy("");
    }
  };

  const printPdf = async (e) => {
    e.preventDefault();
    // Open the tab now, while the click still counts, or popup blockers stop it.
    const tab = window.open("", "_blank");
    setPdfBusy("print");
    try {
      const url = await loadPdf();
      if (tab) tab.location.href = url;
      else window.location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 10 * 60000);
    } catch {
      if (tab) tab.location.href = pdfUrl;
      else window.location.href = pdfUrl;
    } finally {
      setPdfBusy("");
    }
  };

  const jumpTo = (id) => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const sectionNumber = (id) => sections.findIndex((s) => s.id === id) + 1;
  const pdfUrl = `${ASSET_BASE}/${edition.pdf}`;
  const half = Math.ceil(visible.length / 2);

  return (
    <div className="help-page">
      <header className="help-hero">
        <div className="help-hero-copy">
          <p className="help-eyebrow">
            <BookOpen size={15} /> Help Center · User Manual
          </p>
          <h1>VOLT {edition.title}</h1>
          <p>{edition.intro || manual.intro}</p>
          <p className="help-hero-meta">
            {DOC.system} · Version {DOC.version || manuals.version}
            {DOC.date ? ` · ${DOC.date}` : ""}
          </p>
        </div>
        <div className="help-hero-actions">
          <a
            className="help-download-btn"
            href={pdfUrl}
            download={edition.pdf}
            onClick={downloadPdf}
            aria-busy={pdfBusy === "download"}
          >
            <Download size={18} />
            <span>
              {pdfBusy === "download" ? "Preparing PDF..." : "Download PDF"}
              <small>Printable copy of this manual</small>
            </span>
          </a>
          <a
            className="help-print-btn"
            href={pdfUrl}
            target="_blank"
            rel="noreferrer"
            onClick={printPdf}
            aria-busy={pdfBusy === "print"}
          >
            <Printer size={16} /> {pdfBusy === "print" ? "Opening..." : "Print manual"}
          </a>
        </div>
      </header>

      <div className="help-body">
        <nav id="help-contents" className="help-contents" aria-label="Manual contents">
          <div className="help-contents-head">
            <h2>Contents</h2>
            <label className="help-search">
              <Search size={16} />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search the manual..."
                aria-label="Search the manual"
              />
              {query && (
                <button type="button" onClick={() => setQuery("")} aria-label="Clear search">
                  <X size={14} />
                </button>
              )}
            </label>
          </div>

          {visible.length > 0 ? (
            <div className="help-contents-cols">
              {[visible.slice(0, half), visible.slice(half)].map((col, c) => (
                <ol key={c}>
                  {col.map((section) => (
                    <li key={section.id}>
                      <span className="help-contents-n">{sectionNumber(section.id)}.</span>
                      <button type="button" onClick={() => jumpTo(`help-${section.id}`)}>
                        {section.title}
                      </button>
                    </li>
                  ))}
                </ol>
              ))}
            </div>
          ) : (
            <div className="help-empty">
              <Search size={28} />
              <p>No help topics match “{query}”.</p>
              <button type="button" onClick={() => setQuery("")}>
                Show all topics
              </button>
            </div>
          )}
        </nav>

        {visible.map((section) => (
          <section key={section.id} id={`help-${section.id}`} className="help-section">
            <p className="help-section-kicker">Section {sectionNumber(section.id)}</p>
            <h2>
              {sectionNumber(section.id)}. {section.title}
            </h2>
            <p className="help-section-summary">
              <RichText text={section.summary} />
            </p>
            {section.where && (
              <p className="help-where">
                <MapPin size={15} />
                <span>
                  <strong>Where to find it:</strong> <RichText text={section.where} />
                </span>
              </p>
            )}

            {(section.blocks || []).map((block, i) => (
              <Block key={i} block={block} account={account} role={role} />
            ))}

            {(section.figures || []).map((figure) => {
              const n = figureNumbers[`${section.id}/${figure.id}`];
              return (
                <figure key={figure.id} className={`help-figure${figure.phone ? " phone" : ""}`}>
                  <button
                    type="button"
                    className="help-shot"
                    onClick={() => setZoomed(figure)}
                    aria-label={`Enlarge Figure ${n}`}
                  >
                    <img
                      src={`${ASSET_BASE}/screens/${figure.id}.jpg`}
                      alt={`Figure ${n}: ${plain(figure.caption) || section.title}`}
                      loading="lazy"
                    />
                    <span className="help-shot-zoom">
                      <ZoomIn size={16} /> Click to enlarge
                    </span>
                  </button>
                  <figcaption>
                    <strong>Figure {n}.</strong> <RichText text={figure.caption || `${section.title}.`} /> The
                    numbers match the steps below.
                  </figcaption>

                  <p className="help-steps-title">Steps</p>
                  <ol className="help-steps">
                    {figure.steps.map((step, i) => (
                      <li key={i} className={step.target ? "" : "plain"}>
                        <span className="help-step-num">{i + 1}</span>
                        <span>
                          <RichText text={step.text} />
                        </span>
                      </li>
                    ))}
                  </ol>
                </figure>
              );
            })}

            {(section.tips || []).length > 0 && (
              <div className="help-tips">
                <p>
                  <Lightbulb size={16} /> Good to know
                </p>
                <ul>
                  {section.tips.map((tip, i) => (
                    <li key={i}>
                      <RichText text={tip} />
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        ))}

        <footer className="help-footer">
          <p>
            {DOC.system} · User Manual ({edition.title}) · Version {DOC.version || manuals.version}
          </p>
          {DOC.developer && (
            <p>
              Designed and developed by {DOC.developer} for the {DOC.beneficiary}.
            </p>
          )}
          {DOC.sampleNote && <p>{DOC.sampleNote}</p>}
        </footer>
      </div>

      {showBack && (
        <button type="button" className="help-back-btn" onClick={() => jumpTo("help-contents")}>
          <ListOrdered size={18} /> Contents
        </button>
      )}

      {zoomed && (
        <div className="help-lightbox" onClick={() => setZoomed(null)} role="dialog" aria-modal="true">
          <button type="button" className="help-lightbox-close" aria-label="Close" onClick={() => setZoomed(null)}>
            <X size={22} />
          </button>
          <img
            src={`${ASSET_BASE}/screens/${zoomed.id}.jpg`}
            alt="Enlarged screenshot"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}

export default HelpCenter;
