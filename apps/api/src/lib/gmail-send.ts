import { createDecipheriv } from "node:crypto";
import { pool } from "@workspace/db";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const GMAIL_SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";

function decryptRefreshToken(row: any): string {
  const key = Buffer.from(process.env.GOOGLE_TOKEN_ENCRYPTION_KEY || "", "base64");
  if (key.length !== 32) throw new Error("GOOGLE_TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(row.refresh_token_iv, "base64"));
  decipher.setAuthTag(Buffer.from(row.refresh_token_auth_tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(row.refresh_token_ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

async function getGmailAccessToken(): Promise<string> {
  const result = await pool.query("SELECT * FROM gmail_oauth_tokens WHERE id=1");
  const row = result.rows[0];
  if (!row) throw new Error("Gmail no está conectado. Conecta primero tu cuenta de Google.");
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID || "",
      client_secret: process.env.GOOGLE_CLIENT_SECRET || "",
      refresh_token: decryptRefreshToken(row),
      grant_type: "refresh_token",
    }),
  });
  const data = await response.json() as any;
  if (!response.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || "No se pudo renovar el acceso a Gmail");
  }
  return data.access_token;
}

function encodeHeader(value: string): string {
  const safeValue = value.replace(/[\r\n]/g, " ");
  return "=?UTF-8?B?" + Buffer.from(safeValue, "utf8").toString("base64") + "?=";
}

export async function sendGmailEmail({ to, subject, text }: { to: string; subject: string; text: string }) {
  if (!to || /[\r\n]/.test(to)) throw new Error("EXPENSES_EMAIL_TO no contiene una dirección válida");
  const token = await getGmailAccessToken();
  const body = Buffer.from(text, "utf8").toString("base64").replace(/.{1,76}/g, "$&\r\n").trim();
  const rawMessage = [
    "To: " + to,
    "Subject: " + encodeHeader(subject),
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    body,
  ].join("\r\n");
  const raw = Buffer.from(rawMessage, "utf8").toString("base64url");
  const response = await fetch(GMAIL_SEND_URL, {
    method: "POST",
    headers: {
      authorization: "Bearer " + token,
      "content-type": "application/json",
    },
    body: JSON.stringify({ raw }),
  });
  const data = await response.json() as any;
  if (!response.ok) {
    const detail = data.error?.message || data.error_description || "HTTP " + response.status;
    throw new Error("Gmail no pudo enviar el correo: " + detail);
  }
}
