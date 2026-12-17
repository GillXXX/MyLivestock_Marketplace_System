-- Pickup and delivery as separate ways to hand over a sale.
--
-- Listings: the farmer says how the buyer can get the animals or products:
-- picked up at the farm, delivered by the farmer, or either. Existing
-- listings get 'both' so deals already under way aren't blocked.
--
-- Deals: an offer now names the method. For a pickup, offer_pickup_date /
-- offer_pickup_place are when and where the buyer collects; for a delivery,
-- when and where the farmer delivers, plus a delivery fee both sides agree
-- on, which is added to the amount. Deals made before this have no method
-- (NULL) and read as the old combined "pickup / delivery" terms.
--
-- Run this manually against your database — there is no migration runner in this repo.

ALTER TABLE livestock_listings
  ADD COLUMN fulfillment_options ENUM('pickup', 'delivery', 'both') NOT NULL DEFAULT 'both';

ALTER TABLE transactions
  ADD COLUMN offer_method ENUM('pickup', 'delivery') NULL AFTER offer_unit_price,
  ADD COLUMN offer_delivery_fee DECIMAL(10,2) NULL AFTER offer_method;
