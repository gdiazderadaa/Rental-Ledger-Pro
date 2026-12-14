import { Router } from "express";
import { createHash, randomBytes } from "node:crypto";
import { createDecipheriv, timingSafeEqual } from "node:crypto";
import { pool } from "@workspace/db";
import { accountingDateForReservation, calculateReceivedAmount, calculateReservationAmounts, autoCreateCleaning } from "./reservations";
import { getCleaningCostFromDB } from "../lib/pricing";
import { parseGmailMessage } from "../lib/gmail-parser.js";
import { enqueueReservationNotification } from "../lib/reservation-notifications";
import { fetchAvailableGmailMessages } from "../lib/gmail-sync-utils.js";
import { generateDueRecurringExpenses } from "../lib/recurring-expenses";
import { runNukiAccessCodeReminders } from "../lib/nuki-access-code-reminders";
import { logger } from "../lib/logger";

const router = Router();
export const gmailPublicRouter = Router();
const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
const TOKEN_URL = "https://oauth2.googleapis.com/token";

function decryptRefreshToken(row: any): string {
  const rawKey = process.env.GOOGLE_TOKEN_ENCRYPTION_KEY || "";
  const key = Buffer.from(rawKey, "base64");
  if (key.length !== 32) throw new Error("GOOGLE_TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(row.refresh_token_iv, "base64"));
  decipher.setAuthTag(Buffer.from(row.refresh_token_auth_tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(row.refresh_token_ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

async function gmailAccessToken(): Promise<string> {
  const result = await pool.query("SELECT * FROM gmail_oauth_tokens WHERE id=1");
  const row = result.rows[0];
  if (!row) throw new Error("Gmail no está conectado. Conecta primero tu cuenta de Google.");
  const refreshToken = decryptRefreshToken(row);
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID || "",
      client_secret: process.env.GOOGLE_CLIENT_SECRET || "",
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  const data = await response.json() as any;
  if (!response.ok || !data.access_token) throw new Error(data.error_description || data.error || "No se pudo renovar el acceso a Gmail");
  return data.access_token;
}

async function gmailFetch(path: string, token: string) {
  const response = await fetch(GMAIL + path, { headers: { authorization: `Bearer ${token}` } });
  const data = await response.json() as any;
  if (!response.ok) { const error:any = new Error(data.error?.message || `Gmail API error ${response.status}`); error.status=response.status; throw error; }
  return data;
}

function header(message: any, name: string) {
  return String(message.payload?.headers?.find((h: any) => h.name?.toLowerCase() === name.toLowerCase())?.value || "");
}
async function listGmailMessages(from: string, to: string, platform?: string) {
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(from) || !/^20\d{2}-\d{2}-\d{2}$/.test(to) || from > to) throw new Error("Rango de fechas no válido");
  const token = await gmailAccessToken();
  const after = from.replace(/-/g, "/");
  const beforeDate = new Date(to + "T00:00:00Z"); beforeDate.setUTCDate(beforeDate.getUTCDate()+1);
  const before = beforeDate.toISOString().slice(0,10).replace(/-/g, "/");
  let pageToken = "";
  const ids: any[] = [];
  do {
    const query = new URLSearchParams({ q: `after:${after} before:${before} -in:trash -in:spam`, maxResults: "100" });
    if (pageToken) query.set("pageToken", pageToken);
    const page = await gmailFetch(`/messages?${query}`, token);
    ids.push(...(page.messages || []));
    pageToken = page.nextPageToken || "";
  } while (pageToken && ids.length < 1000);
  const messages = [];
  for (const item of ids.slice(0,1000)) {
    try {
      const message = await gmailFetch(`/messages/${encodeURIComponent(item.id)}?format=full`, token);
      const parsed = parseGmailMessage(message);
      if (parsed && (!platform || parsed.platform === platform)) messages.push({ message, parsed });
    } catch (error) {
      // Gmail may remove a message between list and get (or it may leave the mailbox).
      // A missing message must not abort the rest of the mailbox scan.
      if ((error as any)?.status !== 404) throw error;
    }
  }
  return messages;
}


async function listGmailHistoryMessageIds(startHistoryId: string) {
  const token = await gmailAccessToken();
  const ids = new Set<string>();
  let pageToken = "";
  let latestHistoryId = startHistoryId;
  do {
    // Omit historyTypes to receive all history records, including label changes.
    // Moving an existing message between folders/labels does not create messageAdded.
    const params = new URLSearchParams({ startHistoryId, maxResults: "500" });
    if (pageToken) params.set("pageToken", pageToken);
    const page = await gmailFetch(`/history?${params.toString()}`, token);
    for (const entry of page.history || []) {
      for (const change of [
        ...(entry.messagesAdded || []),
        ...(entry.labelsAdded || []),
        ...(entry.labelsRemoved || []),
      ]) {
        if (change.message?.id) ids.add(String(change.message.id));
      }
    }
    latestHistoryId = String(page.historyId || latestHistoryId);
    pageToken = page.nextPageToken || "";
  } while (pageToken);
  return { ids: [...ids], historyId: latestHistoryId };
}

async function getParsedGmailMessagesByIds(ids: string[]) {
  const token = await gmailAccessToken();
  return fetchAvailableGmailMessages(
    ids,
    (id) => gmailFetch(`/messages/${encodeURIComponent(id)}?format=full`, token),
    parseGmailMessage,
  );
}

async function persistGmailReview(message: any, payload: any, reason?: string) {
  const receivedAt = new Date(Number(message.internalDate || Date.now())).toISOString();
  const finalReason = reason || payload.reason || "Datos incompletos; requiere revisión manual.";
  const finalPayload = { ...payload, status: "review", reason: finalReason };
  await pool.query(
    "INSERT INTO reservation_email_messages(provider_message_id,internet_message_id,platform,external_reservation_id,event_type,received_at,subject,sender,status,parsed_payload,error,processed_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'review',$9::jsonb,$10,now()) ON CONFLICT(provider_message_id) DO UPDATE SET platform=EXCLUDED.platform,external_reservation_id=EXCLUDED.external_reservation_id,event_type=EXCLUDED.event_type,received_at=EXCLUDED.received_at,subject=EXCLUDED.subject,sender=EXCLUDED.sender,status='review',parsed_payload=EXCLUDED.parsed_payload,error=EXCLUDED.error,processed_at=now() WHERE reservation_email_messages.status <> 'processed'",
    ["gmail:" + message.id, header(message,"Message-ID"), payload.platform, payload.externalReservationId, payload.eventType, receivedAt, payload.subject, payload.sender, JSON.stringify(finalPayload), finalReason]
  );
  return finalPayload;
}

router.get("/integrations/gmail/connect", async (_req,res) => {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) return res.status(503).json({error:"Falta GOOGLE_CLIENT_ID en el entorno Preview."});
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
  const redirectUri = process.env.GOOGLE_REDIRECT_URI || "https://rental-admin-api.vercel.app/api/gmail/oauth/callback";
  const params = new URLSearchParams({
    client_id: clientId, redirect_uri: redirectUri, response_type: "code",
    scope: "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send", access_type: "offline",
    prompt: "consent", include_granted_scopes: "true", state,
  });
  res.json({url:"https://accounts.google.com/o/oauth2/v2/auth?"+params.toString()});
});

router.get("/integrations/gmail/status", async (_req,res) => {
  try {
    const token = await gmailAccessToken();
    const profile = await gmailFetch("/profile", token);
    const sync = await pool.query("SELECT last_success_at,last_attempt_at,last_error FROM gmail_sync_state WHERE id=1").catch(()=>({rows:[]}));
    res.json({ connected: true, mailbox: profile.emailAddress || null, lastSyncAt: sync.rows[0]?.last_success_at || null, lastAttemptAt: sync.rows[0]?.last_attempt_at || null, lastError: sync.rows[0]?.last_error || null });
  } catch {
    res.json({ connected: false, mailbox: null, lastSyncAt: null });
  }
});


router.get("/integrations/gmail/history", async (_req,res) => {
  const result = await pool.query("SELECT id,platform,external_reservation_id,event_type,received_at,subject,sender,status,error FROM reservation_email_messages WHERE provider_message_id LIKE 'gmail:%' ORDER BY received_at DESC LIMIT 100");
  res.json(result.rows);
});

router.get("/integrations/gmail/review", async (_req,res) => {
  const result = await pool.query("SELECT id,platform,external_reservation_id,event_type,received_at,subject,sender,error,parsed_payload FROM reservation_email_messages WHERE provider_message_id LIKE 'gmail:%' AND (status='review' OR (status='processed' AND external_reservation_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM reservations r WHERE r.platform=reservation_email_messages.platform AND r.external_reservation_id=reservation_email_messages.external_reservation_id))) ORDER BY received_at DESC LIMIT 100");
  res.json(result.rows);
});
router.post("/integrations/gmail/review/:id/ignore", async (req,res) => {
  const result = await pool.query("UPDATE reservation_email_messages SET status='ignored',processed_at=now() WHERE id=$1 AND provider_message_id LIKE 'gmail:%' AND (status='review' OR (status='processed' AND external_reservation_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM reservations r WHERE r.platform=reservation_email_messages.platform AND r.external_reservation_id=reservation_email_messages.external_reservation_id))) RETURNING id",[Number(req.params.id)]);
  if (!result.rows[0]) return res.status(404).json({error:"Review item not found"});
  res.json({ok:true});
});


router.post("/integrations/gmail/review/:id/reprocess", async (req,res) => {
  try {
    const result = await pool.query("SELECT * FROM reservation_email_messages WHERE id=$1 AND provider_message_id LIKE 'gmail:%' AND (status='review' OR (status='processed' AND external_reservation_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM reservations r WHERE r.platform=reservation_email_messages.platform AND r.external_reservation_id=reservation_email_messages.external_reservation_id)))",[Number(req.params.id)]);
    const item = result.rows[0];
    if (!item) return res.status(404).json({error:"Correo pendiente no encontrado"});
    const p = {...(item.parsed_payload || {}), ...req.body};
    const eventType = item.event_type || p.eventType;
    const externalReservationId = String(p.externalReservationId || item.external_reservation_id || "").trim();
    const cancellationReceivedAt = new Date(item.received_at).toISOString();

    // Cancellation review is intentionally platform-agnostic: the stable key is
    // (platform, external reservation ID), whether the source is Airbnb, Booking or Vrbo.
    if (eventType === "cancelled") {
      if (!item.platform || !externalReservationId) {
        return res.status(400).json({error:"La cancelación no contiene plataforma e identificador de reserva."});
      }
      const existing = await pool.query(
        "SELECT id,status FROM reservations WHERE platform=$1 AND external_reservation_id=$2 LIMIT 1",
        [item.platform, externalReservationId]
      );
      if (!existing.rows[0]) {
        return res.status(409).json({error:"No existe una reserva vinculada con ese identificador. La cancelación sigue pendiente de revisión."});
      }
      const reservationId = Number(existing.rows[0].id);
      const wasAlreadyCancelled = existing.rows[0].status === "cancelled";
      await pool.query(
        "UPDATE reservations SET status='cancelled',gross_amount=0,platform_fee=0,net_amount=0,booking_gross_amount=0,guest_paid_amount=0,cleaning_cost=0,last_synced_at=$1,sync_source='gmail' WHERE id=$2",
        [cancellationReceivedAt,reservationId]
      );
      const processedPayload = {...p, platform:item.platform, externalReservationId, eventType:"cancelled", status:"processed", reason:null};
      await pool.query(
        "UPDATE reservation_email_messages SET status='processed',external_reservation_id=$1,event_type='cancelled',parsed_payload=$2::jsonb,error=NULL,processed_at=now() WHERE id=$3",
        [externalReservationId,JSON.stringify(processedPayload),item.id]
      );
      if (!wasAlreadyCancelled && process.env.INTEGRATION_IMPORT_ALLOW_NOTIFICATIONS === "true") {
        await enqueueReservationNotification(reservationId, "cancelled");
      }
      return res.json({ok:true,status:wasAlreadyCancelled?"already_cancelled":"cancelled",reservationId});
    }

    const guestName = String(p.guestName || "").trim();
    const checkIn = String(p.checkIn || ""), checkOut = String(p.checkOut || "");
    const paid = p.guestPaidAmount === "" || p.guestPaidAmount == null ? NaN : Number(p.guestPaidAmount), guests = Number(p.guestsCount || 1);
    const children = Number(p.childrenCount || 0), babies = Number(p.babiesCount || 0);
    if (!p.externalReservationId || !guestName || !/^20\d{2}-\d{2}-\d{2}$/.test(checkIn) ||
        !/^20\d{2}-\d{2}-\d{2}$/.test(checkOut) || !Number.isFinite(paid) || paid < 0 ||
        !Number.isInteger(guests) || guests < 1 || !Number.isInteger(children) || children < 0 ||
        !Number.isInteger(babies) || babies < 0 || children + babies > guests) return res.status(400).json({error:"Completa huésped, fechas, total pagado e identificador de reserva."});
    const nights = Math.round((Date.parse(checkOut+"T00:00:00Z")-Date.parse(checkIn+"T00:00:00Z"))/86400000);
    if (nights < 1) return res.status(400).json({error:"Las fechas de estancia no son válidas."});
    const existing = await pool.query("SELECT id FROM reservations WHERE platform=$1 AND external_reservation_id=$2 LIMIT 1",[item.platform,p.externalReservationId]);
    const receivedAt = new Date(item.received_at).toISOString();
    const gross = await calculateReceivedAmount(item.platform,paid);
    const bookingDate = receivedAt.slice(0,10);
    const financials = await calculateReservationAmounts(item.platform,bookingDate,checkIn,checkOut,nights,paid,gross);
    const cleaning = await getCleaningCostFromDB(nights,checkOut);
    const accounting = accountingDateForReservation(item.platform,checkIn,checkOut);
    let reservationId:number;
    if (existing.rows[0]) {
      reservationId = Number(existing.rows[0].id);
      await pool.query("UPDATE reservations SET status=CASE WHEN status='cancelled' THEN status ELSE 'active' END,guest_name=$1,booking_date=$2,check_in=$3,check_out=$4,nights=$5,gross_amount=$6,guest_paid_amount=$7,platform_fee=0,net_amount=$6,guests_count=$8,children_count=$9,babies_count=$10,cleaning_cost=$11,year=$12,month=$13,last_synced_at=$14,sync_source='gmail' WHERE id=$15",
        [guestName,receivedAt.slice(0,10),checkIn,checkOut,nights,gross,paid,guests,children,babies,cleaning,accounting.getUTCFullYear(),accounting.getUTCMonth()+1,receivedAt,reservationId]);    } else {
      const inserted=await pool.query("INSERT INTO reservations(platform,status,guest_name,booking_date,check_in,check_out,nights,gross_amount,booking_gross_amount,guest_paid_amount,platform_fee,net_amount,cleaning_cost,guests_count,children_count,babies_count,needs_crib,needs_high_chair,needs_baby_bath,year,month,external_reservation_id,external_confirmation_code,sync_source,last_synced_at) VALUES($1,'active',$2,$3,$4,$5,$6,$7,NULL,$8,0,$7,$9,$10,$11,$12,false,false,false,$13,$14,$15,$15,'gmail',$16) RETURNING id",
        [item.platform,guestName,receivedAt.slice(0,10),checkIn,checkOut,nights,gross,paid,cleaning,guests,children,babies,accounting.getUTCFullYear(),accounting.getUTCMonth()+1,p.externalReservationId,receivedAt]);
      reservationId=Number(inserted.rows[0].id);
    }
    await pool.query("UPDATE reservations SET platform_fee=$1,net_amount=$2 WHERE id=$3",[financials.platformFee,financials.netAmount,reservationId]);
    await autoCreateCleaning(reservationId,checkOut,nights);
    await pool.query("UPDATE reservation_email_messages SET status='processed',parsed_payload=$1::jsonb,error=NULL,processed_at=now() WHERE id=$2",[JSON.stringify({...p,guestName,checkIn,checkOut,guestPaidAmount:paid,guestsCount:guests,childrenCount:children,babiesCount:babies}),item.id]);
    if (process.env.INTEGRATION_IMPORT_ALLOW_NOTIFICATIONS === "true") {
      await enqueueReservationNotification(reservationId, item.event_type === "modified" ? "modified" : "new");
    }
    res.json({ok:true,status:existing.rows[0]?"updated":"imported",reservationId});
  } catch(error) { res.status(400).json({error:(error as Error).message}); }
});

router.post("/integrations/gmail/manual/preview", async (req,res) => {
  try {
    const {from,to,platform} = req.body || {};
    const items = await listGmailMessages(String(from),String(to),platform);
    const rows = [];
    for (const {message,parsed} of items) {
      const prefixedId = "gmail:" + message.id;
      const exists = parsed.externalReservationId ? await pool.query("SELECT id FROM reservations WHERE platform=$1 AND external_reservation_id=$2",[parsed.platform,parsed.externalReservationId]) : {rows:[]};
      const duplicate = exists.rows.length > 0 && parsed.eventType === "new";
      if (!duplicate && parsed.status === "review") await persistGmailReview(message,parsed,parsed.reason);
      rows.push({ ...parsed, messageId: message.id, status: duplicate ? "duplicate" : parsed.status });
    }
    res.json({total:rows.length,newCount:rows.filter(x=>x.status==="ready").length,duplicates:rows.filter(x=>x.status==="duplicate").length,review:rows.filter(x=>x.status==="review").length,items:rows});
  } catch(error) { res.status(400).json({error:(error as Error).message}); }
});

router.post("/integrations/gmail/manual/import", async (req,res) => {
  try {
    if (process.env.INTEGRATION_IMPORT_ENABLED !== "true") return res.status(403).json({error:"La importación está desactivada. Activa INTEGRATION_IMPORT_ENABLED=true solo en Preview para probar."});
    const ids = Array.isArray(req.body?.messageIds) ? req.body.messageIds.filter((x:any)=>typeof x==="string") : [];
    if (!ids.length || ids.length > 200) return res.status(400).json({error:"Selecciona entre 1 y 200 correos."});
    const allowNotifications = process.env.INTEGRATION_IMPORT_ALLOW_NOTIFICATIONS === "true";
    const {platform} = req.body || {};
    // Process the exact Gmail message IDs selected by the caller. Do not re-query
    // by date range: Gmail search windows can exclude valid history results.
    const uniqueIds = [...new Set(ids)];
    const fetched = await getParsedGmailMessagesByIds(uniqueIds);
    const selected = fetched.items.filter(({parsed}:any)=>!platform || parsed.platform === platform);
    const skipped = uniqueIds.length - selected.length;
    const outcomes = [];
    for (const {message,parsed} of selected) {
      if (parsed.bookingRequest || (parsed.platform === "booking" && parsed.externalReservationId && parsed.status === "review")) {
        await persistGmailReview(message,parsed,parsed.reason);
      }
    }
    for (const {message,parsed} of selected) {
      const prefixedId = "gmail:" + message.id;
      let payload: any = { ...parsed };
      let linkedRequestId: number | null = null;
      const receivedAt = new Date(Number(message.internalDate || Date.now())).toISOString();
      const saved = await pool.query("SELECT id,status FROM reservation_email_messages WHERE provider_message_id=$1",[prefixedId]);
      if (saved.rows[0]?.status === "processed") {
        const importedReservation = payload.externalReservationId
          ? await pool.query("SELECT id FROM reservations WHERE platform=$1 AND external_reservation_id=$2 LIMIT 1",[payload.platform,payload.externalReservationId])
          : { rows: [] };
        if (importedReservation.rows[0]) { outcomes.push({messageId:message.id,status:"duplicate"}); continue; }
        // Recover an orphaned email record if a previous run marked it processed without creating its reservation.
      }

      if (payload.bookingRequest && payload.checkIn) {
        const confirmed = await pool.query(
          "SELECT id,external_reservation_id FROM reservations WHERE platform='booking' AND status='active' AND external_reservation_id IS NOT NULL AND check_in=$1 AND booking_date BETWEEN ($2::date - interval '7 days') AND ($2::date + interval '7 days') ORDER BY id DESC LIMIT 3",
          [payload.checkIn,receivedAt.slice(0,10)]
        );
        if (confirmed.rows.length === 1 && payload.guestName && payload.checkOut) {
          const reservationId = Number(confirmed.rows[0].id);
          const nights = Math.round((Date.parse(payload.checkOut+"T00:00:00Z")-Date.parse(payload.checkIn+"T00:00:00Z"))/86400000);
          if (nights > 0) {
            const accounting = accountingDateForReservation("booking",payload.checkIn,payload.checkOut);
            const cleaning = await getCleaningCostFromDB(nights,payload.checkOut);
            await pool.query("UPDATE reservations SET guest_name=$1,check_out=$2,nights=$3,guests_count=$4,children_count=$5,babies_count=$6,cleaning_cost=$7,year=$8,month=$9,last_synced_at=$10 WHERE id=$11 AND status='active'",
              [payload.guestName,payload.checkOut,nights,payload.guestsCount||1,payload.childrenCount||0,payload.babiesCount||0,cleaning,accounting.getUTCFullYear(),accounting.getUTCMonth()+1,receivedAt,reservationId]);
            await autoCreateCleaning(reservationId,payload.checkOut,nights);
            const linkedPayload={...payload,externalReservationId:confirmed.rows[0].external_reservation_id,linkedToConfirmation:true,status:"ready",reason:null};
            await pool.query("INSERT INTO reservation_email_messages(provider_message_id,internet_message_id,platform,external_reservation_id,event_type,received_at,subject,sender,status,parsed_payload,error,processed_at) VALUES($1,$2,'booking',$3,'new',$4,$5,$6,'processed',$7::jsonb,NULL,now()) ON CONFLICT(provider_message_id) DO UPDATE SET status='processed',external_reservation_id=EXCLUDED.external_reservation_id,parsed_payload=EXCLUDED.parsed_payload,error=NULL,processed_at=now()",
              [prefixedId,header(message,"Message-ID"),confirmed.rows[0].external_reservation_id,receivedAt,payload.subject,payload.sender,JSON.stringify(linkedPayload)]);
            outcomes.push({messageId:message.id,status:"linked",reservationId});
            continue;
          }
        }
        if (confirmed.rows.length === 0) {
          const pending = await pool.query(
            "SELECT id,external_reservation_id,parsed_payload FROM reservation_email_messages WHERE platform='booking' AND status='review' AND external_reservation_id IS NOT NULL AND parsed_payload->>'bookingRequest' IS DISTINCT FROM 'true' AND parsed_payload->>'checkIn'=$1 AND received_at BETWEEN ($2::timestamptz - interval '7 days') AND ($2::timestamptz + interval '7 days') ORDER BY received_at DESC LIMIT 20",
            [payload.checkIn,receivedAt]
          );
          const compatible = pending.rows.filter((row:any) => {
            const confirmation = row.parsed_payload || {};
            return (!payload.propertyId || !confirmation.propertyId || payload.propertyId === confirmation.propertyId) &&
              (!payload.unitId || !confirmation.unitId || payload.unitId === confirmation.unitId);
          });
          if (compatible.length === 1) {
            const confirmation = compatible[0];
            const details = confirmation.parsed_payload || {};
            const merged = {
              ...details,
              guestName: payload.guestName || details.guestName,
              checkIn: payload.checkIn || details.checkIn,
              checkOut: payload.checkOut || details.checkOut,
              guestPaidAmount: payload.guestPaidAmount ?? details.guestPaidAmount,
              guestsCount: payload.guestsCount ?? details.guestsCount,
              childrenCount: payload.childrenCount ?? details.childrenCount ?? 0,
              babiesCount: payload.babiesCount ?? details.babiesCount ?? 0,
              externalReservationId: confirmation.external_reservation_id,
              bookingRequest: false,
              eventType: "new",
            };
            const complete = Boolean(merged.guestName && merged.checkIn && merged.checkOut && merged.guestPaidAmount != null && Number.isFinite(Number(merged.guestPaidAmount)));
            if (complete) {
              linkedRequestId = Number(confirmation.id);
              payload = {...merged,status:"ready",reason:null};
            } else {
              const reason = "La solicitud y la confirmación se han localizado, pero todavía faltan datos para importar.";
              await persistGmailReview(message,payload,reason);
              outcomes.push({messageId:message.id,status:"review",reason});
              continue;
            }
          } else {
            const reason = compatible.length > 1
              ? "Hay varias confirmaciones Booking.com compatibles; vinculación manual necesaria."
              : "Solicitud Booking.com pendiente de vincular con una confirmación.";
            await persistGmailReview(message,payload,reason);
            outcomes.push({messageId:message.id,status:"review",reason});
            continue;
          }
        } else {
          const reason = confirmed.rows.length > 1
            ? "Hay varias confirmaciones posibles para esta solicitud; requiere vinculación manual."
            : "La confirmación existe, pero la solicitud no contiene suficientes datos para completar la reserva.";
          await persistGmailReview(message,payload,reason);
          outcomes.push({messageId:message.id,status:"review",reason});
          continue;
        }
      }

      if (payload.platform === "booking" && payload.externalReservationId && payload.checkIn) {
        const requests = await pool.query(
          "SELECT id,parsed_payload FROM reservation_email_messages WHERE platform='booking' AND status='review' AND parsed_payload->>'bookingRequest'='true' AND parsed_payload->>'checkIn'=$1 AND received_at BETWEEN ($2::timestamptz - interval '7 days') AND ($2::timestamptz + interval '7 days') ORDER BY received_at DESC LIMIT 20",
          [payload.checkIn,receivedAt]
        );
        const compatible = requests.rows.filter((row:any) => {
          const request = row.parsed_payload || {};
          return (!payload.propertyId || !request.propertyId || payload.propertyId === request.propertyId) &&
            (!payload.unitId || !request.unitId || payload.unitId === request.unitId);
        });
        if (compatible.length === 1) {
          const request = compatible[0].parsed_payload || {};
          linkedRequestId = Number(compatible[0].id);
          payload = {...payload,guestName:payload.guestName||request.guestName,checkIn:payload.checkIn||request.checkIn,checkOut:payload.checkOut||request.checkOut,guestPaidAmount:payload.guestPaidAmount??request.guestPaidAmount,guestsCount:request.guestsCount??payload.guestsCount,childrenCount:request.childrenCount??payload.childrenCount??0,babiesCount:request.babiesCount??payload.babiesCount??0};
          const complete = Boolean(payload.guestName && payload.checkIn && payload.checkOut && payload.guestPaidAmount != null && Number.isFinite(Number(payload.guestPaidAmount)));
          payload.status = complete ? "ready" : "review";
          payload.reason = complete ? null : "La confirmación se ha vinculado a una solicitud, pero aún faltan datos verificables.";
        } else if (compatible.length > 1) {
          payload.status = "review";
          payload.reason = "Hay varias solicitudes Booking.com compatibles; vinculación manual necesaria.";
        }
      }

      if (payload.status !== "ready" || !payload.externalReservationId) {
        await persistGmailReview(message,payload,payload.reason);
        outcomes.push({messageId:message.id,status:"review",reason:payload.reason}); continue;
      }
      const existing = await pool.query("SELECT id,status FROM reservations WHERE platform=$1 AND external_reservation_id=$2 LIMIT 1",[payload.platform,payload.externalReservationId]);
      let reservationId: number;      if (payload.eventType === "cancelled") {
        if (!existing.rows[0]) {
          const reason = "No existe reserva para cancelar";
          await persistGmailReview(message,payload,reason);
          outcomes.push({messageId:message.id,status:"review",reason}); continue;
        }
        reservationId = Number(existing.rows[0].id);
        const wasAlreadyCancelled = existing.rows[0].status === "cancelled";
        await pool.query("UPDATE reservations SET status='cancelled',gross_amount=0,platform_fee=0,net_amount=0,booking_gross_amount=0,guest_paid_amount=0,cleaning_cost=0,last_synced_at=$1,sync_source='gmail' WHERE id=$2",[receivedAt,reservationId]);
        if (!wasAlreadyCancelled && allowNotifications) await enqueueReservationNotification(reservationId, "cancelled");
      } else {
        const nights = Math.round((Date.parse(payload.checkOut+"T00:00:00Z")-Date.parse(payload.checkIn+"T00:00:00Z"))/86400000);
        if (nights < 1) {
          const reason = "Fechas de estancia no válidas";
          await persistGmailReview(message,payload,reason);
          outcomes.push({messageId:message.id,status:"review",reason}); continue;
        }
        const amount = Number(payload.guestPaidAmount);
        const gross = await calculateReceivedAmount(payload.platform,amount);
        const bookingDate = receivedAt.slice(0,10);
        const financials = await calculateReservationAmounts(payload.platform,bookingDate,payload.checkIn,payload.checkOut,nights,amount,gross);
        const cleaning = await getCleaningCostFromDB(nights,payload.checkOut);
        const accounting = accountingDateForReservation(payload.platform,payload.checkIn,payload.checkOut);
        if (existing.rows[0]) {
          reservationId = Number(existing.rows[0].id);
          await pool.query("UPDATE reservations SET status=CASE WHEN status='cancelled' THEN status ELSE 'active' END,guest_name=$1,booking_date=$2,check_in=$3,check_out=$4,nights=$5,gross_amount=$6,booking_gross_amount=NULL,guest_paid_amount=$7,platform_fee=0,net_amount=$6,guests_count=$8,children_count=$9,babies_count=$10,cleaning_cost=$11,year=$12,month=$13,last_synced_at=$14,sync_source='gmail' WHERE id=$15",
            [payload.guestName,bookingDate,payload.checkIn,payload.checkOut,nights,gross,amount,payload.guestsCount||1,payload.childrenCount||0,payload.babiesCount||0,cleaning,accounting.getUTCFullYear(),accounting.getUTCMonth()+1,receivedAt,reservationId]);
        } else {
          const inserted = await pool.query("INSERT INTO reservations(platform,status,guest_name,booking_date,check_in,check_out,nights,gross_amount,booking_gross_amount,guest_paid_amount,platform_fee,net_amount,cleaning_cost,guests_count,children_count,babies_count,needs_crib,needs_high_chair,needs_baby_bath,year,month,external_reservation_id,external_confirmation_code,sync_source,last_synced_at) VALUES($1,'active',$2,$3,$4,$5,$6,$7,NULL,$8,0,$7,$9,$10,$11,$12,false,false,false,$13,$14,$15,$15,'gmail',$16) RETURNING id",
            [payload.platform,payload.guestName,bookingDate,payload.checkIn,payload.checkOut,nights,gross,amount,cleaning,payload.guestsCount||1,payload.childrenCount||0,payload.babiesCount||0,accounting.getUTCFullYear(),accounting.getUTCMonth()+1,payload.externalReservationId,receivedAt]);
          reservationId = Number(inserted.rows[0].id);
        }
        await pool.query("UPDATE reservations SET platform_fee=$1,net_amount=$2 WHERE id=$3",[financials.platformFee,financials.netAmount,reservationId]);
        await autoCreateCleaning(reservationId,payload.checkOut,nights);
      }
      await pool.query("INSERT INTO reservation_email_messages(provider_message_id,internet_message_id,platform,external_reservation_id,event_type,received_at,subject,sender,status,parsed_payload,error,processed_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'processed',$9::jsonb,NULL,now()) ON CONFLICT(provider_message_id) DO UPDATE SET status='processed',external_reservation_id=EXCLUDED.external_reservation_id,parsed_payload=EXCLUDED.parsed_payload,error=NULL,processed_at=now()",
        [prefixedId,header(message,"Message-ID"),payload.platform,payload.externalReservationId,payload.eventType,receivedAt,payload.subject,payload.sender,JSON.stringify(payload)]);
      if (linkedRequestId) {
        await pool.query("UPDATE reservation_email_messages SET status='processed',external_reservation_id=$1,parsed_payload=parsed_payload || $2::jsonb,error=NULL,processed_at=now() WHERE id=$3",
          [payload.externalReservationId,JSON.stringify({linkedExternalReservationId:payload.externalReservationId,linkedToConfirmation:true}),linkedRequestId]);
      }
      if (allowNotifications && payload.eventType !== "cancelled") {
        await enqueueReservationNotification(reservationId, payload.eventType === "modified" ? "modified" : "new");
      }
      outcomes.push({messageId:message.id,status:existing.rows[0]?"updated":payload.eventType==="cancelled"?"cancelled":"imported",reservationId});
    }
    res.json({outcomes,imported:outcomes.filter(x=>["imported","updated","cancelled","linked"].includes(x.status)).length,review:outcomes.filter(x=>x.status==="review").length,duplicates:outcomes.filter(x=>x.status==="duplicate").length,skipped});
  } catch(error) { res.status(400).json({error:(error as Error).message}); }
});


async function runAutomaticGmailSync() {
  await pool.query(`CREATE TABLE IF NOT EXISTS gmail_sync_state (
    id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    history_id text,
    last_success_at timestamptz,
    last_attempt_at timestamptz,
    last_error text,
    updated_at timestamptz NOT NULL DEFAULT now()
  )`);
  await pool.query("ALTER TABLE gmail_sync_state ADD COLUMN IF NOT EXISTS history_id text");
  await pool.query("INSERT INTO gmail_sync_state(id,last_attempt_at,last_error) VALUES(1,now(),NULL) ON CONFLICT(id) DO UPDATE SET last_attempt_at=now(),last_error=NULL,updated_at=now()");
  const state = await pool.query("SELECT history_id FROM gmail_sync_state WHERE id=1");
  const token = await gmailAccessToken();
  const profile = await gmailFetch("/profile",token);
  const currentHistoryId = String(profile.historyId || "");
  if (!currentHistoryId) throw new Error("Gmail no devolvió un historyId válido.");

  // First run establishes a baseline. Historical imports remain an explicit user action.
  if (!state.rows[0]?.history_id) {
    await pool.query("UPDATE gmail_sync_state SET history_id=$1,last_success_at=now(),last_error=NULL,updated_at=now() WHERE id=1",[currentHistoryId]);
    return { scanned:0, imported:0, review:0, duplicates:0, baselineCreated:true };
  }

  let historyId = String(state.rows[0].history_id);
  let ids: string[] = [];
  try {
    const delta = await listGmailHistoryMessageIds(historyId);
    ids = delta.ids;
    historyId = delta.historyId || currentHistoryId;
  } catch (error) {
    if ((error as any)?.status !== 404) throw error;
    const from = new Date(Date.now()-48*60*60*1000).toISOString().slice(0,10);
    const to = new Date().toISOString().slice(0,10);
    const recent = await listGmailMessages(from,to);
    ids = recent.map(({message}:any)=>String(message.id));
    historyId = currentHistoryId;
  }

  // Optional Preview-only historical re-scan. Set GMAIL_SYNC_RESCAN_DAYS (e.g. 365)
  // to include older reservation emails even when Gmail history has already advanced.
  // Import remains idempotent because the processor checks Gmail message IDs and reservation IDs.
  const rescanDays = Number.parseInt(process.env.GMAIL_SYNC_RESCAN_DAYS || "0", 10);
  if (Number.isFinite(rescanDays) && rescanDays > 0) {
    const from = new Date(Date.now() - Math.min(rescanDays, 3650) * 24 * 60 * 60 * 1000).toISOString().slice(0,10);
    const to = new Date().toISOString().slice(0,10);
    const recent = await listGmailMessages(from, to);
    ids = [...new Set([...ids, ...recent.map(({message}:any)=>String(message.id))])];
  }

  const fetched = await getParsedGmailMessagesByIds(ids);
  const items = fetched.items;
  const recognizedIds = items.map(({message}:any)=>String(message.id));
  const totals = { imported:0, review:0, duplicates:0, skipped:0 };
  if (recognizedIds.length) {
    if (process.env.INTEGRATION_IMPORT_ENABLED !== "true") throw new Error("La importación automática está desactivada: activa INTEGRATION_IMPORT_ENABLED en Preview.");
    const layer = (router as any).stack.find((entry:any)=>entry.route?.path === "/integrations/gmail/manual/import");
    const handler = layer?.route?.stack?.find((entry:any)=>entry.method === "post")?.handle;
    if (!handler) throw new Error("No se encontró el procesador de importación Gmail.");
    for (let offset=0; offset<recognizedIds.length; offset+=200) {
      let responseBody:any, statusCode=200;
      const fakeResponse = {
        status(code:number) { statusCode=code; return this; },
        json(body:any) { responseBody=body; return this; },
      };
      await handler({body:{messageIds:recognizedIds.slice(offset,offset+200)}},fakeResponse);
      if (statusCode>=400) throw new Error(responseBody?.error || "Falló el procesamiento automático de Gmail.");
      totals.imported += responseBody?.imported || 0;
      totals.review += responseBody?.review || 0;
      totals.duplicates += responseBody?.duplicates || 0;
      totals.skipped += responseBody?.skipped || 0;
    }
  }
  await pool.query("UPDATE gmail_sync_state SET history_id=$1,last_success_at=now(),last_error=NULL,updated_at=now() WHERE id=1",[historyId]);
  return { scanned:ids.length, imported:totals.imported, review:totals.review, duplicates:totals.duplicates, skippedUnavailable:fetched.unavailableIds.length + totals.skipped, baselineCreated:false };
}

router.post("/integrations/gmail/sync", async (_req,res) => {
  try { return res.json({ provider:"gmail", ...(await runAutomaticGmailSync()), status:"ok" }); }
  catch(error) { return res.status(500).json({error:(error as Error).message}); }
});

gmailPublicRouter.get("/integrations/cron", async (req,res) => {
  const secret = process.env.CRON_SECRET || "";
  const authorization = String(req.headers.authorization || "");
  const expected = "Bearer " + secret;
  const a=Buffer.from(authorization), b=Buffer.from(expected);
  if (!secret || a.length !== b.length || !timingSafeEqual(a,b)) return res.sendStatus(401);
  let sync: Awaited<ReturnType<typeof runAutomaticGmailSync>> | null = null;
  let syncError: string | null = null;
  try {
    sync = await runAutomaticGmailSync();
  } catch (error) {
    syncError = error instanceof Error ? error.message : String(error);
    logger.error({ err: syncError }, "Gmail cron sync failed");
    await pool.query(`CREATE TABLE IF NOT EXISTS gmail_sync_state (
      id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      last_success_at timestamptz,
      last_attempt_at timestamptz,
      last_error text,
      history_id text,
      updated_at timestamptz NOT NULL DEFAULT now()
    )`);
    await pool.query("INSERT INTO gmail_sync_state(id,last_attempt_at,last_error) VALUES(1,now(),$1) ON CONFLICT(id) DO UPDATE SET last_attempt_at=now(),last_error=EXCLUDED.last_error,updated_at=now()",[syncError]);
  }

  let recurringExpenses: { status: "ok" | "error"; error?: string } = { status: "ok" };
  try {
    await generateDueRecurringExpenses();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error({ err: message }, "Recurring expense cron failed");
    recurringExpenses = { status: "error", error: message };
  }

  let nukiReminders: { status: "ok" | "error"; sent?: number; pending?: number; error?: string } = { status: "ok" };
  try {
    nukiReminders = { status: "ok", ...(await runNukiAccessCodeReminders()) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error({ err: message }, "Nuki access-code reminder cron failed");
    nukiReminders = { status: "error", error: message };
  }

  if (syncError || recurringExpenses.status === "error" || nukiReminders.status === "error") {
    return res.status(500).json({
      provider: "gmail",
      ...(sync ?? {}),
      error: syncError,
      recurringExpenses,
      nukiReminders,
      status: "error",
    });
  }
  return res.json({ provider: "gmail", ...(sync ?? {}), recurringExpenses, nukiReminders, status: "ok" });
});

export default router;