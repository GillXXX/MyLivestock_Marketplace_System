import { useCallback, useEffect, useState } from "react";

import {
  Search,
  Eye,
  CheckCircle,
  XCircle,
  FileText,
  ArrowLeft,
  ShieldCheck,
  AlertTriangle,
  Clock,
  X,
  Mail,
  Phone,
  MapPin,
  UserCircle,
} from "lucide-react";

import { useNavigate } from "react-router-dom";
import { printTable } from "../utils/printReport";
import useGoBack from "../utils/useGoBack";
import AdminStatCard from "../components/AdminStatCard";
import FarmerVerificationQueue from "../components/FarmerVerificationQueue";
import VeterinarianRegistry from "../components/VeterinarianRegistry";
import { AutoCheckBadge, suggestedRejectReason } from "../components/AutoCheckList";
import DocumentViewer from "../components/DocumentViewer";
import {
  DOCUMENT_TYPES,
  getDocumentRequirement,
  normalizeDocuments,
  getMissingDocuments,
  documentLabel,
  describeRequirement,
} from "../utils/livestockDocRequirements";
import { LIVESTOCK_TYPES, getProductIcon } from "../utils/productCatalog";
import { API_URL } from "../config";
import { formatVhcDate, today } from "../utils/vhc";
import "./AdminVerification.css";

// Quick picks for the most common problems; the reviewer can edit or
// write their own.
const REJECT_REASONS = [
  "Certificate is blurry or unreadable",
  "Wrong document uploaded",
  "Certificate is expired",
  "Proof of ownership is missing or doesn't match",
  "Details don't match the listing",
];

const isExpired = (listing) => Boolean(listing.vhc_expires_on) && listing.vhc_expires_on < today();

