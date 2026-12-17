// Security tests: each one tries an attack on the real VOLT app (every
// route, middleware and security setting of server.js, with a stand-in for
// the database) and checks that it's stopped. Run with: npm run test:security

const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const jwt = require("jsonwebtoken");
const { installFakeDb, tokenFor, fakeRes } = require("./helpers");

const db = installFakeDb();
process.env.VOLT_NO_LISTEN = "1";
// The stand-in database only answers the queries these tests need, so a
// controller that goes on past the security check logs its own error. Each
// test checks the outcome itself; those logs only add noise to the report.
console.error = () => {};
const app = require("../server");
const { PUBLIC_UPLOAD_DIR } = require("../utils/storage");
const { signedFileUrl, isValidSignedRequest } = require("../utils/privateFiles");
const { setSessionCookie } = require("../utils/sessionCookie");
const { completeRegistration } = require("../controllers/authController");

let server;
let base;
before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

// Accounts the fake database knows. A session is open for each.
const ACCOUNTS = {
  1: { role: "buyer", is_active: 1 },
  2: { role: "farmer", is_active: 1 },
  3: { role: "admin", is_active: 1 },
};
let loginUsers = [];
beforeEach(() => {
  db.reset();
  loginUsers = [];
  db.respond = (sql, params) => {
    if (sql.includes("SELECT role, is_active FROM users")) return [[ACCOUNTS[params[0]]].filter(Boolean)];
    if (sql.includes("FROM user_sessions")) return [[{ user_id: params[1] }]];
    if (sql.includes("FROM users WHERE email = ?")) return [loginUsers];
    if (sql.includes("system_settings")) return [[{ admin_notifications: 1 }]];
    return [[]];
  };
});

const cookieFor = (id, extra = {}) => `volt_session=${tokenFor({ id, role: ACCOUNTS[id].role, ...extra })}`;
const call = (method, url, { cookie, headers = {}, body } = {}) =>
  fetch(base + url, {
    method,
    headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body && !(body instanceof FormData) ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: body ? (body instanceof FormData ? body : JSON.stringify(body)) : undefined,
  });

let loginAttempts = 0;
const login = (email, password) => {
  loginAttempts += 1;
  return call("POST", "/api/auth/login", { body: { email, password } });
};

// ---------- 1. Signing in and sessions ----------

test("A page that needs an account refuses a visitor who isn't signed in (401)", async () => {
  const res = await call("GET", "/api/buyer-transactions");
  assert.equal(res.status, 401);
});

test("A forged session (signed with a wrong key) is refused (401)", async () => {
  const forged = jwt.sign({ id: 3, role: "admin", usid: "x" }, "guessed-secret");
  const res = await call("GET", "/api/admin/settings", { cookie: `volt_session=${forged}` });
  assert.equal(res.status, 401);
});

