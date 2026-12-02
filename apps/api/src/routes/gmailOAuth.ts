import { Router, type IRouter, type Request } from "express";
import { randomBytes, createCipheriv, createHash } from "node:crypto";
import { pool } from "@workspace/db";
import { basicAuth } from "../middlewares/auth";
import { shouldInitializeGmailHistoryCursor } from "../lib/gmail-sync-policy.js";

const router: IRouter = Router();

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GMAIL_SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.send",
].join(" ");

function getRedirectUri(): string {
  return process.env.GOOGLE_REDIRECT_URI
    || "https://rental-admin-api.vercel.app/api/gmail/oauth/callback";
}

function encryptRefreshToken(refreshToken: string) {
  const rawKey = process.env.GOOGLE_TOKEN_ENCRYPTION_KEY;
  if (!rawKey) throw new Error("GOOGLE_TOKEN_ENCRYPTION_KEY is not configured");
  const key = Buffer.from(rawKey, "base64");
  if (key.length !== 32) throw new Error("GOOGLE_TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key");

  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(refreshToken, "utf8"), cipher.final()]);
  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
  };
}

// Start is protected by the app's existing Basic Auth. Google redirects to the
// callback below, which is intentionally public so Google's server can reach it.
router.get("/start", basicAuth, async (_req, res) => {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) {
    res.status(503).send("Gmail OAuth is not configured: GOOGLE_CLIENT_ID is missing.");
    return;
  }

  const state = randomBytes(32).toString("hex");
  const stateHash = createHash("sha256").update(state).digest("hex");
  await pool.query(`CREATE TABLE IF NOT EXISTS gmail_oauth_states (
    state_hash text PRIMARY KEY,
    expires_at timestamptz NOT NULL
  )`);
  await pool.query("DELETE FROM gmail_oauth_states WHERE expires_at <= now()");
  await pool.query(
    "INSERT INTO gmail_oauth_states (state_hash, expires_at) VALUES ($1, now() + interval '10 minutes')",
    [stateHash]
  );

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getRedirectUri(),
    response_type: "code",
    scope: GMAIL_SCOPES,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });

  res.redirect(`${GOOGLE_AUTH_URL}?${params.toString()}`);
});

router.get("/callback", async (req, res) => {
  const { code, state, error } = req.query;
  if (error) {
    res.status(400).send(`Google authorization failed: ${String(error)}`);
    return;
  }

  if (typeof state !== "string") {
    res.status(400).send("Invalid or expired OAuth state. Start the Gmail connection again.");
    return;
  }
  const stateHash = createHash("sha256").update(state).digest("hex");
  await pool.query(`CREATE TABLE IF NOT EXISTS gmail_oauth_states (
    state_hash text PRIMARY KEY,
    expires_at timestamptz NOT NULL
  )`);
  const consumedState = await pool.query(
    "DELETE FROM gmail_oauth_states WHERE state_hash = $1 AND expires_at > now() RETURNING state_hash",
    [stateHash]
  );
  if (consumedState.rowCount !== 1) {
    res.status(400).send("Invalid or expired OAuth state. Start the Gmail connection again.");
    return;
  }
  if (typeof code !== "string") {
    res.status(400).send("Google did not return an authorization code.");
    return;
  }

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    res.status(503).send("Gmail OAuth is not configured: Google client credentials are missing.");
    return;
  }

  try {
    const tokenResponse = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: getRedirectUri(),
        grant_type: "authorization_code",
      }),
    });

    const tokenData = await tokenResponse.json() as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
      error?: string;
      error_description?: string;
    };

    if (!tokenResponse.ok) {
      console.error("Google OAuth token exchange failed:", tokenData.error);
      res.status(502).send("Google rejected the OAuth code. Check the OAuth client and redirect URI, then try again.");
      return;
    }
    if (!tokenData.refresh_token) {
      res.status(400).send("Google did not issue a refresh token. Revoke the existing Rental Ledger grant in your Google Account and reconnect.");
      return;
    }

    const encrypted = encryptRefreshToken(tokenData.refresh_token);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS gmail_oauth_tokens (
        id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        refresh_token_ciphertext text NOT NULL,
        refresh_token_iv text NOT NULL,
        refresh_token_auth_tag text NOT NULL,
        scope text,
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await pool.query(
      `INSERT INTO gmail_oauth_tokens
        (id, refresh_token_ciphertext, refresh_token_iv, refresh_token_auth_tag, scope, updated_at)
       VALUES (1, $1, $2, $3, $4, now())
       ON CONFLICT (id) DO UPDATE SET
         refresh_token_ciphertext = EXCLUDED.refresh_token_ciphertext,
         refresh_token_iv = EXCLUDED.refresh_token_iv,
         refresh_token_auth_tag = EXCLUDED.refresh_token_auth_tag,
         scope = EXCLUDED.scope,
         updated_at = now()`,
      [encrypted.ciphertext, encrypted.iv, encrypted.authTag, tokenData.scope ?? GMAIL_SCOPES],
    );

    // A reconnect must never advance the incremental-sync cursor: doing so would
    // silently skip Gmail messages received since the previous successful sync.
    try {
      await pool.query(`CREATE TABLE IF NOT EXISTS gmail_sync_state (
        id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        history_id text,
        last_success_at timestamptz,
        last_attempt_at timestamptz,
        last_error text,
        updated_at timestamptz NOT NULL DEFAULT now()
      )`);
      await pool.query("ALTER TABLE gmail_sync_state ADD COLUMN IF NOT EXISTS history_id text");
      const existingState = await pool.query("SELECT history_id FROM gmail_sync_state WHERE id=1");
      if (shouldInitializeGmailHistoryCursor(existingState.rows[0]?.history_id)) {
        const profileResponse = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", {
          headers: { authorization: `Bearer ${tokenData.access_token}` },
        });
        if (profileResponse.ok) {
          const profile = await profileResponse.json() as { historyId?: string };
          if (profile.historyId) {
            // COALESCE also protects against concurrent OAuth callbacks/syncs.
            await pool.query(
              "INSERT INTO gmail_sync_state(id,history_id) VALUES(1,$1) ON CONFLICT(id) DO UPDATE SET history_id=COALESCE(gmail_sync_state.history_id,EXCLUDED.history_id),updated_at=now()",
              [profile.historyId],
            );
          }
        } else {
          console.warn("Could not initialize Gmail history cursor: profile request failed.");
        }
      }
    } catch (profileError) {
      console.warn("Could not initialize Gmail history cursor:", profileError instanceof Error ? profileError.message : "Unknown error");
    }

    const frontend = process.env.GOOGLE_FRONTEND_URL;
    if (frontend) {
      res.redirect(302, frontend.replace(/\/$/, "") + "/imports?gmail=connected");
      return;
    }
    res.status(200).send("Gmail has been connected to Rental Ledger. You can close this window.");
  } catch (err) {
    console.error("Gmail OAuth callback failed:", err instanceof Error ? err.message : "Unknown error");
    res.status(500).send("Could not complete Gmail connection. Check the API logs and try again.");
  }
});

export default router;
