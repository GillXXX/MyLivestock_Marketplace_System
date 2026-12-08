-- Livestock travel permit.
--
-- Animals shipped outside the Caraga region need a livestock travel /
-- shipping permit; moving them within Caraga (Veruela, Butuan, the rest of
-- Agusan and Surigao) doesn't. On a livestock deal the buyer says where the
-- animals are going. If that's outside Caraga, the buyer uploads the permit
-- and the deal can't be completed until they do. The permit is a private
-- file (like a farmer's ID), seen only by the buyer, the seller and MAO.
--
-- travel_scope:       'within_region' / 'outside_region', NULL until chosen
-- travel_destination: where outside Caraga (province / city)
-- travel_permit_file: the private file name, or its URL when S3 is used
--
-- Run this manually against your database — there is no migration runner in this repo.

ALTER TABLE transactions
  ADD COLUMN travel_scope ENUM('within_region', 'outside_region') NULL,
  ADD COLUMN travel_destination VARCHAR(150) NULL,
  ADD COLUMN travel_permit_file VARCHAR(500) NULL,
  ADD COLUMN travel_permit_uploaded_at DATETIME NULL;
