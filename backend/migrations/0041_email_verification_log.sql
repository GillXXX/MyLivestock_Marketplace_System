-- Email verification record (Admin > Reports > Data Verification,
-- "Registration Verification").
--
-- One row each time VOLT emails a registration code, so MAO and the
-- panel can see that every account was opened by a person who received
-- the code at a real email address. message_id is the ID Gmail gave the
-- email when it accepted it, which matches the message in the Gmail Sent
-- folder.
--
-- Privacy (Data Privacy Act of 2012):
--   * The code itself is never stored here.
--   * Rows for an email that never became an account have their email
--     removed after 30 days; the row stays only as a count.
--   * Rows of an account are deleted with the account (ON DELETE CASCADE).
--
-- Run this manually against your database — there is no migration runner in this repo.

CREATE TABLE email_verification_log (
  id INT(11) NOT NULL AUTO_INCREMENT,
  email VARCHAR(255) NULL,
  sent_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  message_id VARCHAR(255) NULL,
  verified_at DATETIME NULL,
  user_id INT(11) NULL,
  PRIMARY KEY (id),
  KEY idx_email_verification_email (email),
  KEY idx_email_verification_user (user_id),
  CONSTRAINT email_verification_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);
