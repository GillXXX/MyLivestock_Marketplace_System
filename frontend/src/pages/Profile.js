import AutoCheckList, { isAutoRejection } from "../components/AutoCheckList";
import { useState, useEffect, useRef } from "react";
import {
  Camera, Mail, Phone, MapPin, ShieldCheck, Pencil, Save,
  ArrowLeft, BadgeCheck, Calendar, Wallet, TrendingUp, User2, Lock,
  LocateFixed, X, Clock, UploadCloud, FileCheck2, AlertTriangle,
  CheckCircle2, Circle, ChevronRight,
} from "lucide-react";

import { Link } from "react-router-dom";
import LeafletMap from "../utils/LeafletMap";
import useGoBack from "../utils/useGoBack";
import {
  VERUELA_CENTER,
  VERUELA_BOUNDARY_GEOJSON,
  VERUELA_BARANGAYS,
  findBarangay,
  farmPinStatus,
  PUROK_OPTIONS,
} from "../utils/veruelaGeo";
import { API_URL, DEFAULT_AVATAR } from "../config";
import "./Profile.css";

const VERIFICATION_FILE_TYPES = ["image/jpeg", "image/png", "application/pdf"];
const VERIFICATION_MAX_BYTES = 8 * 1024 * 1024;

const VERIFICATION_DOCUMENTS = [
  { field: "government_id", label: "Valid Government ID", hint: "Philippine government ID only, not expired: National ID, driver's license, UMID, SSS, PhilHealth or passport. No school or company IDs." },
  { field: "barangay_certificate", label: "Barangay Certificate", hint: "From your barangay in Veruela, issued within the last 6 months." },
];

