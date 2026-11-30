const SESSION_COOKIE = "volt_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// HttpOnly: page scripts can't read it. SameSite=Lax: not sent on cross-site
// POSTs. Secure: HTTPS only, except plain-http local development.
const cookieOptions = (req) => ({
  httpOnly: true,
  sameSite: "lax",
  secure: req.secure || process.env.NODE_ENV === "production",
  path: "/",
});

const setSessionCookie = (req, res, token) =>
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions(req), maxAge: SESSION_TTL_MS });

const clearSessionCookie = (req, res) => res.clearCookie(SESSION_COOKIE, cookieOptions(req));

const readSessionCookie = (req) => {
  for (const part of (req.headers.cookie || "").split(";")) {
    const separator = part.indexOf("=");
    if (separator > 0 && part.slice(0, separator).trim() === SESSION_COOKIE) {
      return part.slice(separator + 1).trim() || null;
    }
  }
  return null;
};

module.exports = { SESSION_TTL_MS, setSessionCookie, clearSessionCookie, readSessionCookie };
