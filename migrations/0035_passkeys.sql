-- Sign-in with the fingerprint (or face, or the phone's own lock), an option each person
-- turns on in Compte (09/12/2026): a WebAuthn passkey made by the phone. The fingerprint
-- never leaves the phone; the server keeps only the public key that checks the phone's
-- signature. Not synced. A passkey works only while the person's token_version is the one
-- it was made with: a reset of their code by the owner or an admin, or turning the account
-- off, revokes it (src/passkeys.js).
CREATE TABLE passkeys (
  id TEXT PRIMARY KEY,              -- the credential id (base64url)
  user_id TEXT NOT NULL,
  public_key TEXT NOT NULL,         -- SubjectPublicKeyInfo, base64url
  alg INTEGER NOT NULL,             -- COSE: -7 (ES256) or -257 (RS256)
  sign_count INTEGER NOT NULL DEFAULT 0,
  token_version INTEGER NOT NULL,
  label TEXT,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
);
CREATE INDEX passkeys_user ON passkeys (user_id);

-- Challenges already answered (each one works once). Challenges are signed by the server
-- and never stored before use, so asking for one writes nothing.
CREATE TABLE passkey_challenges (
  id TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
