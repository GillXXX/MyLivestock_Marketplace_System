-- Details of a listing's Veterinary Health Certificate (VHC).
--
-- The scanned file itself stays in livestock_listings.documents (type
-- "vet_health"). All columns are NULL for listings posted before this and
-- for farm products, which need no certificate; nothing existing changes.
-- The VHC status farmers see is worked out from the listing's status and
-- vhc_expires_on (backend/utils/vhc.js), so it has no column of its own.
--
-- Run this manually against your database — there is no migration runner in this repo.

ALTER TABLE livestock_listings
  ADD COLUMN vhc_number VARCHAR(50) NULL,
  ADD COLUMN vhc_vet_name VARCHAR(100) NULL,
  ADD COLUMN vhc_prc_license VARCHAR(20) NULL,
  ADD COLUMN vhc_issued_on DATE NULL,
  ADD COLUMN vhc_expires_on DATE NULL;
