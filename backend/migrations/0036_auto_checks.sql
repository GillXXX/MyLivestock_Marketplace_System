-- Automatic document checks (utils/autoCheck.js).
--   veterinarians: licensed vets MAO recognizes, compared with each VHC.
--   document_fingerprints: SHA-256 of uploaded documents, to notice the
--     same file being submitted by someone else. The file isn't stored here.
--   auto_check: the last result, as JSON.
--
-- Run this manually against your database — there is no migration runner in this repo.

CREATE TABLE IF NOT EXISTS veterinarians (
  id INT AUTO_INCREMENT PRIMARY KEY,
  full_name VARCHAR(100) NOT NULL,
  prc_license VARCHAR(20) NOT NULL UNIQUE,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  added_by INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS document_fingerprints (
  id INT AUTO_INCREMENT PRIMARY KEY,
  sha256 CHAR(64) NOT NULL,
  user_id INT NOT NULL,
  listing_id INT NULL,
  doc_type VARCHAR(40) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_fingerprint_sha (sha256),
  INDEX idx_fingerprint_listing (listing_id),
  INDEX idx_fingerprint_user (user_id)
);

ALTER TABLE livestock_listings ADD COLUMN auto_check TEXT NULL;
ALTER TABLE users ADD COLUMN auto_check TEXT NULL;
