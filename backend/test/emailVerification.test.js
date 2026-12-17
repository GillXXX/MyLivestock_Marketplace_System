// Registration verification record (migration 0041): each emailed
// registration code is recorded as proof the account was opened by a
// person who received it, without keeping the code, and with the privacy
// limits of the Data Privacy Act. Run with: npm run test:registration

const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const crypto = require("crypto");
const { installFakeDb, fakeRes } = require("./helpers");

const db = installFakeDb();
console.error = () => {};

// Stand-in for the mail server: remembers the code and answers like Gmail.
const sent = [];
const mailerPath = path.resolve(__dirname, "../utils/mailer.js");
require.cache[mailerPath] = {
  id: mailerPath,
  filename: mailerPath,
  loaded: true,
  exports: {
    sendPasswordResetEmail: async () => {},
    sendRegistrationCodeEmail: async (to, code) => {
      sent.push({ to, code });
      return "<a1b2c3@gmail.com>";
    },
  },
};

const auth = require("../controllers/authController");
const { maskEmail } = require("../utils/emailVerificationLog");
const { getDataVerificationReport } = require("../controllers/dataVerificationController");

const EMAIL = "juan.delacruz@gmail.com";
const logQueries = () => db.queries.filter((q) => q.sql.includes("email_verification_log"));

beforeEach(() => {
  db.reset();
  sent.length = 0;
});

test("sending a registration code records the email, the time and Gmail's message ID", async () => {
  const res = fakeRes();
  await auth.requestRegistrationCode({ body: { email: EMAIL } }, res);
  assert.equal(res.statusCode, 200);
  const insert = logQueries().find((q) => q.sql.startsWith("INSERT INTO email_verification_log"));
  assert.ok(insert, "a row is recorded");
  assert.deepEqual(insert.params, [EMAIL, "<a1b2c3@gmail.com>"]);
});

test("the code itself is never stored, in the record or anywhere else", async () => {
  await auth.requestRegistrationCode({ body: { email: EMAIL } }, fakeRes());
  const code = sent[0].code;
  assert.match(code, /^\d{6}$/);
  for (const q of db.queries) {
    assert.ok(!(q.params || []).some((p) => String(p) === code), `code found in: ${q.sql.slice(0, 60)}`);
  }
});

test("entering the right code marks the latest code for that email as verified", async () => {
  const code = "123456";
  db.respond = (sql) =>
    sql.includes("FROM registration_codes")
      ? [[{ id: 7, otp_hash: crypto.createHash("sha256").update(code).digest("hex"), otp_attempts: 0, otp_expires_at: new Date(Date.now() + 6e5) }]]
      : [[]];
  const res = fakeRes();
  await auth.verifyRegistrationCode({ body: { email: EMAIL, code } }, res);
  assert.equal(res.statusCode, 200);
  const update = logQueries().find((q) => q.sql.includes("SET verified_at = NOW()"));
  assert.ok(update);
  assert.deepEqual(update.params, [EMAIL]);
  assert.match(update.sql, /ORDER BY id DESC LIMIT 1/);
});

