import { Router } from "express";
import { createHash, randomBytes } from "node:crypto";
import { createDecipheriv } from "node:crypto";
import { pool } from "@workspace/db";
import { accountingDateForReservation, calculateReceivedAmount, autoCreateCleaning } from "./reservations";
import { getCleaningCostFromDB } from "../lib/pricing";

const router = Router();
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
  if (!response.ok) throw new Error(data.error?.message || `Gmail API error ${response.status}`);
  return data;
}

function decodeBody(value: string): string {
  return Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
}
function collectBody(part: any): string {
  if (!part) return "";
  const own = part.body?.data ? decodeBody(part.body.data) : "";
  return own + (part.parts || []).map(collectBody).join("\n");
}
function htmlText(value: string) {
  return value.replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&#39;/g, "'").replace(/&quot;/g, '"')
    .replace(/\s+/g, " ").trim();
}
function header(message: any, name: string) {
  return String(message.payload?.headers?.find((h: any) => h.name?.toLowerCase() === name.toLowerCase())?.value || "");
}
function parseMoney(value: string): number | null {
  const normalized = value.trim().replace(/[^0-9,.-]/g, "");
  if (!normalized) return null;
  const comma = normalized.lastIndexOf(",") > normalized.lastIndexOf(".");
  const canonical = comma ? normalized.replace(/\./g, "").replace(",", ".") : normalized.replace(/,(?=\d{3}(?:\D|$))/g, "");
  const amount = Number(canonical);
  return Number.isFinite(amount) ? amount : null;
}
function parseGmailMessage(message: any) {
  const subject = header(message, "Subject");
  const sender = header(message, "From").toLowerCase();
  const receivedAt = header(message, "Date");
  const body = htmlText(collectBody(message.payload));
  const full = subject + " " + body;
  let platform: "airbnb" | "booking" | "vrbo" | null = null;
  if (/airbnb\./i.test(sender) || /airbnb/i.test(subject)) platform = "airbnb";
  else if (/booking\.com/i.test(sender) || /booking\.com/i.test(subject) || /booking confirmation/i.test(body)) platform = "booking";
  else if (/vrbo|homeaway/i.test(sender) || /vrbo|homeaway/i.test(subject) || /vrbo\.com/i.test(body)) platform = "vrbo";
  if (!platform || /invoice|payment reminder|newsletter|offers|novedades/i.test(subject)) return null;

  const cancelled = /cancelled|canceled|cancellation|cancelación|reserva cancelada/i.test(subject + " " + body.slice(0, 700));
  const modified = /reservation updated|booking modified|reservation changed|modificad[ao]|reserva modificada/i.test(subject);
  const confirmed = /reservation confirmed|new booking confirmed|new booking!|new reservation|booking confirmation|reservation confirmation|booking confirmed|reserva está confirmada|instant booking/i.test(subject + " " + body.slice(0, 600));
  const bookingRequest = platform === "booking" && /new booking request|booking request|accept or decline/i.test(subject + " " + body.slice(0, 800));
  if (!cancelled && !modified && !confirmed && !bookingRequest) return null;
  const eventType = cancelled ? "cancelled" : modified ? "modified" : "new";

  const idMatch = full.match(/\bHA-[A-Z0-9]{5,}\b/i) || full.match(/\bHM[A-Z0-9]{8,}\b/) ||
    full.match(/(?:reservation number|confirmation number|booking number|reservation ID|booking ID)\s*[:#—-]?\s*([A-Z0-9-]{6,})/i) ||
    subject.match(/\((\d{8,12}),/);
  const externalReservationId = idMatch ? (idMatch[1] || idMatch[0]) : null;

  let guestName: string | null = null;
  const nameMatch = subject.match(/reservation confirmed\s*[-–]\s*(.+?)\s+arrives\s+\d{1,2}\s+[A-Za-z]+/i)
    || body.match(/Your reservation with (.+?) has been updated/i)
    || body.match(/(?:guest name|traveller name|traveler name|nombre del viajero)\s*[:：|]?\s*([A-ZÀ-ÿ][A-Za-zÀ-ÿ'’.-]+(?:\s+[A-ZÀ-ÿ][A-Za-zÀ-ÿ'’.-]+){1,4})/i)
    || subject.match(/(?:instant booking|reserva inmediata)\s+(?:de\s+)?(.+?)\s*:/i);
  if (nameMatch) guestName = nameMatch[1].trim();

  const monthMap: Record<string, number> = {jan:1,january:1,ene:1,enero:1,feb:2,february:2,febrero:2,mar:3,march:3,marzo:3,apr:4,april:4,abr:4,abril:4,may:5,mayo:5,jun:6,june:6,junio:6,jul:7,july:7,julio:7,aug:8,august:8,ago:8,agosto:8,sep:9,september:9,sept:9,septiembre:9,oct:10,october:10,octubre:10,nov:11,november:11,noviembre:11,dec:12,december:12,dic:12,diciembre:12};
  let checkIn: string | null = null, checkOut: string | null = null;
  const dates = [...body.matchAll(/(?:check[- ]?in|check[- ]?out)\s*[:：]?\s*(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)?\s*(\d{1,2})\s+([A-Za-záéíóú]+)(?:\s+(20\d{2}))?/gi)];
  if (dates.length >= 2) {
    const received = new Date(receivedAt || Date.now());
    const receivedYear = Number.isNaN(received.getTime()) ? new Date().getFullYear() : received.getFullYear();
    const m1 = monthMap[String(dates[0][2]).toLowerCase()], m2 = monthMap[String(dates[1][2]).toLowerCase()];
    if (m1 && m2) {
      let y1 = Number(dates[0][3] || receivedYear), y2 = Number(dates[1][3] || y1);
      if (!dates[0][3] && m1 < received.getMonth()+1) y1++;
      if (!dates[1][3] && (m2 < m1 || (m2 === m1 && Number(dates[1][1]) < Number(dates[0][1])))) y2++;
      checkIn = `${y1}-${String(m1).padStart(2,"0")}-${String(Number(dates[0][1])).padStart(2,"0")}`;
      checkOut = `${y2}-${String(m2).padStart(2,"0")}-${String(Number(dates[1][1])).padStart(2,"0")}`;
    }
  }
  if (platform === "vrbo") {
    const range = body.match(/(\d{1,2})\s+(ene|enero|feb|febrero|mar|marzo|abr|abril|may|mayo|jun|junio|jul|julio|ago|agosto|sep|septiembre|oct|octubre|nov|noviembre|dic|diciembre)\s*[-–]\s*(\d{1,2})\s+(ene|enero|feb|febrero|mar|marzo|abr|abril|may|mayo|jun|junio|jul|julio|ago|agosto|sep|septiembre|oct|octubre|nov|noviembre|dic|diciembre)\s+(20\d{2})/i);
    if (range) {
      const y=Number(range[5]),m1=monthMap[range[2].toLowerCase()],m2=monthMap[range[4].toLowerCase()];
      if(m1&&m2){checkIn=`${y}-${String(m1).padStart(2,"0")}-${String(Number(range[1])).padStart(2,"0")}`;checkOut=`${y}-${String(m2).padStart(2,"0")}-${String(Number(range[3])).padStart(2,"0")}`;}
    }
  }
  const paidMatch = body.match(/(?:total del pago del viajero|guest paid|total amount paid by guest|total price paid by guest|guest paid total)[\s\S]{0,160}?(?:€|EUR\s*)\s*([0-9][0-9.,]*)/i)
    || body.match(/(?:total del pago del viajero|guest paid|total amount paid by guest|total price paid by guest|guest paid total)[\s\S]{0,160}?([0-9][0-9.,]*)\s*€/i);
  const guestPaidAmount = paidMatch ? parseMoney(paidMatch[1]) : null;
  const guestCountMatch = body.match(/(?:Guests|Guest count|Number of guests|huéspedes)\s*[:：]?\s*(\d{1,2})/i);
  const guestsCount = guestCountMatch ? Number(guestCountMatch[1]) : 1;
  const complete = Boolean(externalReservationId) && (cancelled || Boolean(guestName && checkIn && checkOut && guestPaidAmount !== null));
  const reason = bookingRequest ? "Solicitud pendiente de aceptación; no se importa como reserva."
    : complete ? null : "Faltan datos verificables de la reserva; completa los campos antes de importarla.";
  return { messageId: message.id, subject, sender, receivedAt: new Date(Number(message.internalDate || Date.now())).toISOString(),
    platform, eventType, externalReservationId, guestName, checkIn, checkOut, guestPaidAmount, guestsCount,
    status: bookingRequest ? "review" : complete ? "ready" : "review", reason };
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
    const message = await gmailFetch(`/messages/${encodeURIComponent(item.id)}?format=full`, token);
    const parsed = parseGmailMessage(message);
    if (parsed && (!platform || parsed.platform === platform)) messages.push({ message, parsed });
  }
  return messages;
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
    scope: "https://www.googleapis.com/auth/gmail.readonly", access_type: "offline",
    prompt: "consent", include_granted_scopes: "true", state,
  });
  res.json({url:"https://accounts.google.com/o/oauth2/v2/auth?"+params.toString()});
});