function AdminVerification() {
  const navigate = useNavigate();
  const goBack = useGoBack("/admin-dashboard");

  const currentUser = JSON.parse(localStorage.getItem("user") || "{}");
  const isStaff = currentUser.role === "mao_staff";

  const [documents, setDocuments] = useState([]);
  // The listing whose documents are open, and which one: { listing, index }.
  const [viewing, setViewing] = useState(null);
  const [stats, setStats] = useState({
    pending: 0,
    approved: 0,
    rejected: 0,
    total: 0,
  });

  const [searchText, setSearchText] = useState("");
  const [documentFilter, setDocumentFilter] = useState("All Document Types");
  const [statusFilter, setStatusFilter] = useState("All Status");
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [selectedFarmer, setSelectedFarmer] = useState(null);
  // The listing being rejected, and the reason the farmer will see.
  const [rejectTarget, setRejectTarget] = useState(null);
  const [rejectReason, setRejectReason] = useState("");
  const [rejecting, setRejecting] = useState(false);

  const fetchVerification = useCallback(async () => {
    try {
      const token = localStorage.getItem("token");

      if (!token) {
        navigate("/login");
        return;
      }

      const res = await fetch(`${API_URL}/api/admin/verification`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      const data = await res.json();

      if (!res.ok) {
        setMessage(data.message || "Failed to load verification records");
        setLoading(false);
        return;
      }

      setDocuments(data.documents);
      setStats(data.stats);
      setLoading(false);
    } catch (error) {
      setMessage("Cannot connect to backend server");
      setLoading(false);
    }
  }, [navigate]);

  useEffect(() => {
    fetchVerification();
  }, [fetchVerification]);

  const updateStatus = async (id, status, reason) => {
    try {
      const token = localStorage.getItem("token");

      const res = await fetch(
        `${API_URL}/api/admin/verification/${id}/status`,
        {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ status, reason }),
        }
      );

      const data = await res.json();

      if (!res.ok) {
        alert(data.message || "Failed to update verification status");
        return false;
      }

      fetchVerification();
      return true;
    } catch (error) {
      alert("Cannot connect to backend server");
      return false;
    }
  };

  const openReject = (doc) => {
    setRejectTarget(doc);
    setRejectReason(suggestedRejectReason(doc.auto_check));
  };

  const submitReject = async (e) => {
    e.preventDefault();
    if (!rejectReason.trim()) return;

    setRejecting(true);
    const ok = await updateStatus(rejectTarget.id, "Rejected", rejectReason.trim());
    setRejecting(false);
    if (ok) setRejectTarget(null);
  };

  // A live-animal listing that hasn't attached every required document
  // (an old listing with only the barangay certificate counts as missing).
  const isMissingDocuments = (doc) => getMissingDocuments(doc.livestock_type, doc.category, doc.documents).length > 0;

  const handleExport = () => {
    printTable("Document Verification Records", [
      { label: "Document ID", value: (d) => `DOC-${d.id}` },
      { label: "Farmer", value: (d) => d.farmer_name },
      { label: "Livestock", value: (d) => d.livestock_type },
      { label: "Document Type", value: (d) => getDocumentType(d.livestock_type, d.category) },
      {
        label: "Attached",
        value: (d) => normalizeDocuments(d.documents).map((x) => documentLabel(x.type)).join("; ") || "None",
      },
      {
        label: "Missing",
        value: (d) => getMissingDocuments(d.livestock_type, d.category, d.documents).map(documentLabel).join("; ") || "—",
      },
      { label: "Date Submitted", value: (d) => new Date(d.created_at).toLocaleDateString() },
      {
        label: "Status",
        value: (d) => (d.status === "Available" ? "Approved" : d.status === "Flagged" ? "Rejected" : d.status),
      },
    ], filteredDocuments);
  };

  const filteredDocuments = documents.filter((doc) => {
    const search = searchText.toLowerCase();
    const documentType = getDocumentType(doc.livestock_type, doc.category);

    const displayStatus =
      doc.status === "Available"
        ? "Approved"
        : doc.status === "Flagged"
        ? "Rejected"
        : doc.status;

    const matchesSearch =
      doc.farmer_name?.toLowerCase().includes(search) ||
      doc.livestock_type?.toLowerCase().includes(search) ||
      documentType.toLowerCase().includes(search) ||
      String(doc.id).includes(search);

    const matchesDocument =
      documentFilter === "All Document Types" || documentType === documentFilter;

    const matchesStatus =
      statusFilter === "All Status" || displayStatus === statusFilter;

    const matchesMissing = !onlyMissing || isMissingDocuments(doc);

    return matchesSearch && matchesDocument && matchesStatus && matchesMissing;
  });

  const missingCount = documents.filter(isMissingDocuments).length;

  if (loading) {
    return <h2 style={{ padding: "30px" }}>Loading verification records...</h2>;
  }

  if (message) {
    return <h2 style={{ padding: "30px", color: "red" }}>{message}</h2>;
  }

  return (
    <div className="verification-page">
      <header className="verification-topbar">
        <div className="top-left">
          <button type="button" className="back-btn" onClick={goBack} aria-label="Go back">
            <ArrowLeft size={20} />
          </button>

          <div>
            <span>MAO Document Control</span>
            <h1>Document Verification</h1>
            <p>
              Review the veterinary health certificate on every livestock listing, and
              the certificate of ownership / transfer for cattle and carabao. Farm
              products may attach optional documents.
            </p>
          </div>
        </div>

        <button className="export-btn" type="button" onClick={handleExport}>
          <FileText size={18} />
          Export Records
        </button>
      </header>

      <section className="verification-kpis">
        <AdminStatCard
          icon={<Clock />}
          value={stats.pending}
          label="Pending Review"
          accent="amber"
        />

        <AdminStatCard
          icon={<CheckCircle />}
          value={stats.approved}
          label="Approved Documents"
          accent="green"
        />

        <AdminStatCard
          icon={<AlertTriangle />}
          value={stats.rejected}
          label="Rejected / Flagged"
          accent="red"
        />

        <AdminStatCard
          icon={<ShieldCheck />}
          value={stats.total}
          label="Total Submissions"
          accent="blue"
        />
      </section>

      <FarmerVerificationQueue />

      <section className="verification-panel">
        <div className="panel-header">
          <div>
            <h3>Verification Queue</h3>
            <p>Process submitted livestock documents before transaction confirmation.</p>
          </div>
        </div>

        <div className="verification-toolbar">
          <div className="verification-search">
            <Search size={18} />

            <input
              placeholder="Search farmer, livestock, document, or file name..."
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
            />
          </div>

          <select
            value={documentFilter}
            onChange={(e) => setDocumentFilter(e.target.value)}
          >
            <option>All Document Types</option>
            <option>{describeRequirement("Goat")}</option>
            <option>{describeRequirement("Cattle")}</option>
          <option>{OPTIONAL_DOCUMENT_LABEL}</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option>All Status</option>
            <option>Pending</option>
            <option>Approved</option>
            <option>Rejected</option>
          </select>
        </div>

        {/* Phone-only quick filter: jump straight to the rows that need
            action (live-animal listings without their certificate). */}
        {(missingCount > 0 || onlyMissing) && (
          <button
            type="button"
            className={`missing-doc-chip ${onlyMissing ? "active" : ""}`}
            onClick={() => setOnlyMissing((prev) => !prev)}
            aria-pressed={onlyMissing}
          >
            <AlertTriangle size={14} />
            Incomplete documents
            <span className="missing-doc-chip-count">{missingCount}</span>
            {onlyMissing && <X size={14} className="missing-doc-chip-clear" />}
          </button>
        )}

        <div className="table-responsive">
          <table className="verification-table">
            <thead>
              <tr>
                <th>Document ID</th>
                <th>Farmer</th>
                <th>Livestock</th>
                <th>Document Type</th>
                <th>File</th>
                <th>Date Submitted</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>

            <tbody>
              {filteredDocuments.length === 0 ? (
                <tr>
                  <td colSpan="8">No verification records found.</td>
                </tr>
              ) : (
                filteredDocuments.map((doc) => {
                  const documentType = getDocumentType(doc.livestock_type, doc.category);
                  const attached = normalizeDocuments(doc.documents);
                  const missing = getMissingDocuments(doc.livestock_type, doc.category, doc.documents);
                  const requirement = getDocumentRequirement(doc.livestock_type, doc.category);
                  const displayStatus =
                    doc.status === "Available"
                      ? "Approved"
                      : doc.status === "Flagged"
                      ? "Rejected"
                      : doc.status;

                  return (
                    <tr key={doc.id}>
                      <td>
                        <strong>DOC-{doc.id}</strong>
                      </td>

                      <td>
                        <button
                          type="button"
                          className="farmer-cell farmer-cell-link"
                          onClick={() => setSelectedFarmer(doc)}
                        >
                          {doc.farmer_profile_image ? (
                            <img
                              className="avatar"
                              src={getAvatarUrl(doc.farmer_profile_image)}
                              alt={doc.farmer_name}
                            />
                          ) : (
                            <div className="avatar">{doc.farmer_name.charAt(0)}</div>
                          )}

                          <div>
                            <strong>{doc.farmer_name}</strong>
                            <p>Registered Farmer</p>
                            {/* Phone-only: surfaces the "0/1 required" warning
                                right under the name */}
                            {isMissingDocuments(doc) && (
                              <span className="missing-doc-badge">
                                <span className="missing-doc-dot" />
                                Certificate not submitted
                              </span>
                            )}
                          </div>
                        </button>
                      </td>

                      <td>
                        <span className="livestock-pill">{doc.livestock_type}</span>
                      </td>

                      <td>{documentType}</td>

                      <td>
                        <ul className="doc-checklist">
                          {attached.map((file, fileIndex) => (
                            <li key={`${file.type}-${fileIndex}`} className={DOCUMENT_TYPES[file.type]?.legacy ? "legacy" : "present"}>
                              <FileText size={15} />
                              <button
                                type="button"
                                className="doc-checklist-open"
                                onClick={() => setViewing({ listing: doc, index: fileIndex })}
                              >
                                {documentLabel(file.type)}
                              </button>
                              {DOCUMENT_TYPES[file.type]?.legacy && <small>old requirement</small>}
                            </li>
                          ))}
                          {missing.map((type) => (
                            <li key={type} className="missing">
                              <XCircle size={15} />
                              <span>{documentLabel(type)}</span>
                              <small>missing</small>
                            </li>
                          ))}
                          {isExpired(doc) && (
                            <li className="missing">
                              <XCircle size={15} />
                              <span>VHC expired {formatVhcDate(doc.vhc_expires_on)}</span>
                            </li>
                          )}
                          {attached.length === 0 && missing.length === 0 && (
                            <li className="none">
                              <FileText size={15} />
                              <span>No file uploaded</span>
                            </li>
                          )}
                        </ul>

                        {requirement && (
                          <span className={`doc-completeness ${missing.length === 0 ? "complete" : "incomplete"}`}>
                            {requirement.documents.length - missing.length}/{requirement.documents.length} required
                          </span>
                        )}
                      </td>

                      <td>{new Date(doc.created_at).toLocaleDateString()}</td>

                      <td>
                        <span className={`doc-status ${displayStatus.toLowerCase()}`}>
                          {displayStatus}
                        </span>
                        <AutoCheckBadge autoCheck={doc.auto_check} />
                        {displayStatus === "Rejected" && doc.review_note && (
                          <small className="doc-review-note" title={doc.review_note}>
                            {doc.review_note}
                          </small>
                        )}
                      </td>

                      <td>
                        <div className="verification-actions">
                          {attached.length > 0 && (
                            <button
                              className="neutral"
                              title="View Document"
                              type="button"
                              onClick={() => setViewing({ listing: doc, index: 0 })}
                            >
                              <Eye size={17} />
                            </button>
                          )}

                          <button
                            className="approve"
                            title="Approve Document"
                            type="button"
                            onClick={() => updateStatus(doc.id, "Available")}
                          >
                            <CheckCircle size={17} />
                          </button>

                          <button
                            className="danger"
                            title="Reject Document"
                            type="button"
                            onClick={() => openReject(doc)}
                          >
                            <XCircle size={17} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      <VeterinarianRegistry />

      <section className="verification-guide">
        <div className="verification-guide-header">
          <div>
            <h3>Livestock Verification Requirements</h3>
            <p>
              Standard documentation MAO expects for each livestock category
              before verification can be approved.
            </p>
          </div>

          <span className="guide-count-pill">
            <ShieldCheck size={14} />
            {VERIFICATION_REQUIREMENTS.length} categories
          </span>
        </div>

        <div className="guide-grid">
          {VERIFICATION_REQUIREMENTS.map((req) => (
            <GuideCard key={req.type} {...req} />
          ))}
        </div>

        {/* Phone-only: every animal type has the same rule, so one line
            replaces the grid there. Built from the shared requirement so it
            can't drift from what's enforced. */}
        <div className="guide-phone-note">
          <span className="guide-phone-note-title">
            <ShieldCheck size={14} />
            Document Requirements
          </span>

          <dl>
            <div>
              <dt>All livestock</dt>
              <dd>
                {documentLabel("vet_health")}
                <span className="req-tag required">Required</span>
              </dd>
            </div>
            <div>
              <dt>Cattle, carabao, horse</dt>
              <dd>
                {documentLabel("ownership")}
                <span className="req-tag required">Required</span>
              </dd>
            </div>
            <div>
              <dt>Farm products</dt>
              <dd>
                Supporting documents
                <span className="req-tag optional">Optional</span>
              </dd>
            </div>
          </dl>
        </div>
      </section>

      {viewing && (
        <DocumentViewer
          title={`${viewing.listing.livestock_type} listing documents`}
          owner={viewing.listing.farmer_name}
          documents={normalizeDocuments(viewing.listing.documents).map((file) => ({
            label: documentLabel(file.type),
            url: file.url,
            issuer: DOCUMENT_TYPES[file.type].issuer,
          }))}
          startIndex={viewing.index}
          autoCheck={viewing.listing.auto_check}
          status={
            viewing.listing.status === "Available"
              ? "Approved"
              : viewing.listing.status === "Flagged"
              ? "Rejected"
              : viewing.listing.status
          }
          note={
            isMissingDocuments(viewing.listing)
              ? `Missing: ${getMissingDocuments(
                  viewing.listing.livestock_type,
                  viewing.listing.category,
                  viewing.listing.documents
                )
                  .map(documentLabel)
                  .join(", ")}`
              : isExpired(viewing.listing)
              ? `The health certificate expired on ${formatVhcDate(viewing.listing.vhc_expires_on)}.`
              : null
          }
          details={[
            { label: "Record", value: `DOC-${viewing.listing.id}` },
            { label: "Listing", value: viewing.listing.livestock_type },
            { label: "Submitted", value: new Date(viewing.listing.created_at).toLocaleDateString() },
            // As typed by the farmer, to compare with the scanned certificate.
            { label: "VHC number", value: viewing.listing.vhc_number },
            { label: "VHC veterinarian", value: viewing.listing.vhc_vet_name },
            { label: "VHC PRC license", value: viewing.listing.vhc_prc_license },
            { label: "VHC animals covered", value: viewing.listing.vhc_head_count },
            { label: "Animals offered", value: viewing.listing.vhc_head_count && viewing.listing.quantity },
            { label: "VHC issued", value: formatVhcDate(viewing.listing.vhc_issued_on) },
            {
              label: "VHC expires",
              value:
                viewing.listing.vhc_expires_on &&
                `${formatVhcDate(viewing.listing.vhc_expires_on)}${isExpired(viewing.listing) ? " (EXPIRED)" : ""}`,
            },
          ]}
          actions={[
            { label: "Approve", icon: CheckCircle, onClick: () => updateStatus(viewing.listing.id, "Available") },
            { label: "Reject", icon: XCircle, tone: "danger", onClick: () => openReject(viewing.listing) },
          ]}
          onClose={() => setViewing(null)}
        />
      )}

      {rejectTarget && (
        <div className="doc-modal-overlay" onClick={() => !rejecting && setRejectTarget(null)}>
          <form className="doc-modal reject-modal" onClick={(e) => e.stopPropagation()} onSubmit={submitReject}>
            <button
              className="doc-modal-close"
              type="button"
              aria-label="Close"
              onClick={() => setRejectTarget(null)}
              disabled={rejecting}
            >
              <X size={18} />
            </button>

            <h3>Reject document</h3>
            <p className="reject-modal-subtitle">
              {rejectTarget.livestock_type} listing by {rejectTarget.farmer_name}. The farmer sees this reason
              and can fix the listing and resubmit it.
            </p>

            <div className="reject-reason-chips">
              {REJECT_REASONS.map((reason) => (
                <button
                  key={reason}
                  type="button"
                  className={rejectReason === reason ? "active" : ""}
                  onClick={() => setRejectReason(reason)}
                >
                  {reason}
                </button>
              ))}
            </div>

            <label className="reject-reason-label" htmlFor="reject-reason">
              Reason
            </label>
            <textarea
              id="reject-reason"
              rows={3}
              maxLength={500}
              placeholder="Explain what's wrong and what the farmer should do"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              required
              autoFocus
            />

            <div className="reject-modal-actions">
              <button type="button" className="reject-cancel" onClick={() => setRejectTarget(null)} disabled={rejecting}>
                Cancel
              </button>
              <button type="submit" className="reject-confirm" disabled={rejecting || !rejectReason.trim()}>
                <XCircle size={16} />
                {rejecting ? "Rejecting..." : "Reject document"}
              </button>
            </div>
          </form>
        </div>
      )}

      {selectedFarmer && (
        <div className="doc-modal-overlay" onClick={() => setSelectedFarmer(null)}>
          <div className="doc-modal" onClick={(e) => e.stopPropagation()}>
            <button
              className="doc-modal-close"
              type="button"
              onClick={() => setSelectedFarmer(null)}
            >
              <X size={20} />
            </button>

            <div className="doc-modal-head">
              {selectedFarmer.farmer_profile_image ? (
                <img
                  className="doc-modal-avatar-img"
                  src={getAvatarUrl(selectedFarmer.farmer_profile_image)}
                  alt={selectedFarmer.farmer_name}
                />
              ) : (
                <span className="doc-modal-avatar">{initials(selectedFarmer.farmer_name)}</span>
              )}

              <div>
                <h3>{selectedFarmer.farmer_name}</h3>
                <span
                  className={`doc-modal-pill ${
                    selectedFarmer.farmer_is_verified ? "verified" : "pending"
                  }`}
                >
                  {selectedFarmer.farmer_is_verified ? "Verified Farmer" : "Unverified Farmer"}
                </span>
              </div>
            </div>

            <div className="doc-modal-info">
              <div>
                <Mail size={16} />
                <span>{selectedFarmer.farmer_email || "No email on file"}</span>
              </div>
              <div>
                <Phone size={16} />
                <span>{selectedFarmer.farmer_phone || "No phone on file"}</span>
              </div>
              <div>
                <MapPin size={16} />
                <span>
                  {selectedFarmer.farmer_farm_location ||
                    selectedFarmer.farmer_location ||
                    "No location on file"}
                </span>
              </div>
              <div>
                <Clock size={16} />
                <span>
                  Member since{" "}
                  {selectedFarmer.farmer_joined_at
                    ? new Date(selectedFarmer.farmer_joined_at).toLocaleDateString()
                    : "Unknown"}
                </span>
              </div>
            </div>

            <div className="doc-modal-listing">
              <h4>Document under review</h4>
              <div className="doc-modal-listing-row">
                <span className="doc-modal-tag">{selectedFarmer.livestock_type}</span>
                <span
                  className={
                    selectedFarmer.status === "Available"
                      ? "doc-modal-badge approved"
                      : selectedFarmer.status === "Pending"
                      ? "doc-modal-badge pending"
                      : "doc-modal-badge flagged"
                  }
                >
                  <span className="doc-modal-badge-dot"></span>
                  {selectedFarmer.status === "Available"
                    ? "Approved"
                    : selectedFarmer.status === "Flagged"
                    ? "Rejected"
                    : selectedFarmer.status}
                </span>
              </div>
              <p>{getDocumentType(selectedFarmer.livestock_type, selectedFarmer.category)}</p>
            </div>

            {!isStaff && (
              <button
                className="doc-modal-view-all"
                type="button"
                onClick={() => navigate("/admin-users")}
              >
                <UserCircle size={16} /> View Full Profile in User Management
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// Only live animals have a required document; farm products don't, so
// they have no guide card.
const GUIDE_PRESENTATION = LIVESTOCK_TYPES.map((type, index) => ({
  type,
  icon: getProductIcon(type),
  accent: index % 2 === 0 ? "amber" : "green",
}));

const OPTIONAL_DOCUMENT_LABEL = "Optional (farm product)";

// Doc lists/logic come from the shared requirement config (also enforced
// server-side at listing submission) so this guide can't drift from what's
// actually required.
const VERIFICATION_REQUIREMENTS = GUIDE_PRESENTATION.map((item) => ({
  ...item,
  ...getDocumentRequirement(item.type),
}));

function getAvatarUrl(image) {
  if (!image) return null;
  return image.startsWith("http") ? image : `${API_URL}${image}`;
}

function initials(name) {
  if (!name) return "?";
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join("");
}

function getDocumentType(type, category) {
  return describeRequirement(type, category) || OPTIONAL_DOCUMENT_LABEL;
}

function GuideCard({ icon: Icon, accent, type, documents }) {
  return (
    <div className={`guide-card accent-${accent}`}>
      <div className="guide-card-top">
        <div className="guide-card-icon">
          <Icon size={20} strokeWidth={2.25} />
        </div>
        <span className="guide-logic-pill">{documents.length > 1 ? "Requires both" : "Required"}</span>
      </div>

      <strong>{type}</strong>

      <ul className="guide-doc-list">
        {documents.map((key) => (
          <li key={key}>
            <FileText size={13} />
            <span>
              {documentLabel(key)}
              <small>{DOCUMENT_TYPES[key].issuer}</small>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default AdminVerification;