const { OAuth2Client } = require("google-auth-library");

// The browser's Google popup returns a one-time code. It is exchanged here,
// with the Client Secret that never leaves the server, for a signed ID token.
// "postmessage" is the redirect URI Google requires for the popup flow.
//
// verifyIdToken checks the token's signature against Google's public keys,
// its issuer (iss), that it was made for this app (aud) and its expiry (exp).
// Returns the token's claims, or null if Google rejects the code or token.
const verifyGoogleCode = async (code) => {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const client = new OAuth2Client(clientId, process.env.GOOGLE_CLIENT_SECRET, "postmessage");

  try {
    const { tokens } = await client.getToken(code);
    if (!tokens.id_token) return null;

    const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: clientId });
    return ticket.getPayload() || null;
  } catch (error) {
    // invalid_grant is a bad or expired code, and a failed verifyIdToken has
    // no HTTP response. A network failure or wrong Client Secret is our
    // problem and should surface as a 500.
    const isNetworkError = Boolean(error.code) && !error.response;
    const isBadCode = error.response?.data?.error === "invalid_grant";
    if (isBadCode || (!error.response && !isNetworkError)) {
      console.error("Google rejected the sign-in:", error.message);
      return null;
    }
    throw error;
  }
};

module.exports = { verifyGoogleCode };
