import { useEffect, useRef, useState } from "react";

import {
  ImagePlus,
  MapPin,
  PhilippinePeso,
  Weight,
  HeartPulse,
  Calendar,
  Tag,
  FileText,
  ArrowLeft,
  ShieldCheck,
  UploadCloud,
  AlertTriangle,
  Hash,
  Store,
  Truck,
  X,
} from "lucide-react";

import { Link, useNavigate, useParams } from "react-router-dom";
import {
  DOCUMENT_TYPES,
  getDocumentRequirement,
  normalizeDocuments,
} from "../utils/livestockDocRequirements";
import {
  LIVESTOCK_TYPES,
  FARM_PRODUCT_TYPES,
  ALL_KNOWN_TYPES,
  OTHER_LIVESTOCK,
  OTHER_PRODUCT,
  UNITS,
  unitsFor,
  isValidUnitFor,
  getPricePerQuantityUnit,
  defaultUnitFor,
  getCategory,
} from "../utils/productCatalog";
import { API_URL } from "../config";
import { FULFILLMENT_CHOICES } from "../utils/dealTerms";
import useGoBack from "../utils/useGoBack";
import { loadListingDraft, saveListingDraft, clearListingDraft } from "../utils/listingDraft";
import DocumentViewer from "../components/DocumentViewer";
import VhcFields, { UploadProgress } from "../components/VhcFields";
import {
  EMPTY_VHC,
  VHC_LABEL,
  VHC_FILE_TYPES,
  farmerDocumentLabel,
  farmerRequirementMessage,
  pickVhc,
  sameVhc,
  uploadForm,
  validateVhc,
  validateVhcFile,
  vhcFromListing,
} from "../utils/vhc";
import { VERUELA_BARANGAYS, barangayLocation, toBarangayLocation } from "../utils/veruelaGeo";
import "./Post.css";

const EMPTY_FORM = {
  unit: "head",
  breed: "",
  age: "",
  weight: "",
  price: "",
  quantity: "",
  healthStatus: "",
  location: "",
  fulfillmentOptions: "pickup",
  description: "",
  imageUrl: "",
  ...EMPTY_VHC,
};

// Fields that feed an open deal's price, so a saved draft mustn't change
// them while the listing has one (the form locks them too).
const DEAL_LOCKED_FIELDS = ["unit", "price", "weight"];