test("a wrong code is not marked as verified", async () => {
  db.respond = (sql) =>
    sql.includes("FROM registration_codes")
      ? [[{ id: 7, otp_hash: "not-the-hash", otp_attempts: 0, otp_expires_at: new Date(Date.now() + 6e5) }]]
      : [[]];
  const res = fakeRes();
  await auth.verifyRegistrationCode({ body: { email: EMAIL, code: "000000" } }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(logQueries().length, 0);
});

test("creating the account ties the email's codes to it", async () => {
  db.respond = (sql) => {
    if (sql.includes("FROM registration_codes")) return [[{ id: 1, verified: 1, otp_expires_at: new Date(Date.now() + 6e5) }]];
    if (sql.trim().startsWith("INSERT INTO users")) return [{ insertId: 50 }];
    return [[]];
  };
  await auth.completeRegistration(
    { body: { email: EMAIL, role: "farmer", fullName: "Juan Dela Cruz", phone: "09171234567", password: "Strong-Pass1", confirmPassword: "Strong-Pass1", privacyConsent: true } },
    fakeRes()
  );
  const link = logQueries().find((q) => q.sql.includes("SET user_id = ?"));
  assert.ok(link);
  assert.deepEqual(link.params, [50, EMAIL]);
});

test("registration still works if the record can't be saved", async () => {
  db.respond = (sql) => {
    if (sql.includes("email_verification_log")) throw Object.assign(new Error("no table"), { code: "ER_NO_SUCH_TABLE" });
    return [[]];
  };
  const res = fakeRes();
  await auth.requestRegistrationCode({ body: { email: EMAIL } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(sent.length, 1);
});

test("emails that never became an account are removed after 30 days, keeping only the count", async () => {
  await auth.requestRegistrationCode({ body: { email: EMAIL } }, fakeRes());
  const forget = logQueries().find((q) => q.sql.includes("SET email = NULL"));
  assert.ok(forget);
  assert.match(forget.sql, /user_id IS NULL/);
  assert.match(forget.sql, /INTERVAL 30 DAY/);
  assert.ok(!/DELETE/i.test(forget.sql), "the row stays as a count");
});

test("the record is deleted together with the account", () => {
  const sql = require("fs").readFileSync(path.resolve(__dirname, "../migrations/0041_email_verification_log.sql"), "utf8");
  assert.match(sql, /FOREIGN KEY \(user_id\) REFERENCES users \(id\) ON DELETE CASCADE/);
  assert.ok(!/\bcode\b\s+(VARCHAR|CHAR|INT)/i.test(sql), "no column for the code");
});

test("emails are masked for reports", () => {
  assert.equal(maskEmail("juan.delacruz@gmail.com"), "ju***@gmail.com");
  assert.equal(maskEmail("ab@yahoo.com"), "a***@yahoo.com");
  assert.equal(maskEmail("x@mail.com"), "x***@mail.com");
  assert.equal(maskEmail(""), "");
});

const reportWith = async (codes, users) => {
  db.respond = (sql) => {
    if (sql.includes("FROM email_verification_log")) return [codes];
    if (sql.includes("FROM users WHERE role IN ('farmer', 'buyer')")) return [users];
    return [[]];
  };
  const res = fakeRes();
  await getDataVerificationReport({ user: { id: 1, role: "admin" } }, res);
  assert.equal(res.statusCode, 200);
  return res.body;
};

test("the Data Verification Report shows how each account was verified, with masked emails", async () => {
  const day = (d) => new Date(`2026-12-0${d}T08:00:00Z`);
  const body = await reportWith(
    [
      { id: 1, email: "juan.delacruz@gmail.com", sent_at: day(1), message_id: "<m1@gmail.com>", verified_at: day(1), user_id: 11 },
      { id: 2, email: null, sent_at: day(2), message_id: "<m2@gmail.com>", verified_at: null, user_id: null },
      { id: 3, email: "maria.santos@gmail.com", sent_at: day(3), message_id: "<m3@gmail.com>", verified_at: day(3), user_id: 12 },
    ],
    [
      { id: 10, email: "old.user@gmail.com", role: "buyer", google_sub: null, created_at: day(1), is_active: 1 },
      { id: 11, email: "juan.delacruz@gmail.com", role: "farmer", google_sub: null, created_at: day(1), is_active: 1 },
      { id: 12, email: "maria.santos@gmail.com", role: "buyer", google_sub: null, created_at: day(3), is_active: 1 },
      { id: 13, email: "pedro.reyes@gmail.com", role: "farmer", google_sub: "1098", created_at: day(4), is_active: 1 },
    ]
  );
  const r = body.registrations;
  assert.equal(r.available, true);
  assert.equal(r.codesSent, 3);
  assert.equal(r.codesSentThroughMailServer, 3);
  assert.equal(r.codesVerified, 2);
  assert.equal(r.codesThatOpenedAccount, 2);
  assert.deepEqual(r.accounts, { total: 4, emailCode: 2, google: 1, beforeRecord: 1, sample: 0 });
  const juan = r.list.find((a) => a.id === 11);
  assert.equal(juan.email, "ju***@gmail.com");
  assert.equal(juan.method, "email_code");
  assert.equal(juan.sent_through_mail_server, true);
  assert.equal(r.list.find((a) => a.id === 13).method, "google");
  assert.equal(r.list.find((a) => a.id === 10).method, "before_record");
  const json = JSON.stringify(body);
  for (const email of ["juan.delacruz@gmail.com", "maria.santos@gmail.com", "pedro.reyes@gmail.com", "old.user@gmail.com"]) {
    assert.ok(!json.includes(email), `${email} is not shown in full`);
  }
  assert.ok(!json.includes("<m1@gmail.com>"), "message IDs stay in the database");
});

test("the report still opens before migration 0041 is run", async () => {
  db.respond = (sql) => {
    if (sql.includes("email_verification_log")) throw Object.assign(new Error("no table"), { code: "ER_NO_SUCH_TABLE" });
    return [[]];
  };
  const res = fakeRes();
  await getDataVerificationReport({ user: { id: 1, role: "admin" } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.registrations, { available: false });
});