router.get("/integrations/gmail/status", async (_req,res) => {
  try {
    const token = await gmailAccessToken();
    const profile = await gmailFetch("/profile", token);
    const sync = await pool.query("SELECT updated_at FROM gmail_oauth_tokens WHERE id=1");
    res.json({ connected: true, mailbox: profile.emailAddress || null, lastSyncAt: sync.rows[0]?.updated_at || null });
  } catch {
    res.json({ connected: false, mailbox: null, lastSyncAt: null });
  }
});

router.get("/integrations/gmail/review", async (_req,res) => {
  const result = await pool.query("SELECT id,platform,external_reservation_id,event_type,received_at,subject,sender,error,parsed_payload FROM reservation_email_messages WHERE provider_message_id LIKE 'gmail:%' AND status='review' ORDER BY received_at DESC LIMIT 100");
  res.json(result.rows);
});
router.post("/integrations/gmail/review/:id/ignore", async (req,res) => {
  const result = await pool.query("UPDATE reservation_email_messages SET status='ignored',processed_at=now() WHERE id=$1 AND provider_message_id LIKE 'gmail:%' AND status='review' RETURNING id",[Number(req.params.id)]);
  if (!result.rows[0]) return res.status(404).json({error:"Review item not found"});
  res.json({ok:true});
});