function Post() {
  const navigate = useNavigate();
  const goBack = useGoBack("/listings");
  const { id } = useParams();
  const isEditMode = Boolean(id);

  const [loading, setLoading] = useState(false);
  const [loadingListing, setLoadingListing] = useState(isEditMode);
  const [message, setMessage] = useState("");
  // VHC problems by field ("file" for the upload), and how much of the form
  // has been uploaded (0-100), or null when nothing is being sent.
  const [vhcErrors, setVhcErrors] = useState({});
  const [uploadProgress, setUploadProgress] = useState(null);
  const [selectedImage, setSelectedImage] = useState(null);
  // Files chosen in this session, one per document type: { vet_health: File, ... }.
  const [selectedDocuments, setSelectedDocuments] = useState({});
  const [existingImageUrl, setExistingImageUrl] = useState("");
  // The listing's saved documents as [{ type, url }] (edit mode).
  const [existingDocuments, setExistingDocuments] = useState([]);
  // The saved document open in the viewer, or null.
  const [openDocument, setOpenDocument] = useState(null);
  const [isVerified, setIsVerified] = useState(true);
  // Sent by the server with the farmer profile. Live animals always need
  // their health documents, so the server always sends true now.
  const [documentsRequired, setDocumentsRequired] = useState(true);
  // Open deals on this listing (edit mode): their price is worked out from
  // the type, unit, price and weight, so those are locked until they close.
  const [openDeals, setOpenDeals] = useState(0);

  // typeChoice is the dropdown value: a known type, or one of the two
  // "Other" options, in which case the farmer types the name in customType.
  const [typeChoice, setTypeChoice] = useState("");
  const [customType, setCustomType] = useState("");

  const [formData, setFormData] = useState(EMPTY_FORM);

  // Auto-saved draft (utils/listingDraft.js). edited is set once the farmer
  // changes something, so just opening the form never writes a draft;
  // original is what the form started from, for "Discard changes".
  const edited = useRef(false);
  const original = useRef({ typeChoice: "", customType: "", formData: EMPTY_FORM });
  const [restoredAt, setRestoredAt] = useState(null);

  const applyForm = ({ typeChoice: nextType, customType: nextCustom, formData: nextForm }) => {
    setTypeChoice(nextType);
    setCustomType(nextCustom);
    setFormData(nextForm);
  };

  // Puts a saved draft over what the form started with. With an open deal,
  // the type and the price fields keep their saved-on-server values.
  const restoreDraft = (start, locked) => {
    const draft = loadListingDraft(id);
    if (!draft) return;

    const formFromDraft = { ...start.formData, ...draft.formData };
    formFromDraft.location = toBarangayLocation(formFromDraft.location);
    if (locked) {
      DEAL_LOCKED_FIELDS.forEach((field) => (formFromDraft[field] = start.formData[field]));
    }

    applyForm({
      typeChoice: locked ? start.typeChoice : draft.typeChoice ?? start.typeChoice,
      customType: locked ? start.customType : draft.customType ?? start.customType,
      formData: formFromDraft,
    });
    setRestoredAt(draft.savedAt || Date.now());
  };

  const handleDiscardDraft = () => {
    clearListingDraft(id);
    edited.current = false;
    applyForm(original.current);
    setRestoredAt(null);
  };

  useEffect(() => {
    if (!edited.current) return;
    const current = { typeChoice, customType, formData };
    if (JSON.stringify(current) === JSON.stringify(original.current)) {
      clearListingDraft(id);
    } else {
      saveListingDraft(id, current);
    }
  }, [id, typeChoice, customType, formData]);

  useEffect(() => {
    if (isEditMode) return;
    restoreDraft(original.current, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEditMode]);

  useEffect(() => {
    if (!isEditMode) return;

    const fetchListing = async () => {
      try {
        const token = localStorage.getItem("token");

        if (!token) {
          navigate("/login");
          return;
        }

        const res = await fetch(`${API_URL}/api/listings/${id}`, {
          headers: { Authorization: `Bearer ${token}` },
        });

        const data = await res.json();

        if (!res.ok) {
          setMessage(data.message || "Failed to load listing");
          setLoadingListing(false);
          return;
        }

        const savedType = data.livestock_type || "";
        let loadedChoice = "";
        let loadedCustom = "";
        if (ALL_KNOWN_TYPES.includes(savedType)) {
          loadedChoice = savedType;
        } else if (savedType) {
          loadedChoice = data.category === "product" ? OTHER_PRODUCT : OTHER_LIVESTOCK;
          loadedCustom = savedType;
        }

        // Older live-animal listings may be priced "per kilo" with the
        // quantity counted in kg, or have a free-text weight ("120 kg").
        // Leave the unit blank so the farmer re-picks it (and re-checks
        // the quantity) instead of the meaning changing silently.
        const savedCategory = getCategory(savedType, data.category);
        const savedUnit = data.unit || "head";
        const isSavedLivestock = savedCategory === "livestock";

        const loadedForm = {
          unit: isValidUnitFor(savedUnit, savedCategory) ? savedUnit : "",
          breed: data.breed || "",
          age: data.age || "",
          weight: isSavedLivestock ? String(parseFloat(data.weight) || "") : data.weight || "",
          price: data.price || "",
          quantity: data.quantity || "",
          healthStatus: data.health_status || "",
          location: toBarangayLocation(data.location),
          fulfillmentOptions: data.fulfillment_options || "both",
          description: data.description || "",
          imageUrl: "",
          ...vhcFromListing(data),
        };

        const loadedOpenDeals = Number(data.open_deals) || 0;
        original.current = { typeChoice: loadedChoice, customType: loadedCustom, formData: loadedForm };
        applyForm(original.current);
        restoreDraft(original.current, loadedOpenDeals > 0);

        setExistingImageUrl(data.image_url || "");
        setOpenDeals(loadedOpenDeals);
        setDocumentsRequired(data.documents_required !== false);

        setExistingDocuments(normalizeDocuments(data.documents));

        setLoadingListing(false);
      } catch (error) {
        setMessage("Cannot connect to backend server");
        setLoadingListing(false);
      }
    };

    fetchListing();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    if (isEditMode) return;

    const checkVerification = async () => {
      try {
        const token = localStorage.getItem("token");

        if (!token) {
          navigate("/login");
          return;
        }

        const res = await fetch(`${API_URL}/api/farmer/profile`, {
          headers: { Authorization: `Bearer ${token}` },
        });

        const data = await res.json();

        if (res.ok) {
          setIsVerified(Boolean(data.is_verified));

          // Starts on the farmer's own barangay; another can be chosen.
          const location = toBarangayLocation(data.barangay);
          original.current = { ...original.current, formData: { ...original.current.formData, location } };
          setFormData((prev) => (prev.location ? prev : { ...prev, location }));
          setDocumentsRequired(data.documentsRequired !== false);
        }
      } catch (error) {
        // If this check fails, let the actual submit attempt surface the error.
      }
    };

    checkVerification();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEditMode]);

  const [imagePreviewUrl, setImagePreviewUrl] = useState("");

  useEffect(() => {
    if (!selectedImage) {
      setImagePreviewUrl("");
      return;
    }

    const url = URL.createObjectURL(selectedImage);
    setImagePreviewUrl(url);

    return () => URL.revokeObjectURL(url);
  }, [selectedImage]);

  const handleChange = (e) => {
    edited.current = true;
    setFormData({
      ...formData,
      [e.target.name]: e.target.value,
    });
    setVhcErrors((prev) => ({ ...prev, [e.target.name]: undefined }));
  };

  const isOtherChoice = typeChoice === OTHER_LIVESTOCK || typeChoice === OTHER_PRODUCT;
  const productType = isOtherChoice ? customType.trim() : typeChoice;
  const category =
    typeChoice === OTHER_PRODUCT ? "product" : getCategory(typeChoice, "livestock");
  const isProduct = category === "product";

  // One upload slot per document this listing needs (or the optional one
  // for farm products), plus a note if it still has the old barangay
  // certificate from before the veterinary certificate was required.
  const documentRequirement = getDocumentRequirement(productType, category);
  const documentSlots = isProduct ? ["supporting"] : documentRequirement ? documentRequirement.documents : ["vet_health"];
  const legacyDocument = existingDocuments.find((doc) => DOCUMENT_TYPES[doc.type]?.legacy);
  const unitInfo = UNITS.find((u) => u.value === formData.unit) || UNITS[0];
  const dealLocked = openDeals > 0;
  const liveWeightEstimate =
    Math.round(getPricePerQuantityUnit({ ...formData, price: Number(formData.price) || 0 }) * 100) / 100;

  const handleTypeChange = (e) => {
    const choice = e.target.value;
    edited.current = true;
    setTypeChoice(choice);

    const nextCategory = choice === OTHER_PRODUCT ? "product" : getCategory(choice, "livestock");
    setFormData((prev) => ({
      ...prev,
      unit: defaultUnitFor(choice, nextCategory),
      // Kg per head for animals vs. free-text size for products.
      weight: nextCategory === category ? prev.weight : "",
    }));
  };

  const handleImageChange = (e) => {
    setSelectedImage(e.target.files[0] || null);
  };

  const handleRemoveImage = () => {
    setSelectedImage(null);
    setExistingImageUrl("");
  };

  const handleDocumentChange = (type, e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    if (type === "vet_health") {
      const error = validateVhcFile(file);
      setVhcErrors((prev) => ({ ...prev, file: error || undefined }));
      if (error) {
        handleRemoveSelectedDocument(type);
        return;
      }
    }

    setSelectedDocuments((prev) => ({ ...prev, [type]: file }));
  };

  const handleRemoveSelectedDocument = (type) => {
    setSelectedDocuments((prev) => {
      const next = { ...prev };
      delete next[type];
      return next;
    });
  };

  const handlePost = async (e) => {
    e.preventDefault();
    setMessage("");
    setVhcErrors({});

    if (!productType) {
      setMessage("Please enter what you're selling.");
      return;
    }

    const requirement = getDocumentRequirement(productType, category);
    const missing = requirement
      ? requirement.documents.filter(
          (type) => !selectedDocuments[type] && !existingDocuments.some((doc) => doc.type === type)
        )
      : [];

    // The VHC details and file. Optional as a whole when MAO doesn't require
    // documents, but never half filled in.
    if (!isProduct) {
      const vhc = pickVhc(formData);
      const newFile = selectedDocuments.vet_health;
      const changed = !sameVhc(vhc, pickVhc(original.current.formData));
      const filled = Object.values(vhc).some(Boolean);

      if (documentsRequired || newFile || filled || changed) {
        const found = validateVhc(vhc, Boolean(newFile) || changed, formData.quantity);
        if (!newFile && !existingDocuments.some((doc) => doc.type === "vet_health")) {
          found.file = "Choose a photo or scan of the certificate.";
        }
        if (Object.keys(found).length) {
          setVhcErrors(found);
          setMessage(`Please check the ${VHC_LABEL} fields marked in red.`);
          document.querySelector(".doc-slots")?.scrollIntoView?.({ behavior: "smooth", block: "center" });
          return;
        }
      }
    }

    if (documentsRequired && missing.length) {
      setMessage(farmerRequirementMessage(productType, category, missing));
      return;
    }

    setLoading(true);
    setUploadProgress(0);

    try {
      const token = localStorage.getItem("token");

      if (!token) {
        navigate("/login");
        return;
      }

      const payload = new FormData();
      Object.entries(formData).forEach(([key, value]) => {
        payload.append(key, value);
      });
      payload.append("livestockType", productType);
      payload.append("category", category);

      if (selectedImage) {
        payload.append("image", selectedImage);
      }

      // One upload field per document type (doc_vet_health, ...); only the
      // slots this kind of listing shows are sent.
      documentSlots.forEach((type) => {
        if (selectedDocuments[type]) payload.append(`doc_${type}`, selectedDocuments[type]);
      });

      const { ok, data } = await uploadForm(
        isEditMode ? "PUT" : "POST",
        isEditMode ? `/api/listings/${id}` : "/api/listings",
        payload,
        setUploadProgress
      );

      if (!ok) {
        setMessage(data.message || (isEditMode ? "Failed to update listing" : "Failed to create listing"));
        setLoading(false);
        setUploadProgress(null);
        return;
      }

      edited.current = false;
      clearListingDraft(id);
      alert(data.message || (isEditMode ? "Listing updated successfully!" : "Listing published successfully!"));
      navigate("/listings");
    } catch (error) {
      setMessage("Cannot connect to backend server");
    }

    setLoading(false);
    setUploadProgress(null);
  };

  if (loadingListing) {
    return <h2 style={{ padding: "30px" }}>Loading listing...</h2>;
  }

  return (
    <div className="premium-post-page">
      <div className="premium-post-header">
        <div className="header-left">
          <button type="button" className="back-btn" onClick={goBack} aria-label="Go back">
            <ArrowLeft size={20} />
          </button>

          <div>
            <span className="page-tag">FARM MARKETPLACE</span>
            <h1>{isEditMode ? "Edit Listing" : "Create New Listing"}</h1>
            <p>
              {isEditMode
                ? "Update your listing details, photo, or documents."
                : "Post livestock or backyard farm products like eggs, fruits, and vegetables to reach verified buyers."}
            </p>
          </div>
        </div>
      </div>

      <div className="premium-post-card">
        {!isEditMode && !isVerified && (
          <div className="form-alert warning">
            <AlertTriangle size={18} />
            <p>
              Your account isn't verified yet, so you can't post a listing. Submit your
              government ID and barangay certificate on your{" "}
              <Link to="/profile">Profile page</Link> to get verified.
            </p>
          </div>
        )}

        {restoredAt && (
          <div className="form-alert info">
            <FileText size={18} />
            <p>
              We restored the details you entered on{" "}
              {new Date(restoredAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })} but didn't{" "}
              {isEditMode ? "save" : "post"}. Please attach the photo and VHC file again.{" "}
              <button type="button" className="form-alert-action" onClick={handleDiscardDraft}>
                Discard changes
              </button>
            </p>
          </div>
        )}

        {message && (
          <div className="form-alert error">
            <AlertTriangle size={18} />
            <p>{message}</p>
          </div>
        )}

        <form onSubmit={handlePost}>
          <div className="premium-upload-box">
            {imagePreviewUrl || existingImageUrl ? (
              <div className="upload-preview">
                <img src={imagePreviewUrl || existingImageUrl} alt="Product" />
                <button
                  type="button"
                  className="upload-preview-remove"
                  onClick={handleRemoveImage}
                  title="Remove photo"
                >
                  <X size={16} />
                </button>
              </div>
            ) : (
              <>
                <div className="upload-icon">
                  <UploadCloud size={26} />
                </div>

                <h3>Upload Product Photo</h3>

                <p>Click Choose Photo to select a photo of what you're selling.</p>
              </>
            )}

            <label className="upload-btn" htmlFor="livestockImage">
              <ImagePlus size={18} />
              {imagePreviewUrl || existingImageUrl ? "Change Photo" : "Choose Photo"}
            </label>

            <input
              id="livestockImage"
              className="visually-hidden"
              type="file"
              accept="image/*"
              onChange={handleImageChange}
            />

            <input
              name="imageUrl"
              className="upload-url-fallback"
              type="text"
              placeholder="Or paste an image URL instead"
              value={formData.imageUrl}
              onChange={handleChange}
              disabled={!!selectedImage}
            />
          </div>

          <div className="premium-upload-box">
            <div className="upload-icon">
              <FileText size={26} />
            </div>

            {isProduct ? (
              <>
                <h3>
                  Supporting Document <span className="optional-mark">(Optional)</span>
                </h3>

                <p>Farm products don't need a health certificate, but you can attach any permit or certificate you have.</p>
              </>
            ) : (
              <>
                <h3>Health &amp; Ownership Documents</h3>

                <p>MAO checks these before your listing goes live. A clear photo or PDF of each is fine.</p>

                {productType && (
                  <p className="doc-requirement-hint">
                    {documentsRequired
                      ? farmerRequirementMessage(productType, category)
                      : "Optional — MAO currently doesn't require documents for listings."}
                  </p>
                )}
              </>
            )}

            <div className="doc-slots">
              {documentSlots.map((type) => {
                const info = DOCUMENT_TYPES[type];
                const selected = selectedDocuments[type];
                const existing = existingDocuments.find((doc) => doc.type === type);
                const required = !isProduct && documentsRequired;

                return (
                  <div className={`doc-slot ${selected || existing ? "filled" : ""}`} key={type}>
                    <div className="doc-slot-text">
                      <strong>
                        {farmerDocumentLabel(type)}
                        {required ? (
                          <span className="doc-slot-tag required">Required</span>
                        ) : (
                          <span className="doc-slot-tag">Optional</span>
                        )}
                      </strong>
                      <small>
                        {info.issuer}
                        {info.hint ? ` · ${info.hint}` : ""}
                        {type === "vet_health" ? " · JPG, PNG, or PDF, max 5 MB" : ""}
                      </small>

                      {selected ? (
                        <span className="doc-chip">
                          <FileText size={14} />
                          <span className="doc-chip-name">{selected.name}</span>
                          <button type="button" onClick={() => handleRemoveSelectedDocument(type)} title="Remove">
                            <X size={12} />
                          </button>
                        </span>
                      ) : existing ? (
                        <button type="button" className="doc-chip doc-chip-open" onClick={() => setOpenDocument(existing)}>
                          <FileText size={14} />
                          <span className="doc-chip-name">View current file</span>
                        </button>
                      ) : null}

                      {type === "vet_health" && vhcErrors.file && <p className="vhc-error">{vhcErrors.file}</p>}
                    </div>

                    <label className="upload-btn doc-slot-btn" htmlFor={`doc-${type}`}>
                      <UploadCloud size={16} />
                      {selected || existing ? "Replace" : "Choose file"}
                    </label>
                    <input
                      id={`doc-${type}`}
                      className="visually-hidden"
                      type="file"
                      accept={type === "vet_health" ? VHC_FILE_TYPES.join(",") : "image/*,application/pdf"}
                      onChange={(e) => handleDocumentChange(type, e)}
                    />
                  </div>
                );
              })}
            </div>

            {!isProduct && (
              <div className="vhc-form-section">
                <h4>{VHC_LABEL} details</h4>
                <VhcFields
                  values={formData}
                  errors={vhcErrors}
                  onChange={handleChange}
                  required={documentsRequired}
                />
              </div>
            )}

            {openDocument && (
              <DocumentViewer
                title={`${productType} listing documents`}
                owner={JSON.parse(localStorage.getItem("user") || "{}").fullName || "My listing"}
                documents={existingDocuments.map((doc) => ({
                  label: farmerDocumentLabel(doc.type),
                  url: doc.url,
                  issuer: DOCUMENT_TYPES[doc.type].issuer,
                }))}
                startIndex={existingDocuments.indexOf(openDocument)}
                details={[{ label: "Location", value: formData.location }]}
                onClose={() => setOpenDocument(null)}
              />
            )}

            {!isProduct && legacyDocument && (
              <p className="doc-legacy-note">
                <AlertTriangle size={15} />
                <span>
                  This listing has an{" "}
                  <button type="button" onClick={() => setOpenDocument(legacyDocument)}>
                    older health document
                  </button>
                  . Please add the {VHC_LABEL} above before saving.
                </span>
              </p>
            )}
          </div>

          <div className="section-title">
            <div className="section-title-icon">
              <ShieldCheck size={16} />
            </div>
            <div>
              <h4>{isProduct ? "Product Information" : "Livestock Information"}</h4>
              <p>Accurate details help MAO verify your listing faster.</p>
            </div>
          </div>

          {dealLocked && (
            <p className="deal-lock-note">
              <AlertTriangle size={16} />
              This listing has {openDeals === 1 ? "an open deal" : `${openDeals} open deals`}, so the type,
              selling unit, price and weight are locked until {openDeals === 1 ? "it is" : "they are"}{" "}
              completed or cancelled. You can still update the other details.
            </p>
          )}

          <div className="premium-form-grid">
            <div className="form-group">
              <label>What are you selling?</label>

              <div className="input-wrapper">
                <Tag size={18} />

                <select value={typeChoice} onChange={handleTypeChange} disabled={dealLocked} required>
                  <option value="">Choose a product type</option>
                  <optgroup label="Livestock">
                    {LIVESTOCK_TYPES.map((type) => (
                      <option key={type} value={type}>{type}</option>
                    ))}
                  </optgroup>
                  <optgroup label="Farm Products">
                    {FARM_PRODUCT_TYPES.map((type) => (
                      <option key={type} value={type}>{type}</option>
                    ))}
                  </optgroup>
                  <optgroup label="Other">
                    <option value={OTHER_LIVESTOCK}>Other animal (type your own)</option>
                    <option value={OTHER_PRODUCT}>Other farm product (type your own)</option>
                  </optgroup>
                </select>
              </div>
            </div>

            {isOtherChoice && (
              <div className="form-group">
                <label>{typeChoice === OTHER_PRODUCT ? "Product Name" : "Animal Type"}</label>

                <div className="input-wrapper">
                  <Tag size={18} />

                  <input
                    type="text"
                    maxLength={50}
                    placeholder={
                      typeChoice === OTHER_PRODUCT
                        ? "Example: Mushrooms, Rice, Peanuts"
                        : "Example: Rabbit, Turkey, Sheep"
                    }
                    value={customType}
                    onChange={(e) => {
                      edited.current = true;
                      setCustomType(e.target.value);
                    }}
                    disabled={dealLocked}
                    required
                  />
                </div>
              </div>
            )}

            <div className="form-group">
              <label>
                {isProduct ? "Variety" : "Breed"}
                {isProduct && <span className="optional-mark"> (Optional)</span>}
              </label>

              <div className="input-wrapper">
                <Tag size={18} />

                <input
                  name="breed"
                  maxLength={100}
                  type="text"
                  placeholder={isProduct ? "Example: Native, Lakatan, Carabao mango" : "Enter livestock breed"}
                  value={formData.breed}
                  onChange={handleChange}
                  required={!isProduct}
                />
              </div>
            </div>

            {!isProduct && (
            <div className="form-group">
              <label>Age</label>

              <div className="input-wrapper">
                <Calendar size={18} />

                <input
                  name="age"
                  maxLength={50}
                  type="text"
                  placeholder="Example: 8 months"
                  value={formData.age}
                  onChange={handleChange}
                  required
                />
              </div>
            </div>
            )}

            <div className="form-group">
              <label>
                {isProduct ? "Size / Weight" : "Average Weight per Head (kg)"}
                {isProduct && <span className="optional-mark"> (Optional)</span>}
              </label>

              <div className="input-wrapper">
                <Weight size={18} />

                {isProduct ? (
                  <input
                    name="weight"
                    type="text"
                    placeholder="Example: Large, 60g per egg"
                    maxLength={50}
                    value={formData.weight}
                    onChange={handleChange}
                  />
                ) : (
                  <input
                    name="weight"
                    type="number"
                    min="0.1"
                    max="5000"
                    step="0.1"
                    placeholder="Example: 100"
                    disabled={dealLocked}
                    value={formData.weight}
                    onChange={handleChange}
                    required
                  />
                )}
              </div>
            </div>

            <div className="form-group">
              <label>Price {unitInfo.label}</label>

              <div className="input-wrapper">
                <PhilippinePeso size={18} />

                <input
                  name="price"
                  type="number"
                  placeholder={`Price ${unitInfo.label}`}
                  disabled={dealLocked}
                  value={formData.price}
                  onChange={handleChange}
                  required
                />
              </div>

              {formData.unit === "kg_live" && (
                <p className="price-estimate">
                  {liveWeightEstimate > 0
                    ? `≈ ₱${liveWeightEstimate.toLocaleString()} per head at the average weight. `
                    : ""}
                  The final price is based on the actual weight at pickup.
                </p>
              )}
            </div>

            <div className="form-group">
              <label>Selling Unit</label>

              <div className="input-wrapper">
                <Hash size={18} />

                <select name="unit" value={formData.unit} onChange={handleChange} disabled={dealLocked} required>
                  {!formData.unit && <option value="">Choose a selling unit</option>}
                  {unitsFor(category).map((u) => (
                    <option key={u.value} value={u.value}>{u.label}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="form-group">
              <label>Quantity Available</label>

              <div className="input-wrapper">
                <Hash size={18} />

                <input
                  name="quantity"
                  type="number"
                  min="1"
                  step="1"
                  placeholder={`Number of ${unitInfo.plural} available`}
                  value={formData.quantity}
                  onChange={handleChange}
                  required
                />
              </div>
            </div>

            <div className="form-group">
              <label>
                {isProduct ? "Condition" : "Health Status"}
                {isProduct && <span className="optional-mark"> (Optional)</span>}
              </label>

              <div className="input-wrapper">
                <HeartPulse size={18} />

                <input
                  name="healthStatus"
                  maxLength={100}
                  type="text"
                  placeholder={isProduct ? "Fresh / Organic / Newly harvested" : "Healthy / Vaccinated"}
                  value={formData.healthStatus}
                  onChange={handleChange}
                  required={!isProduct}
                />
              </div>
            </div>
          </div>

          <div className="form-group full-width">
            <label htmlFor="listing-location">Location (Barangay in Veruela)</label>

            <div className="input-wrapper">
              <MapPin size={18} />

              <select
                id="listing-location"
                name="location"
                value={formData.location}
                onChange={handleChange}
                required
              >
                <option value="">Choose the barangay</option>
                {VERUELA_BARANGAYS.map(({ name }) => (
                  <option key={name} value={barangayLocation(name)}>{name}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="form-group full-width">
            <label id="fulfillment-label">How can buyers get it?</label>

            <div className="fulfillment-choices" role="radiogroup" aria-labelledby="fulfillment-label">
              {FULFILLMENT_CHOICES.map((choice) => (
                <label
                  key={choice.value}
                  className={`fulfillment-choice ${formData.fulfillmentOptions === choice.value ? "selected" : ""}`}
                >
                  <input
                    type="radio"
                    name="fulfillmentOptions"
                    value={choice.value}
                    checked={formData.fulfillmentOptions === choice.value}
                    onChange={handleChange}
                  />
                  <span className="fulfillment-icons">
                    {choice.value !== "delivery" && <Store size={18} />}
                    {choice.value !== "pickup" && <Truck size={18} />}
                  </span>
                  <span>
                    <strong>{choice.label}</strong>
                    <small>{choice.hint}</small>
                  </span>
                </label>
              ))}
            </div>
            <small className="field-hint">
              The delivery date, address and any delivery fee are agreed with each buyer in the deal.
            </small>
          </div>

          <div className="form-group full-width">
            <label>
              Description <span className="optional-mark">(Optional)</span>
            </label>

            <div className="textarea-wrapper">
              <FileText size={18} />

              <textarea
                name="description"
                maxLength={2000}
                rows="6"
                placeholder={
                  isProduct
                    ? "Describe your product: how it was grown or raised, harvest date, pickup or delivery options..."
                    : "Provide complete livestock details, feeding history, vaccination records, and additional information..."
                }
                value={formData.description}
                onChange={handleChange}
              ></textarea>
            </div>
          </div>

          {uploadProgress !== null && <UploadProgress percent={uploadProgress} />}

          <div className="post-actions">
            <button
              className="post-submit-btn"
              type="submit"
              disabled={loading || (!isEditMode && !isVerified)}
            >
              {loading
                ? isEditMode
                  ? "Saving..."
                  : "Publishing..."
                : isEditMode
                ? "Save Changes"
                : "Publish Listing"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default Post;