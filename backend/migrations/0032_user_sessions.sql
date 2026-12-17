-- Server-side sign-in sessions for every account. The browser holds them in
-- an HttpOnly cookie, and signing out deletes the row, so a copied cookie
-- stops working straight away. Everyone must sign in again after this ships.
-- Run this manually against your database — there is no migration runner in this repo.

CREATE TABLE user_sessions (
  id CHAR(64) NOT NULL,
  user_id INT(11) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  PRIMARY KEY (id),
  KEY idx_user_sessions_user (user_id),
  KEY idx_user_sessions_expires (expires_at),
  CONSTRAINT user_sessions_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
