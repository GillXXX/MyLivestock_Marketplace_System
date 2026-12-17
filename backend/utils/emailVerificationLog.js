// Record of the registration codes VOLT emails (migration 0041). It is the
// evidence that each account was opened by a person who received the code
// at that email address. The code itself is never stored.
//
// Recording never blocks registration: if the table is missing (migration
// not run yet) or the database hiccups, the sign-up still goes through.
const db = require("../config/db");

// Emails that never became an account are kept only this long; after that
// the row stays as a number in the report, without the email.
const UNUSED_EMAIL_DAYS = 30;

const quietly = async (what, sql, params) => {
  try {
    await db.query(sql, params);
  } catch (error) {
    console.error(`Email verification record (${what}) failed:`, error.message);
  }
};

const forgetUnusedEmails = () =>
  quietly(
    "forget",
    `UPDATE email_verification_log SET email = NULL
     WHERE user_id IS NULL AND email IS NOT NULL AND sent_at < NOW() - INTERVAL ${UNUSED_EMAIL_DAYS} DAY`
  );

const recordCodeSent = async (email, messageId) => {
  await quietly(
    "sent",
    "INSERT INTO email_verification_log (email, message_id) VALUES (?, ?)",
    [email, messageId ? String(messageId).slice(0, 255) : null]
  );
  await forgetUnusedEmails();
};

// The latest code sent to this email was entered correctly.
const recordCodeVerified = (email) =>
  quietly(
    "verified",
    `UPDATE email_verification_log SET verified_at = NOW()
     WHERE email = ? AND user_id IS NULL AND verified_at IS NULL
     ORDER BY id DESC LIMIT 1`,
    [email]
  );

// The account was created: tie this email's codes to it, so they are
// deleted together if the account is ever deleted.
const recordAccountCreated = (email, userId) =>
  quietly("account", "UPDATE email_verification_log SET user_id = ? WHERE email = ? AND user_id IS NULL", [userId, email]);

// "juan.delacruz@gmail.com" -> "ju***@gmail.com": enough to tell accounts
// apart and match the Gmail Sent folder, without showing the address.
const maskEmail = (email) => {
  const [name, domain] = String(email || "").split("@");
  if (!name || !domain) return "";
  return `${name.slice(0, name.length > 2 ? 2 : 1)}***@${domain}`;
};

module.exports = {
  UNUSED_EMAIL_DAYS,
  recordCodeSent,
  recordCodeVerified,
  recordAccountCreated,
  forgetUnusedEmails,
  maskEmail,
};
