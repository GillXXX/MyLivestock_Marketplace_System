-- Links an account to Google's permanent user ID (the ID token's "sub" claim)
-- instead of relying on the email address, which can change. Existing Google
-- users are linked by their verified email the next time they sign in.
-- picture_url keeps the Google profile photo.
-- Run this manually against your database — there is no migration runner in this repo.

ALTER TABLE users
  ADD COLUMN google_sub VARCHAR(255) NULL,
  ADD COLUMN picture_url VARCHAR(500) NULL,
  ADD UNIQUE KEY uq_users_google_sub (google_sub);
