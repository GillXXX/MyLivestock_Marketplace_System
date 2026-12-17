-- How the automatic document checks act on what they find.
--
-- 0 (default) "Recommend only": the system reads and checks the farmer's ID,
--   barangay certificate and VHC, then tells MAO what it recommends
--   (approve / reject / check manually). MAO makes every decision.
-- 1 "Automatic": the system approves submissions that pass every check and
--   rejects those with a clear problem, as before. MAO is still notified.
--
-- Set from Admin > System Settings. Replaces the AUTO_APPROVE .env switch.
--
-- Run this manually against your database — there is no migration runner in this repo.

ALTER TABLE system_settings
  ADD COLUMN auto_document_decisions TINYINT(1) NOT NULL DEFAULT 0;
