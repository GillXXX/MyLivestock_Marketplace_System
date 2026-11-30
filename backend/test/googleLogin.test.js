const test = require("node:test");
const assert = require("node:assert");
const { installFakeDb, fakeRes } = require("./helpers");

const db = installFakeDb();
const googleAuth = require("../utils/googleAuth");
const { googleLogin } = require("../controllers/authController");

const claims = {
  sub: "google-123",
  email: "person@example.com",
  email_verified: true,
  name: "Test Person",
  picture: "https://example.com/photo.jpg",
};
const account = { id: 7, email: claims.email, full_name: "Test Person", role: "buyer", is_active: 1 };

const signIn = async (profile, users) => {
  db.reset();
  googleAuth.verifyGoogleCode = async () => profile;
  db.respond = (sql, params) => {
    if (sql.includes("WHERE google_sub = ?")) return [users.filter((u) => u.google_sub === params[0])];
    if (sql.includes("WHERE email = ?")) return [users.filter((u) => u.email === params[0])];
    return [[]];
  };
  const res = fakeRes();
  await googleLogin({ body: { code: "abc", intent: "login" }, get: () => "", ip: "127.0.0.1" }, res);
  return res;
};

test("rejects a code or token Google does not accept", async () => {
  const res = await signIn(null, []);
  assert.strictEqual(res.statusCode, 401);
});

test("rejects an unverified Google email", async () => {
  const res = await signIn({ ...claims, email_verified: false }, [account]);
  assert.strictEqual(res.statusCode, 400);
});

test("finds a linked account by sub even after the email changes", async () => {
  const res = await signIn({ ...claims, email: "new@example.com" }, [{ ...account, google_sub: claims.sub }]);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.body.user.id, 7);
});

test("links an existing account by verified email on first Google sign-in", async () => {
  const res = await signIn(claims, [{ ...account, google_sub: null }]);
  assert.strictEqual(res.statusCode, 200);
  const link = db.queries.find((q) => q.sql.includes("SET google_sub"));
  assert.strictEqual(link.params[0], claims.sub);
});

test("refuses an email already linked to a different Google identity", async () => {
  const res = await signIn(claims, [{ ...account, google_sub: "someone-else" }]);
  assert.strictEqual(res.statusCode, 409);
});

test("a new Google user gets a sign-up step and no account yet", async () => {
  const res = await signIn(claims, []);
  assert.strictEqual(res.body.needsRole, true);
  assert.ok(!db.queries.some((q) => q.sql.includes("INSERT INTO users")));
});
