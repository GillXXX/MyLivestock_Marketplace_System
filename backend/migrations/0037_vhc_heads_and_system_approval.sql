-- How many animals the VHC covers, and when the automatic checks approved
-- the listing (null when they didn't).
--
-- Run this manually against your database — there is no migration runner in this repo.

ALTER TABLE livestock_listings
  ADD COLUMN vhc_head_count INT NULL,
  ADD COLUMN auto_approved_at DATETIME NULL;
