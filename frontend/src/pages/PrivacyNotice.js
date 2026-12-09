import { Link } from "react-router-dom";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import useGoBack from "../utils/useGoBack";
import logo from "../assets/logo.png";
import "./PrivacyNotice.css";

// What personal data VOLT collects, why, and who can see it, in line with
// the Data Privacy Act of 2012 (RA 10173). Keep it in step with the system:
// if a feature starts collecting or showing something new, update this.
function PrivacyNotice() {
  const goBack = useGoBack("/");

  return (
    <div className="privacy-page">
      <header className="privacy-header">
        <button type="button" className="privacy-back" onClick={goBack}>
          <ArrowLeft size={18} />
          Back
        </button>

        <Link to="/" className="privacy-brand">
          <img src={logo} alt="VOLT logo" />
          <span>VOLT</span>
        </Link>
      </header>

      <main className="privacy-card">
        <span className="privacy-eyebrow">
          <ShieldCheck size={14} />
          DATA PRIVACY
        </span>
        <h1>Privacy Notice</h1>
        <p className="privacy-updated">Last updated: December 10, 2026</p>

        <p>
          VOLT (Veruela Online Livestock Trade) is a livestock marketplace for Veruela, Agusan del Sur,
          used by farmers, buyers, and the Municipal Agriculture Office (MAO). This notice explains what
          personal information VOLT collects, why, who can see it, and your rights under the{" "}
          <strong>Data Privacy Act of 2012 (Republic Act No. 10173)</strong>.
        </p>

        <h2>What we collect</h2>
        <ul>
          <li>
            <strong>Account details:</strong> your name, email address, phone number, and role (farmer or
            buyer). Passwords are stored only in hashed form. If you sign in with Google, we receive your
            name and email from Google.
          </li>
          <li>
            <strong>Email verification record:</strong> when you register with your email, the time the
            6-digit code was sent to you, the ID the mail server gave that email, and the time you entered
            the code. The code itself is not kept.
          </li>
          <li>
            <strong>Farmer profile:</strong> your barangay, purok, and sitio or street, a map pin of your
            farm, a profile photo, and an optional description.
          </li>
          <li>
            <strong>Farmer verification documents:</strong> a valid government ID and a barangay
            certificate, submitted to verify your account, with your
            RSBSA number if you give it.
          </li>
          <li>
            <strong>Listings:</strong> photos, prices, animal details, the veterinary health certificate with its number, dates, and the veterinarian's name and PRC license number and, for cattle and carabao, the certificate of ownership / transfer
            attached to each livestock listing.
          </li>
          <li>
            <strong>Messages and deals:</strong> chat messages and attachments, offers, agreed prices,
            whether the sale is picked up or delivered, pickup or delivery dates and places (including a delivery address), any delivery fee, payment method, and weights recorded at pickup or delivery.
          </li>
          <li>
            <strong>MAO and admin staff:</strong> sign-in and sign-out times and the IP address used, for
            accountability.
          </li>
        </ul>
        <p>
          When a buyer turns on location to see the distance to a seller, that location is used only in
          the buyer's own browser. It is <strong>not</strong> sent to or stored by VOLT.
        </p>

        <h2>Why we collect it</h2>
        <ul>
          <li>To create and secure your account and let you sign in.</li>
          <li>
            To show MAO that each account was opened by a real person who received the code at that email
            address. In reports, email addresses are partly hidden (for example, ju***@gmail.com).
          </li>
          <li>
            To let MAO verify that farmers are real residents of Veruela and that livestock listings have a
            valid health certificate.
          </li>
          <li>
            To check submitted documents automatically on our own server: whether the same file or certificate
            number was already used, whether the veterinarian is on MAO's list, and whether the text in the document
            matches what you gave. For this we keep a digital fingerprint of each file and of the ID number; the
            text we read isn't kept. Documents that pass every check are approved automatically. A clear problem rejects the
            submission with a reason; you can then ask MAO staff to review it by submitting it again unchanged.
            MAO staff handle everything else and can review any automatic decision.
          </li>
          <li>To show listings to buyers and let buyers and farmers negotiate and complete deals.</li>
          <li>
            To let MAO monitor livestock trading and prepare reports, such as the number of farmers in each
            barangay.
          </li>
        </ul>

        <h2>Who can see it</h2>
        <ul>
          <li>
            <strong>Buyers</strong> see a farmer's name, profile photo, verification status, purok and
            barangay, an approximate farm location on the map (within about 500 m), description, and
            listings, including each listing's health certificate and its details. The exact farm pin and sitio or street
            are shown only to a buyer who has agreed on a deal with the farmer, for pickup. A farmer's
            phone number and email are not shown on listings or seller profiles.
          </li>
          <li>
            <strong>The other person in a deal</strong> sees the messages, offers, and terms you exchange
            with them.
          </li>
          <li>
            <strong>MAO staff and the system administrator</strong> can see account details, verification
            documents, listings, and transactions to carry out verification and monitoring.
          </li>
          <li>
            <strong>Government IDs and barangay certificates</strong> are kept in private storage. They can
            be opened only by MAO staff and the administrator, through links that expire after two hours.
          </li>
        </ul>
        <p>VOLT does not sell your personal information or share it with advertisers.</p>

        <h2>How long we keep it</h2>
        <p>
          Your information is kept while your account is active. Listings, deals, and messages are kept as
          records of livestock trading in Veruela for MAO monitoring. An account that has such records can
          be deactivated, so it can no longer be used, but those records stay in the system.
        </p>
        <p>
          The email verification record is deleted together with your account. If a code was sent but no
          account was made, the email address is removed from the record after 30 days.
        </p>

        <h2>Your rights</h2>
        <p>Under the Data Privacy Act, you have the right to:</p>
        <ul>
          <li>be informed about how your personal information is used;</li>
          <li>access your personal information;</li>
          <li>correct it, which you can do yourself from your profile;</li>
          <li>object to its processing, or ask for your account to be deactivated or deleted; and</li>
          <li>file a complaint with the National Privacy Commission.</li>
        </ul>

        <h2>Contact</h2>
        <p>
          For questions about your personal information, or to use any of these rights, contact the{" "}
          <strong>Municipal Agriculture Office of Veruela, Agusan del Sur</strong>.
        </p>
      </main>
    </div>
  );
}

export default PrivacyNotice;