router.post("/integrations/gmail/review/:id/reprocess", async (req,res) => {
  try {
    const result = await pool.query("SELECT * FROM reservation_email_messages WHERE id=$1 AND provider_message_id LIKE 'gmail:%' AND status='review'",[Number(req.params.id)]);
    const item = result.rows[0];
    if (!item) return res.status(404).json({error:"Correo pendiente no encontrado"});
    const p = {...(item.parsed_payload || {}), ...req.body};
    const guestName = String(p.guestName || "").trim();
    const checkIn = String(p.checkIn || ""), checkOut = String(p.checkOut || "");
    const paid = Number(p.guestPaidAmount), guests = Number(p.guestsCount || 1);
    if (!p.externalReservationId || !guestName || !/^20\\d{2}-\\d{2}-\\d{2}$/.test(checkIn) ||
        !/^20\\d{2}-\\d{2}-\\d{2}$/.test(checkOut) || !Number.isFinite(paid) || paid < 0 ||
        !Number.isInteger(guests) || guests < 1) return res.status(400).json({error:"Completa huésped, fechas, total pagado e identificador de reserva."});
    const nights = Math.round((Date.parse(checkOut+"T00:00:00Z")-Date.parse(checkIn+"T00:00:00Z"))/86400000);
    if (nights < 1) return res.status(400).json({error:"Las fechas de estancia no son válidas."});
    const existing = await pool.query("SELECT id FROM reservations WHERE platform=$1 AND external_reservation_id=$2 LIMIT 1",[item.platform,p.externalReservationId]);
    const gross = await calculateReceivedAmount(item.platform,paid);
    const cleaning = await getCleaningCostFromDB(nights,checkOut);
    const accounting = accountingDateForReservation(item.platform,checkIn,checkOut);
    const receivedAt = new Date(item.received_at).toISOString();
    let reservationId:number;
    if (existing.rows[0]) {
      reservationId = Number(existing.rows[0].id);
      await pool.query("UPDATE reservations SET status='active',guest_name=$1,booking_date=$2,check_in=$3,check_out=$4,nights=$5,gross_amount=$6,guest_paid_amount=$7,platform_fee=0,net_amount=$6,guests_count=$8,cleaning_cost=$9,year=$10,month=$11,last_synced_at=$12,sync_source='gmail' WHERE id=$13",
        [guestName,receivedAt.slice(0,10),checkIn,checkOut,nights,gross,paid,guests,cleaning,accounting.getUTCFullYear(),accounting.getUTCMonth()+1,receivedAt,reservationId]);
    } else {
      const inserted=await pool.query("INSERT INTO reservations(platform,status,guest_name,booking_date,check_in,check_out,nights,gross_amount,booking_gross_amount,guest_paid_amount,platform_fee,net_amount,cleaning_cost,guests_count,children_count,babies_count,needs_crib,needs_high_chair,needs_baby_bath,year,month,external_reservation_id,external_confirmation_code,sync_source,last_synced_at) VALUES($1,'active',$2,$3,$4,$5,$6,$7,NULL,$8,0,$7,$9,$10,0,0,false,false,false,$11,$12,$13,$13,'gmail',$14) RETURNING id",
        [item.platform,guestName,receivedAt.slice(0,10),checkIn,checkOut,nights,gross,paid,cleaning,guests,accounting.getUTCFullYear(),accounting.getUTCMonth()+1,p.externalReservationId,receivedAt]);
      reservationId=Number(inserted.rows[0].id);
    }
    await autoCreateCleaning(reservationId,checkOut,nights);
    await pool.query("UPDATE reservation_email_messages SET status='processed',parsed_payload=$1::jsonb,error=NULL,processed_at=now() WHERE id=$2",[JSON.stringify({...p,guestName,checkIn,checkOut,guestPaidAmount:paid,guestsCount:guests}),item.id]);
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
    const {from,to,platform} = req.body || {};
    const all = await listGmailMessages(String(from),String(to),platform);
    const selected = all.filter(({message})=>ids.includes(message.id));
    if (selected.length !== ids.length) return res.status(400).json({error:"Algunos correos ya no están disponibles o están fuera del rango."});
    const outcomes = [];
    for (const {message,parsed} of selected) {
      const prefixedId = "gmail:" + message.id;
      const payload = parsed;
      const receivedAt = new Date(Number(message.internalDate || Date.now())).toISOString();
      const saved = await pool.query("SELECT id,status FROM reservation_email_messages WHERE provider_message_id=$1",[prefixedId]);
      if (saved.rows[0]?.status === "processed") { outcomes.push({messageId:message.id,status:"duplicate"}); continue; }
      if (payload.status !== "ready" || !payload.externalReservationId) {
        await pool.query("INSERT INTO reservation_email_messages(provider_message_id,internet_message_id,platform,external_reservation_id,event_type,received_at,subject,sender,status,parsed_payload,error,processed_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'review',$9::jsonb,$10,now()) ON CONFLICT(provider_message_id) DO UPDATE SET status='review',parsed_payload=EXCLUDED.parsed_payload,error=EXCLUDED.error",
          [prefixedId,header(message,"Message-ID"),payload.platform,payload.externalReservationId,payload.eventType,receivedAt,payload.subject,payload.sender,JSON.stringify(payload),payload.reason]);
        outcomes.push({messageId:message.id,status:"review",reason:payload.reason}); continue;
      }
      const existing = await pool.query("SELECT id FROM reservations WHERE platform=$1 AND external_reservation_id=$2 LIMIT 1",[payload.platform,payload.externalReservationId]);
      let reservationId: number;
      if (payload.eventType === "cancelled") {
        if (!existing.rows[0]) { outcomes.push({messageId:message.id,status:"review",reason:"No existe reserva para cancelar"}); continue; }
        reservationId = Number(existing.rows[0].id);
        await pool.query("UPDATE reservations SET status='cancelled',gross_amount=0,platform_fee=0,net_amount=0,booking_gross_amount=0,guest_paid_amount=0,cleaning_cost=0,last_synced_at=$1,sync_source='gmail' WHERE id=$2",[receivedAt,reservationId]);
      } else {
        const nights = Math.round((Date.parse(payload.checkOut+"T00:00:00Z")-Date.parse(payload.checkIn+"T00:00:00Z"))/86400000);
        if (nights < 1) { outcomes.push({messageId:message.id,status:"review",reason:"Fechas de estancia no válidas"}); continue; }
        const amount = Number(payload.guestPaidAmount);
        const gross = await calculateReceivedAmount(payload.platform,amount);
        const cleaning = await getCleaningCostFromDB(nights,payload.checkOut);
        const accounting = accountingDateForReservation(payload.platform,payload.checkIn,payload.checkOut);
        const bookingDate = receivedAt.slice(0,10);
        if (existing.rows[0]) {
          reservationId = Number(existing.rows[0].id);
          await pool.query("UPDATE reservations SET status='active',guest_name=$1,booking_date=$2,check_in=$3,check_out=$4,nights=$5,gross_amount=$6,booking_gross_amount=NULL,guest_paid_amount=$7,platform_fee=0,net_amount=$6,guests_count=$8,cleaning_cost=$9,year=$10,month=$11,last_synced_at=$12,sync_source='gmail' WHERE id=$13",
            [payload.guestName,bookingDate,payload.checkIn,payload.checkOut,nights,gross,amount,payload.guestsCount||1,cleaning,accounting.getUTCFullYear(),accounting.getUTCMonth()+1,receivedAt,reservationId]);
        } else {
          const inserted = await pool.query("INSERT INTO reservations(platform,status,guest_name,booking_date,check_in,check_out,nights,gross_amount,booking_gross_amount,guest_paid_amount,platform_fee,net_amount,cleaning_cost,guests_count,children_count,babies_count,needs_crib,needs_high_chair,needs_baby_bath,year,month,external_reservation_id,external_confirmation_code,sync_source,last_synced_at) VALUES($1,'active',$2,$3,$4,$5,$6,$7,NULL,$8,0,$7,$9,$10,0,0,false,false,false,$11,$12,$13,$13,'gmail',$14) RETURNING id",
            [payload.platform,payload.guestName,bookingDate,payload.checkIn,payload.checkOut,nights,gross,amount,cleaning,payload.guestsCount||1,accounting.getUTCFullYear(),accounting.getUTCMonth()+1,payload.externalReservationId,receivedAt]);
          reservationId = Number(inserted.rows[0].id);
        }
        await autoCreateCleaning(reservationId,payload.checkOut,nights);
      }
      await pool.query("INSERT INTO reservation_email_messages(provider_message_id,internet_message_id,platform,external_reservation_id,event_type,received_at,subject,sender,status,parsed_payload,error,processed_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'processed',$9::jsonb,NULL,now()) ON CONFLICT(provider_message_id) DO UPDATE SET status='processed',parsed_payload=EXCLUDED.parsed_payload,error=NULL,processed_at=now()",
        [prefixedId,header(message,"Message-ID"),payload.platform,payload.externalReservationId,payload.eventType,receivedAt,payload.subject,payload.sender,JSON.stringify(payload)]);
      outcomes.push({messageId:message.id,status:existing.rows[0]?"updated":payload.eventType==="cancelled"?"cancelled":"imported",reservationId});
    }
    res.json({outcomes,imported:outcomes.filter(x=>["imported","updated","cancelled"].includes(x.status)).length,review:outcomes.filter(x=>x.status==="review").length,duplicates:outcomes.filter(x=>x.status==="duplicate").length});
  } catch(error) { res.status(400).json({error:(error as Error).message}); }
});

export default router;
