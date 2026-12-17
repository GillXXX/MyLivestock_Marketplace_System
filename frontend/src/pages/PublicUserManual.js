import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, BookCopy, Download, LogIn, Printer, ShieldCheck, ShoppingBag, Tractor, UserCog } from "lucide-react";
import HelpCenter from "./HelpCenter";
import logo from "../assets/logo.png";
import "./PublicUserManual.css";

// The complete user manual, open to everyone from the landing page footer
// (Help → User Manual), at /manual — no sign-in needed. ?guide= picks the account type.
const GUIDES = [
  { key: "farmer", label: "Farmer", icon: Tractor, manualKey: "farmer", editionKey: "farmer" },
  { key: "buyer", label: "Buyer", icon: ShoppingBag, manualKey: "buyer", editionKey: "buyer" },
  { key: "mao", label: "MAO Staff", icon: ShieldCheck, manualKey: "admin", editionKey: "mao_staff" },
  { key: "admin", label: "Administrator", icon: UserCog, manualKey: "admin", editionKey: "admin" },
];

// Every guide in one printable book, built by scripts/user-manual (npm run manual).
const ALL_USERS_PDF = "VOLT-User-Manual-All-Users.pdf";
const ALL_USERS_URL = `${process.env.PUBLIC_URL || ""}/user-manual/${ALL_USERS_PDF}`;

// Fetched and handed over as a blob, like the per-guide buttons in
// HelpCenter, so it also works where the certificate was accepted by hand.
function AllUsersManual() {
  const [busy, setBusy] = useState("");

  const loadPdf = async () => {
    const res = await fetch(ALL_USERS_URL);
    if (!res.ok) throw new Error(`PDF request failed (${res.status})`);
    return URL.createObjectURL(await res.blob());
  };

  const download = async (e) => {
    e.preventDefault();
    setBusy("download");
    try {
      const url = await loadPdf();
      const a = document.createElement("a");
      a.href = url;
      a.download = ALL_USERS_PDF;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      window.location.href = ALL_USERS_URL;
    } finally {
      setBusy("");
    }
  };

  const print = async (e) => {
    e.preventDefault();
    // Open the tab now, while the click still counts, or popup blockers stop it.
    const tab = window.open("", "_blank");
    setBusy("print");
    try {
      const url = await loadPdf();
      if (tab) tab.location.href = url;
      else window.location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 10 * 60000);
    } catch {
      if (tab) tab.location.href = ALL_USERS_URL;
      else window.location.href = ALL_USERS_URL;
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="public-manual-all">
      <BookCopy size={22} className="public-manual-all-icon" />
      <div className="public-manual-all-copy">
        <strong>All Users Manual</strong>
        <span>Farmer, Buyer, MAO Staff and Administrator guides in one printable book.</span>
      </div>
      <div className="public-manual-all-actions">
        <a href={ALL_USERS_URL} target="_blank" rel="noreferrer" onClick={print} aria-busy={busy === "print"}>
          <Printer size={16} /> {busy === "print" ? "Opening..." : "Print"}
        </a>
        <a
          href={ALL_USERS_URL}
          download={ALL_USERS_PDF}
          onClick={download}
          aria-busy={busy === "download"}
          className="secondary"
        >
          <Download size={16} /> {busy === "download" ? "Preparing..." : "Download PDF"}
        </a>
      </div>
    </div>
  );
}

function PublicUserManual() {
  const [params, setParams] = useSearchParams();
  const guide = GUIDES.find((g) => g.key === params.get("guide")) || GUIDES[0];

  useEffect(() => {
    document.title = `VOLT User Manual · ${guide.label} Guide`;
    window.scrollTo(0, 0);
  }, [guide]);

  return (
    <div className="public-manual">
      <header className="public-manual-bar">
        <Link to="/" className="public-manual-back">
          <ArrowLeft size={18} /> <span>Back to home</span>
        </Link>
        <Link to="/" className="public-manual-brand" aria-label="VOLT home">
          <img src={logo} alt="" />
          <span>VOLT</span>
        </Link>
        <Link to="/login" className="public-manual-signin">
          <LogIn size={16} /> Sign In
        </Link>
      </header>

      <div className="public-manual-picker">
        <p>Choose the guide for your account:</p>
        <div className="public-manual-tabs" role="tablist" aria-label="User manual guides">
          {GUIDES.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={guide.key === key}
              className={guide.key === key ? "active" : ""}
              onClick={() => setParams({ guide: key })}
            >
              <Icon size={17} /> {label}
            </button>
          ))}
        </div>
        <AllUsersManual />
      </div>

      {/* key remounts the manual so search and scroll start fresh per guide */}
      <HelpCenter key={guide.key} manualKey={guide.manualKey} editionKey={guide.editionKey} />
    </div>
  );
}

export default PublicUserManual;