test("A stolen token sent in a header instead of the HttpOnly cookie is ignored (401)", async () => {
  const token = tokenFor({ id: 1, role: "buyer" });
  const res = await call("GET", "/api/buyer-transactions", { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(res.status, 401);
});

test("A session that was signed out can't be used again (401)", async () => {
  const cookie = cookieFor(1);
  db.respond = (sql, params) => {
    if (sql.includes("SELECT role, is_active FROM users")) return [[ACCOUNTS[1]]];
    if (sql.includes("FROM user_sessions")) return [[]]; // the session row was deleted at sign-out
    return [[]];
  };
  const res = await call("GET", "/api/buyer-transactions", { cookie });
  assert.equal(res.status, 401);
});

test("A deactivated account is locked out even with a valid session (403)", async () => {
  ACCOUNTS[9] = { role: "buyer", is_active: 0 };
  const res = await call("GET", "/api/buyer-transactions", { cookie: cookieFor(9) });
  delete ACCOUNTS[9];
  assert.equal(res.status, 403);
});

test("The session cookie can't be read by page scripts and isn't sent by other sites", () => {
  const res = fakeRes();
  setSessionCookie({ secure: true }, res, "token");
  assert.equal(res.cookieSet.options.httpOnly, true);
  assert.equal(res.cookieSet.options.sameSite, "lax");
  assert.equal(res.cookieSet.options.secure, true);
});

// ---------- 2. Roles: each user only reaches their own pages ----------

test("A buyer can't open the admin settings (403)", async () => {
  const res = await call("GET", "/api/admin/settings", { cookie: cookieFor(1) });
  assert.equal(res.status, 403);
});

test("A farmer can't use the MAO verification pages (403)", async () => {
  const res = await call("GET", "/api/admin/verification", { cookie: cookieFor(2) });
  assert.equal(res.status, 403);
});

test("A farmer can't complete a buyer's deal (403)", async () => {
  const res = await call("PUT", "/api/buyer-transactions/5/confirm", { cookie: cookieFor(2) });
  assert.equal(res.status, 403);
});

test("Editing the role inside the session to 'admin' doesn't make a buyer an admin (403)", async () => {
  // The role is always read from the database, never trusted from the token.
  const res = await call("GET", "/api/admin/settings", { cookie: cookieFor(1, { role: "admin" }) });
  assert.equal(res.status, 403);
});

test("A buyer can't complete another buyer's deal (403)", async () => {
  const base = db.respond;
  db.respond = (sql, params) => {
    if (sql.includes("FROM transactions t")) return [[{ id: 5, buyer_id: 77, status: "Pending" }]];
    return base(sql, params);
  };
  const res = await call("PUT", "/api/buyer-transactions/5/confirm", { cookie: cookieFor(1) });
  assert.equal(res.status, 403);
});

// ---------- 3. Passwords and accounts ----------

test("SQL injection in the login form doesn't get in (the input is never part of the SQL)", async () => {
  const payload = "' OR '1'='1' -- ";
  const res = await login(payload, payload);
  assert.equal(res.status, 401);
  const lookup = db.queries.find((q) => q.sql.includes("FROM users WHERE email = ?"));
  assert.ok(!lookup.sql.includes(payload));
  assert.deepEqual(lookup.params, [payload]);
});

test("No database query in the code puts user input directly into SQL text", () => {
  const dirs = ["controllers", "utils", "middleware", "routes"].map((d) => path.join(__dirname, "..", d));
  const offenders = [];
  for (const dir of dirs) {
    for (const name of fs.readdirSync(dir).filter((n) => n.endsWith(".js"))) {
      const source = fs.readFileSync(path.join(dir, name), "utf8");
      // A template-string query that inserts anything taken from the request.
      if (/query\(\s*`[^`]*\$\{\s*req\./.test(source) || /query\(\s*["'][^"']*["']\s*\+\s*req\./.test(source)) {
        offenders.push(name);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test("A wrong password and an unknown email give the same answer, so accounts can't be guessed", async () => {
  const unknown = await login("nobody@example.com", "Whatever123!");
  loginUsers = [{ id: 1, email: "juan@example.com", password: await require("bcryptjs").hash("Right-Pass1", 10), is_active: 1 }];
  const wrong = await login("juan@example.com", "Wrong-Pass1");
  assert.equal(unknown.status, 401);
  assert.equal(wrong.status, 401);
  assert.equal((await unknown.json()).message, (await wrong.json()).message);
});

test("Guessing passwords is blocked after 10 tries in 15 minutes (429)", async () => {
  const statuses = {};
  while (loginAttempts < 11) {
    const res = await login("juan@example.com", `guess-${loginAttempts}`);
    statuses[loginAttempts] = res.status;
  }
  assert.equal(statuses[10], 401); // the 10th wrong try is still answered
  assert.equal(statuses[11], 429); // the 11th is blocked
});

test("Passwords are stored as a bcrypt hash, never as written", async () => {
  db.respond = (sql) => {
    if (sql.includes("FROM registration_codes")) return [[{ id: 1, verified: 1, otp_expires_at: new Date(Date.now() + 6e5) }]];
    if (sql.includes("SELECT id FROM users WHERE email")) return [[]];
    if (sql.startsWith("INSERT INTO users")) return [{ insertId: 50 }];
    return [[]];
  };
  const res = fakeRes();
  await completeRegistration(
    {
      body: {
        email: "new@example.com",
        role: "buyer",
        fullName: "Ana Reyes",
        phone: "09171234567",
        password: "Strong-Pass1",
        confirmPassword: "Strong-Pass1",
        privacyConsent: true,
      },
    },
    res
  );
  const insert = db.queries.find((q) => q.sql.trim().startsWith("INSERT INTO users"));
  const stored = insert.params[5];
  assert.notEqual(stored, "Strong-Pass1");
  assert.match(stored, /^\$2[aby]\$10\$/);
});

test("A weak password is refused when creating an account", async () => {
  const res = fakeRes();
  await completeRegistration(
    {
      body: {
        email: "new@example.com",
        role: "buyer",
        fullName: "Ana Reyes",
        phone: "09171234567",
        password: "12345678",
        confirmPassword: "12345678",
        privacyConsent: true,
      },
    },
    res
  );
  assert.equal(res.statusCode, 400);
});

test("Nobody can sign up as an admin or MAO staff", async () => {
  const res = fakeRes();
  await completeRegistration(
    {
      body: {
        email: "new@example.com",
        role: "admin",
        fullName: "Ana Reyes",
        phone: "09171234567",
        password: "Strong-Pass1",
        confirmPassword: "Strong-Pass1",
        privacyConsent: true,
      },
    },
    res
  );
  assert.equal(res.statusCode, 400);
});

// ---------- 4. Uploaded files ----------

const uploadedNow = () => new Set(fs.existsSync(PUBLIC_UPLOAD_DIR) ? fs.readdirSync(PUBLIC_UPLOAD_DIR) : []);

test("A web page (.html) can't be uploaded as a profile photo", async () => {
  const before = uploadedNow();
  const form = new FormData();
  form.append("profile_image", new Blob(["<script>alert(1)</script>"], { type: "text/html" }), "evil.html");
  const res = await call("PUT", "/api/farmer/profile", { cookie: cookieFor(2), body: form });
  assert.equal(res.status, 400);
  assert.match((await res.json()).message, /must be an image/);
  const added = [...uploadedNow()].filter((n) => !before.has(n));
  added.forEach((n) => fs.rmSync(path.join(PUBLIC_UPLOAD_DIR, n), { force: true }));
  assert.deepEqual(added, []);
});

test("A file named .html but claiming to be a picture is saved as .png, so it can never run as a page", async () => {
  const before = uploadedNow();
  const form = new FormData();
  form.append("profile_image", new Blob(["<script>alert(1)</script>"], { type: "image/png" }), "evil.html");
  await call("PUT", "/api/farmer/profile", { cookie: cookieFor(2), body: form });
  const added = [...uploadedNow()].filter((n) => !before.has(n));
  added.forEach((n) => fs.rmSync(path.join(PUBLIC_UPLOAD_DIR, n), { force: true }));
  assert.equal(added.length, 1);
  assert.match(added[0], /^upload-[\w-]+\.png$/);
});

// ---------- 5. Private documents (IDs, certificates, travel permits) ----------

test("Private documents can't be opened without a signed link (404)", async () => {
  const res = await call("GET", "/private-files/upload-1-abc.pdf");
  assert.equal(res.status, 404);
});

test("A signed document link stops working if it's altered or has expired", () => {
  const url = new URL("http://x" + signedFileUrl("upload-1-abc.pdf"));
  const expires = url.searchParams.get("expires");
  const sig = url.searchParams.get("sig");
  assert.equal(isValidSignedRequest("upload-1-abc.pdf", expires, sig), true);
  assert.equal(isValidSignedRequest("upload-2-abc.pdf", expires, sig), false); // another file
  assert.equal(isValidSignedRequest("upload-1-abc.pdf", String(Number(expires) + 3600), sig), false); // longer
  assert.equal(isValidSignedRequest("upload-1-abc.pdf", "1000", sig), false); // expired
});

test("A document link can't reach other files on the server (path traversal)", async () => {
  assert.equal(isValidSignedRequest("../.env", "9999999999", "x"), false);
  const res = await call("GET", "/private-files/..%2F.env?expires=9999999999&sig=x");
  assert.equal(res.status, 404);
});

// ---------- 6. Browser protections ----------

test("Every page carries the security headers", async () => {
  const res = await call("GET", "/api/health");
  const csp = res.headers.get("content-security-policy") || "";
  assert.match(csp, /script-src 'self'/); // injected scripts (XSS) don't run
  assert.match(csp, /frame-ancestors 'self'/); // other sites can't frame VOLT (clickjacking)
  assert.match(csp, /object-src 'none'/);
  assert.equal(res.headers.get("x-frame-options"), "SAMEORIGIN");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.match(res.headers.get("strict-transport-security") || "", /max-age=\d+/); // HTTPS only
  assert.equal(res.headers.get("x-powered-by"), null); // doesn't advertise the server software
  assert.doesNotMatch(csp, /'unsafe-inline'/); // no inline scripts or styles at all
});

test("An address that doesn't exist gets VOLT's own 404 with the same protections", async () => {
  const res = await call("GET", "/api/no-such-page");
  assert.equal(res.status, 404);
  assert.match(res.headers.get("content-security-policy") || "", /frame-ancestors 'self'/);
});

test("Other websites can't call the VOLT API with a signed-in user's session (CORS)", async () => {
  const res = await call("GET", "/api/buyer-transactions", {
    cookie: cookieFor(1),
    headers: { Origin: "https://evil.example.com" },
  });
  assert.notEqual(res.headers.get("access-control-allow-origin"), "https://evil.example.com");
});