function Profile() {
  const goBack = useGoBack("/farmer-dashboard");
  const fileInputRef = useRef(null);
  const pickerMapRef = useRef(null);
  const [pinError, setPinError] = useState("");
  const [jumpBarangay, setJumpBarangay] = useState("");
  // The purok dropdown is on "Other" and the farmer types theirs.
  const [purokOther, setPurokOther] = useState(false);
  const [savedBarangay, setSavedBarangay] = useState("");
  const [locating, setLocating] = useState(false);
  const [loading, setLoading] = useState(true);
  const [isEditing, setIsEditing] = useState(false);
  const [selectedImage, setSelectedImage] = useState(null);

  const [profile, setProfile] = useState({
    full_name: "",
    email: "",
    phone: "",
    farm_location: "",
    farm_lat: null,
    farm_lng: null,
    barangay: "",
    purok: "",
    sitio: "",
    about: "",
    role: "",
    activeListings: 0,
    totalSales: 0,
    joinedYear: "",
    profile_image: "",
    is_verified: false,
    verification_status: "Not Submitted",
    verification_note: "",
  });

  // Account verification: the chosen files by field.
  const [verificationError, setVerificationError] = useState("");
  const [certified, setCertified] = useState(false);
  const [rsbsaNumber, setRsbsaNumber] = useState("");
  const [verificationFiles, setVerificationFiles] = useState({});
  const [submittingVerification, setSubmittingVerification] = useState(false);

  useEffect(() => {
    fetchProfile();
  }, []);

  const imageUrl = profile.profile_image
    ? profile.profile_image.startsWith("http")
      ? profile.profile_image
      : `${API_URL}${profile.profile_image}`
    : DEFAULT_AVATAR;

  const fetchProfile = async () => {
    try {
      const token = localStorage.getItem("token");

      const res = await fetch(`${API_URL}/api/farmer/profile`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      const data = await res.json();

      if (!res.ok) {
        alert(data.message);
        return;
      }

      setSavedBarangay(data.barangay || "");
      setProfile({ ...data, barangay: data.barangay || "", purok: data.purok || "", sitio: data.sitio || "" });
      setPurokOther(Boolean(data.purok) && !PUROK_OPTIONS.includes(data.purok));
      setRsbsaNumber(data.rsbsa_number || "");
      setLoading(false);
    } catch (error) {
      console.error(error);
      alert("Cannot connect to server");
    }
  };

  const handleChange = (e) => {
    setProfile({
      ...profile,
      [e.target.name]: e.target.value,
    });
  };

  const handlePinLocation = (lat, lng) => {
    const status = farmPinStatus(lat, lng);
    if (status === "outside") {
      setPinError("That spot is outside Veruela. Please pin a location within the municipality.");
      return;
    }
    // The mapped boundary leaves out part of Veruela, so a spot just beyond
    // it is kept and MAO confirms it.
    setPinError(
      status === "near" ? "This spot is just beyond Veruela's mapped boundary. It's saved, and MAO will confirm it." : ""
    );
    setProfile((prev) => ({ ...prev, farm_lat: lat, farm_lng: lng }));
  };

  const handleClearPin = () => {
    setPinError("");
    setProfile((prev) => ({ ...prev, farm_lat: null, farm_lng: null }));
  };

  // Picking the barangay also brings the map there, ready to pin the farm.
  const handleBarangayChange = (e) => {
    const name = e.target.value;
    setProfile((prev) => ({ ...prev, barangay: name }));

    const barangay = findBarangay(name);
    if (barangay && profile.farm_lat == null) {
      setJumpBarangay(name);
      pickerMapRef.current?.flyTo(barangay.lat, barangay.lng, 15);
    }
  };

  const handlePurokSelect = (e) => {
    const value = e.target.value;
    const isOther = value === "__other__";
    setPurokOther(isOther);
    setProfile((prev) => ({ ...prev, purok: isOther ? "" : value }));
  };

  const handleJumpToBarangay = (e) => {
    const name = e.target.value;
    setJumpBarangay(name);

    const barangay = findBarangay(name);
    if (barangay) {
      pickerMapRef.current?.flyTo(barangay.lat, barangay.lng, 15);
    }
  };

  const handleUseMyLocation = () => {
    if (!navigator.geolocation) {
      setPinError("Your browser doesn't support device location. Please pin manually.");
      return;
    }

    setLocating(true);
    setPinError("");

    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLocating(false);
        const { latitude, longitude } = position.coords;
        handlePinLocation(latitude, longitude);
        pickerMapRef.current?.flyTo(latitude, longitude, 17);
      },
      (error) => {
        setLocating(false);
        if (error.code === error.PERMISSION_DENIED) {
          setPinError(
            "Location permission denied. Allow location access, or pin your farm manually on the map."
          );
        } else {
          setPinError("Couldn't get your current location. Please pin manually on the map.");
        }
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleImageClick = () => {
    if (isEditing) {
      fileInputRef.current.click();
    }
  };

  const handleCancelEdit = () => {
    setIsEditing(false);
    setSelectedImage(null);
    setPinError("");
    fetchProfile();
  };

  const handleImageChange = (e) => {
    const file = e.target.files[0];

    if (!file) return;

    setSelectedImage(file);

    setProfile({
      ...profile,
      profile_image: URL.createObjectURL(file),
    });
  };

  const saveProfile = async () => {
    if (!profile.barangay || !profile.purok.trim()) {
      alert("Please choose your barangay and purok.");
      return;
    }

    try {
      const token = localStorage.getItem("token");

      const formData = new FormData();

      formData.append("full_name", profile.full_name || "");
      formData.append("phone", profile.phone || "");
      formData.append("barangay", profile.barangay || "");
      formData.append("purok", profile.purok || "");
      formData.append("sitio", profile.sitio || "");
      formData.append("farm_lat", profile.farm_lat ?? "");
      formData.append("farm_lng", profile.farm_lng ?? "");
      formData.append("about", profile.about || "");

      if (selectedImage) {
        formData.append("profile_image", selectedImage);
      }

      const res = await fetch(`${API_URL}/api/farmer/profile`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token}`,
        },
        body: formData,
      });

      const data = await res.json();

      if (!res.ok) {
        alert(data.message);
        return;
      }

      alert("Profile updated successfully!");
      setIsEditing(false);
      setSelectedImage(null);
      fetchProfile();
    } catch (error) {
      console.error(error);
      alert("Update failed");
    }
  };

  const chooseVerificationFile = (field, e) => {
    const chosen = e.target.files[0];
    e.target.value = "";
    if (!chosen) return;
    const error = !VERIFICATION_FILE_TYPES.includes(chosen.type)
      ? "Please choose a JPG, PNG, or PDF file"
      : chosen.size > VERIFICATION_MAX_BYTES
      ? "This file is too large. The maximum size is 8 MB."
      : "";
    setVerificationError(error);
    setVerificationFiles((prev) => ({ ...prev, [field]: error ? null : chosen }));
  };

  const submitVerificationDocument = async () => {
    if (!profile.barangay) {
      setVerificationError("Please set your barangay in your profile first.");
      return;
    }
    const missing = VERIFICATION_DOCUMENTS.filter(({ field }) => !verificationFiles[field]);
    if (missing.length) {
      setVerificationError(`Please attach: ${missing.map(({ label }) => label).join(", ")}`);
      return;
    }
    if (!certified) {
      setVerificationError("Please tick the confirmation below your documents.");
      return;
    }
    setVerificationError("");

    setSubmittingVerification(true);

    try {
      const token = localStorage.getItem("token");

      const formData = new FormData();
      formData.append("rsbsa_number", rsbsaNumber.trim());
      formData.append("certified", "1");
      VERIFICATION_DOCUMENTS.forEach(({ field }) => formData.append(field, verificationFiles[field]));

      const res = await fetch(`${API_URL}/api/farmer/verification`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
        },
        body: formData,
      });

      const data = await res.json();

      if (!res.ok) {
        setVerificationError(data.message || "Failed to submit verification");
        setSubmittingVerification(false);
        return;
      }

      alert(data.message);
      setVerificationFiles({});
      setCertified(false);
      setSubmittingVerification(false);
      fetchProfile();
    } catch (error) {
      alert("Cannot connect to backend server");
      setSubmittingVerification(false);
    }
  };

  if (loading) {
    return <div style={{ padding: "30px" }}>Loading profile...</div>;
  }

  const securityChecks = [
    { label: "Password protected", done: true },
    { label: "Account verified", done: profile.is_verified },
    { label: "Barangay and purok set", done: Boolean(profile.barangay && profile.purok) },
    { label: "Farm location pinned", done: profile.farm_lat != null },
  ];
  const securityDone = securityChecks.filter((check) => check.done).length;
  const securityPercent = Math.round((securityDone / securityChecks.length) * 100);

  return (
    <div className={`premium-profile-page farmer-profile-page ${isEditing ? "editing" : ""}`}>
      <div className="profile-page-header">
        <div className="header-left">
          <button type="button" className="back-btn" onClick={goBack} aria-label="Go back">
            <ArrowLeft size={20} />
          </button>

          <div>
            <span className="page-tag">ACCOUNT MANAGEMENT</span>
            <h1>Farmer Profile</h1>
            <p>Manage your livestock marketplace account professionally.</p>
          </div>
        </div>
      </div>

      <div className="profile-layout">
        <aside className="profile-sidebar">
          <div className="profile-cover"></div>

          <div className="profile-user">
            <div className="profile-image-wrapper">
              <img src={profile.profile_image?.startsWith("blob:") ? profile.profile_image : imageUrl} alt="profile" />

              <button
                type="button"
                className="camera-btn"
                onClick={handleImageClick}
              >
                <Camera size={16} />
              </button>

              <input
                type="file"
                accept="image/*"
                ref={fileInputRef}
                onChange={handleImageChange}
                style={{ display: "none" }}
              />
            </div>

            <div className="profile-user-info">
              <h2>{profile.full_name}</h2>

              <div className="verified-row">
                {profile.is_verified ? (
                  <span className="verified-badge">
                    <BadgeCheck size={15} />
                    Verified Farmer
                  </span>
                ) : (
                  <span
                    className={`verified-badge ${
                      profile.verification_status === "Rejected" ? "rejected" : "pending"
                    }`}
                  >
                    {profile.verification_status === "Rejected" ? (
                      <AlertTriangle size={15} />
                    ) : (
                      <Clock size={15} />
                    )}
                    {profile.verification_status === "Pending"
                      ? "Verification Pending"
                      : profile.verification_status === "Rejected"
                      ? "Verification Rejected"
                      : "Not Verified"}
                  </span>
                )}
              </div>

              <p>{profile.about || "Backyard livestock farmer registered in VOLT."}</p>
            </div>
          </div>

          <div className="profile-stats">
            <div className="stat-box tone-green">
              <span className="stat-icon"><TrendingUp size={20} /></span>
              <div>
                <h3>{profile.activeListings}</h3>
                <span>Active Listings</span>
              </div>
            </div>

            <div className="stat-box tone-gold">
              <span className="stat-icon"><Wallet size={20} /></span>
              <div>
                <h3>₱{Number(profile.totalSales).toLocaleString()}</h3>
                <span>Total Sales</span>
              </div>
            </div>

            <div className="stat-box tone-teal">
              <span className="stat-icon"><Calendar size={20} /></span>
              <div>
                <h3>{profile.joinedYear}</h3>
                <span>Joined Marketplace</span>
              </div>
            </div>
          </div>

          <div className="account-status-card">
            <div className="status-top">
              <div
                className="security-ring"
                style={{ "--security-pct": `${securityPercent * 3.6}deg` }}
              >
                <div className="security-ring-inner">
                  <ShieldCheck size={18} />
                </div>
              </div>

              <div>
                <h4>Account Security</h4>
                <p>
                  {securityDone === securityChecks.length
                    ? "Fully protected"
                    : `${securityDone} of ${securityChecks.length} safeguards active`}
                </p>
              </div>

              <span className="security-score">{securityPercent}%</span>
            </div>

            <ul className="security-checklist">
              {securityChecks.map((check) => (
                <li key={check.label} className={check.done ? "is-done" : "is-pending"}>
                  {check.done ? <CheckCircle2 size={14} /> : <Circle size={14} />}
                  {check.label}
                </li>
              ))}
            </ul>

            <Link to="/farmer-settings" className="security-cta">
              <Lock size={16} />
              Security Settings
              <ChevronRight size={15} className="security-cta-arrow" />
            </Link>
          </div>
        </aside>

        <main className="profile-main">
          <div className="profile-actions">
            {isEditing ? (
              <>
                <button className="cancel-btn" onClick={handleCancelEdit}>
                  <X size={18} />
                  Cancel
                </button>

                <button className="save-btn" onClick={saveProfile}>
                  <Save size={18} />
                  Save Changes
                </button>
              </>
            ) : (
              <button className="edit-btn" onClick={() => setIsEditing(true)}>
                <Pencil size={18} />
                Edit Profile
              </button>
            )}
          </div>

          <div className="profile-form-card">
            <div className="section-title">
              <User2 size={18} />
              <h3>Personal Information</h3>
            </div>

            <div className="profile-form-grid">
              <div className="form-group">
                <label>Full Name</label>
                <div className="input-wrapper">
                  <User2 size={18} />
                  <input
                    type="text"
                    name="full_name"
                    maxLength={100}
                    value={profile.full_name}
                    onChange={handleChange}
                    readOnly={!isEditing || Boolean(profile.is_verified) || profile.verification_status === "Pending"}
                  />
                </div>
              </div>

              <div className="form-group">
                <label>Email Address</label>
                <div className="input-wrapper">
                  <Mail size={18} />
                  <input type="email" value={profile.email} readOnly />
                </div>
              </div>

              <div className="form-group">
                <label>Phone Number</label>
                <div className="input-wrapper">
                  <Phone size={18} />
                  <input
                    type="text"
                    name="phone"
                    maxLength={30}
                    value={profile.phone}
                    onChange={handleChange}
                    readOnly={!isEditing}
                  />
                </div>
              </div>

              <div className="form-group">
                <label htmlFor="profile-location">Location (Barangay in Veruela)</label>
                <div className="input-wrapper">
                  <MapPin size={18} />
                  <select
                    id="profile-location"
                    name="barangay"
                    value={profile.barangay}
                    onChange={handleBarangayChange}
                    // The certificate being reviewed is for this barangay.
                    disabled={!isEditing || (profile.verification_status === "Pending" && Boolean(savedBarangay))}
                    required
                  >
                    <option value="">{isEditing ? "Choose your barangay" : "Not specified"}</option>
                    {VERUELA_BARANGAYS.map((barangay) => (
                      <option key={barangay.name} value={barangay.name}>
                        {barangay.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="form-group">
                <label>Purok</label>
                <div className="input-wrapper">
                  <MapPin size={18} />
                  <select
                    value={purokOther ? "__other__" : profile.purok}
                    onChange={handlePurokSelect}
                    disabled={!isEditing}
                    required
                  >
                    <option value="">{isEditing ? "Choose your purok" : "Not specified"}</option>
                    {PUROK_OPTIONS.map((purok) => (
                      <option key={purok} value={purok}>
                        {purok}
                      </option>
                    ))}
                    <option value="__other__">Other (type your own)</option>
                  </select>
                </div>
              </div>

              {purokOther && (
                <div className="form-group">
                  <label>Purok Name</label>
                  <div className="input-wrapper">
                    <MapPin size={18} />
                    <input
                      type="text"
                      name="purok"
                      maxLength={50}
                      placeholder="Example: Purok Malipayon"
                      value={profile.purok}
                      onChange={handleChange}
                      readOnly={!isEditing}
                    />
                  </div>
                </div>
              )}

              <div className="form-group">
                <label>Sitio / Street (optional)</label>
                <div className="input-wrapper">
                  <MapPin size={18} />
                  <input
                    type="text"
                    name="sitio"
                    maxLength={100}
                    value={profile.sitio}
                    onChange={handleChange}
                    readOnly={!isEditing}
                  />
                </div>
              </div>

              <div className="form-group full-width">
                <label className="map-pin-label">
                  <LocateFixed size={16} /> Exact Farm Location on Map
                  {isEditing && profile.farm_lat != null && (
                    <button
                      type="button"
                      className="clear-pin-btn"
                      onClick={handleClearPin}
                    >
                      <X size={13} /> Clear pin
                    </button>
                  )}
                </label>

                {isEditing ? (
                  <>
                    <p className="map-pin-hint">
                      For the most accurate pin, stand at your farm and tap "Use My
                      Current Location," or jump to your barangay and click your exact
                      spot. Switch to satellite view to recognize your land visually.
                    </p>

                    <div className="map-picker-toolbar">
                      <select
                        className="barangay-jump-select"
                        value={jumpBarangay}
                        onChange={handleJumpToBarangay}
                      >
                        <option value="">Jump to barangay...</option>
                        {VERUELA_BARANGAYS.map((barangay) => (
                          <option key={barangay.name} value={barangay.name}>
                            {barangay.name}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        className="use-location-btn"
                        onClick={handleUseMyLocation}
                        disabled={locating}
                      >
                        <LocateFixed size={16} />
                        {locating ? "Locating..." : "Use My Current Location"}
                      </button>
                    </div>

                    <LeafletMap
                      ref={pickerMapRef}
                      center={
                        profile.farm_lat != null
                          ? [Number(profile.farm_lat), Number(profile.farm_lng)]
                          : VERUELA_CENTER
                      }
                      zoom={profile.farm_lat != null ? 15 : 12}
                      height="280px"
                      onMapClick={handlePinLocation}
                      pickedPosition={
                        profile.farm_lat != null
                          ? [Number(profile.farm_lat), Number(profile.farm_lng)]
                          : null
                      }
                      boundary={VERUELA_BOUNDARY_GEOJSON}
                      barangayLabels={VERUELA_BARANGAYS}
                      layerToggle
                    />

                    {pinError && <p className="map-pin-error">{pinError}</p>}
                  </>
                ) : profile.farm_lat != null ? (
                  <LeafletMap
                    center={[Number(profile.farm_lat), Number(profile.farm_lng)]}
                    zoom={15}
                    height="220px"
                    boundary={VERUELA_BOUNDARY_GEOJSON}
                    markers={[
                      {
                        id: "farm",
                        lat: Number(profile.farm_lat),
                        lng: Number(profile.farm_lng),
                        color: "#b8842c",
                        shape: "pin",
                      },
                    ]}
                  />
                ) : (
                  <p className="map-pin-hint">
                    No exact location pinned yet. Click "Edit Profile" to pin your farm
                    on the map.
                  </p>
                )}
              </div>

              <div className="form-group full-width role-field">
                <label>Role</label>
                <div className="input-wrapper">
                  <ShieldCheck size={18} />
                  <input type="text" value={profile.role} readOnly />
                </div>
              </div>

              <div className="form-group full-width">
                <label>About Farmer</label>
                <textarea
                  rows="5"
                  name="about"
                  maxLength={1000}
                  value={profile.about || ""}
                  onChange={handleChange}
                  readOnly={!isEditing}
                />
              </div>
            </div>
          </div>

          {!profile.is_verified && (
            <div className="profile-form-card verification-card">
              <div className="section-title">
                <span className="section-icon-badge">
                  <ShieldCheck size={18} />
                </span>
                <div>
                  <h3>Account Verification</h3>
                  <p className="section-subtitle">
                    Verified accounts get a trust badge buyers can see on every listing.
                  </p>
                </div>
              </div>

              {profile.verification_status === "Pending" ? (
                <div className="verification-notice pending">
                  <Clock size={18} />
                  <div>
                    <strong>Awaiting MAO review</strong>
                    <p>Your documents were submitted and are being reviewed.</p>
                    <AutoCheckList autoCheck={profile.auto_check} />
                  </div>
                </div>
              ) : (
                <>
                  {profile.verification_status === "Rejected" && (
                    <div className="verification-notice rejected">
                      <AlertTriangle size={18} />
                      <div>
                        <strong>Your last submission was rejected</strong>
                        <p>{profile.verification_note || "Please review and resubmit your documents."}</p>
                        {isAutoRejection(profile.verification_note) && (
                          <p>Is this a mistake? Submit the same files again and MAO will review them.</p>
                        )}
                      </div>
                    </div>
                  )}

                  {profile.verification_status === "Rejected" && <AutoCheckList autoCheck={profile.auto_check} />}

                  <p className="map-pin-hint">
                    Farmer accounts are for people who sell animals or products they raise or grow
                    themselves. Upload clear, well-lit photos of the whole documents. The name on both must be
                    your account name, <strong>{profile.full_name}</strong>, and the certificate must be from
                    Barangay <strong>{profile.barangay || "(not set)"}</strong>.
                  </p>

                  <label className="seller-rsbsa">
                    RSBSA number <span>(Optional)</span>
                    <input
                      type="text"
                      maxLength={40}
                      placeholder="Registry System for Basic Sectors in Agriculture"
                      value={rsbsaNumber}
                      onChange={(e) => setRsbsaNumber(e.target.value)}
                    />
                  </label>

                  <div className="verification-upload-grid">
                    {VERIFICATION_DOCUMENTS.map(({ field, label, hint }) => {
                      const file = verificationFiles[field];
                      return (
                        <label key={field} className={`upload-dropzone ${file ? "has-file" : ""}`}>
                          {file ? <FileCheck2 size={22} /> : <UploadCloud size={22} />}
                          <strong>{label}</strong>
                          <span>{file ? file.name : "JPG, PNG or PDF, max 8 MB"}</span>
                          <small>{hint}</small>
                          <input
                            className="seller-file-input"
                            type="file"
                            accept={VERIFICATION_FILE_TYPES.join(",")}
                            onChange={(e) => chooseVerificationFile(field, e)}
                          />
                        </label>
                      );
                    })}
                  </div>

                  <label className="verification-certify">
                    <input type="checkbox" checked={certified} onChange={(e) => setCertified(e.target.checked)} />
                    <span>
                      These documents are mine and genuine. I agree that the system reads and compares them, and that
                      MAO may review them.
                    </span>
                  </label>

                  {verificationError && (
                    <p className="verification-error" role="alert">
                      {verificationError}
                    </p>
                  )}

                  <p className="verification-privacy-note">
                    Your documents are kept private. Only MAO staff and the system
                    administrator can open them, to verify your account.{" "}
                    <a href="/privacy" target="_blank" rel="noopener noreferrer">
                      Privacy Notice
                    </a>
                  </p>

                  <button
                    type="button"
                    className="save-btn"
                    onClick={submitVerificationDocument}
                    disabled={submittingVerification}
                  >
                    <Save size={18} />
                    {submittingVerification ? "Checking your documents..." : "Submit for Verification"}
                  </button>
                </>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

export default Profile;