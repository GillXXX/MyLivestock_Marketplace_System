-- A farmer's number in the Registry System for Basic Sectors in Agriculture
-- (RSBSA), optionally given with their verification documents so MAO can
-- look them up.
--
-- Run this manually against your database — there is no migration runner in this repo.

ALTER TABLE users
  ADD COLUMN rsbsa_number VARCHAR(40) NULL;
