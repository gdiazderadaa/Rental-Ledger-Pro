import { Router, type Request, type Response } from "express";
import { createHash, createCipheriv, createDecipheriv, randomBytes, timingSafeEqual, createHmac } from "node:crypto";
import { pool } from "@workspace/db";
import { accountingDateForReservation, calculateReceivedAmount, autoCreateCleaning } from "./reservations";
import { enqueueReservationNotification } from "../lib/reservation-notifications";
import { getCleaningCostFromDB } from "../lib/pricing";
import { getWhatsAppSenderConfig } from "../lib/whatsapp-templates.js";

export const integrationsPublicRouter = Router();
const router = Router();
const GRAPH = "https://graph.microsoft.com/v1.0";
const SCOPES = "offline_access User.Read Mail.Read";

function encryptionKey() {
  const value = process.env.MS_TOKEN_ENCRYPTION_KEY || "";
  if (!value) throw new Error("MS_TOKEN_ENCRYPTION_KEY is not configured");
  const key = Buffer.from(value, "base64");
  if (key.length !== 32) throw new Error("MS_TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key");
  return key;
}
function encrypt(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map((part) => part.toString("base64")).join(".");
}
function decrypt(value: string) {
  const [iv, tag, data] = value.split(".").map((part) => Buffer.from(part, "base64"));
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}
function sha(value: string) { return createHash("sha256").update(value).digest("hex"); }
function constantTimeEqual(a: string, b: string) {
  const aa = Buffer.from(a); const bb = Buffer.from(b);
  return aa.length === bb.length && timingSafeEqual(aa, bb);
}
function config() {
  const tenant = process.env.MS_TENANT_ID || "common";
  const clientId = process.env.MS_CLIENT_ID;
  const secret = process.env.MS_CLIENT_SECRET;
  const redirect = process.env.MS_REDIRECT_URI;
  if (!clientId || !secret || !redirect) throw new Error("Microsoft OAuth configuration is incomplete");
  return { tenant, clientId, secret, redirect };
}
async function integration() {
  const result = await pool.query("SELECT * FROM reservation_email_integrations WHERE provider='microsoft_graph' LIMIT 1");
  return result.rows[0] || null;
}
async function graphToken(refresh = true): Promise<string> {
  const row = await integration();
  if (!row?.encrypted_access_token) throw new Error("Outlook is not connected");
  if (new Date(row.token_expires_at).getTime() > Date.now() + 120000) return decrypt(row.encrypted_access_token);
  if (!refresh || !row.encrypted_refresh_token) throw new Error("Outlook token expired; reconnect Outlook");
  const c = config();
  const body = new URLSearchParams({ client_id:c.clientId, client_secret:c.secret, grant_type:"refresh_token", refresh_token:decrypt(row.encrypted_refresh_token), redirect_uri:c.redirect, scope:SCOPES });
  const response = await fetch(`https://login.microsoftonline.com/${c.tenant}/oauth2/v2.0/token`, { method:"POST", headers:{ "content-type":"application/x-www-form-urlencoded" }, body });
  const data = await response.json() as any;
  if (!response.ok) throw new Error(data.error_description || "Microsoft token refresh failed");
  await pool.query("UPDATE reservation_email_integrations SET encrypted_access_token=$1, encrypted_refresh_token=$2, token_expires_at=now()+($3 || ' seconds')::interval, status='connected', updated_at=now() WHERE provider='microsoft_graph'",
    [encrypt(data.access_token), encrypt(data.refresh_token || decrypt(row.encrypted_refresh_token)), String(data.expires_in || 3600)]);
  return data.access_token;
}
async function graphGet(url: string) {
  const token = await graphToken();
  const response = await fetch(url, { headers:{ authorization:`Bearer ${token}`, Prefer:'outlook.body-content-type="text"' } });
  const data = await response.json() as any;
  if (!response.ok) throw new Error(data.error?.message || `Microsoft Graph error ${response.status}`);
  return data;
}
function htmlText(value: string) {
  return value.replace(/<style[\s\S]*?<\/style>/gi," ").replace(/<script[\s\S]*?<\/script>/gi," ")
    .replace(/<[^>]+>/g," ").replace(/&nbsp;/gi," ").replace(/&amp;/gi,"&")
    .replace(/&lt;/gi,"<").replace(/&gt;/gi,">").replace(/&#39;/g,"'").replace(/&quot;/g,'"')
    .replace(/\s+/g," ").trim();
}
function parseMoney(value: string): number | null {
  const normalized = value.trim().replace(/[^0-9,.-]/g, "");
  if (!normalized) return null;
  const decimalComma = normalized.lastIndexOf(",") > normalized.lastIndexOf(".");
  const canonical = decimalComma
    ? normalized.replace(/\./g, "").replace(",", ".")
    : normalized.replace(/,(?=\d{3}(?:\D|$))/g, "");
  const amount = Number(canonical);
  return Number.isFinite(amount) ? amount : null;
}

function parseMessage(message: any) {
  const subject = String(message.subject || "");
  const sender = String(message.from?.emailAddress?.address || "").toLowerCase();
  const body = htmlText(String(message.body?.content || ""));
  const full = subject + " " + body;
  let platform: "airbnb" | "booking" | "vrbo" | null = null;
  if (/airbnb\./i.test(sender) || /airbnb/i.test(subject)) platform = "airbnb";
  else if (/booking\.com/i.test(sender) || /booking\.com/i.test(subject) || /booking confirmation/i.test(body)) platform = "booking";
  else if (/vrbo|homeaway/i.test(sender) || /vrbo|homeaway/i.test(subject) || /vrbo\.com/i.test(body)) platform = "vrbo";
  if (!platform) return { status:"ignored", reason:"No supported platform match", payload:null };
  if (/invoice|payment reminder|security measure|newsletter|offers|novedades/i.test(subject)) return { status:"ignored", reason:"Not a reservation event", payload:null };

  const bookingRequest = platform === "booking" && /new booking request|booking request|accept or decline/i.test(subject + " " + body.slice(0,900));
  const cancelled = /cancelled|canceled|cancellation|reservation cancelled|booking cancelled|cancelación|reserva cancelada/i.test(subject + " " + body.slice(0,900));
  const modified = /reservation updated|booking modified|reservation changed|updated reservation|modificad[ao]|reserva modificada/i.test(subject);
  const vrboConfirmed = platform === "vrbo" && /tu reserva está confirmada|reserva inmediata|instant booking accepted|booking confirmed/i.test(subject + " " + body.slice(0,500));
  const confirmed = vrboConfirmed || /reservation confirmed|new booking confirmed|new booking!|new reservation|booking confirmation|reservation confirmation|booking confirmed/i.test(subject + " " + body.slice(0,500));
  const eventType = cancelled ? "cancelled" : modified ? "modified" : "new";
  if (bookingRequest) {
    // Booking request emails are not bookings. Keep them in review as pending evidence only.
  } else if (!cancelled && !modified && !confirmed) {
    return {status:"ignored",reason:"No reservation lifecycle event",payload:null};
  }

  let code: string | null = null;
  const vrboCode = full.match(/\bHA-[A-Z0-9]{5,}\b/i);
  const codeMatch = vrboCode || full.match(/\bHM[A-Z0-9]{8,}\b/) ||
    full.match(/(?:reservation number|reservation|confirmation number|booking number|booking confirmation)\s*[:#—-]?\s*(\d{8,12})/i) ||
    subject.match(/\((\d{8,12}),/);
  if (codeMatch) code = codeMatch[1] || codeMatch[0];

  let guestName: string | null = null;
  const airbnbName = subject.match(/reservation confirmed\s*[-–]\s*(.+?)\s+arrives\s+\d{1,2}\s+[A-Za-z]+/i)
    || body.match(/Your reservation with (.+?) has been updated/i);
  const bookingName = body.match(/(?:guest name|name of guest|guest)\s*[:：]?\s*([A-ZÀ-ÿ][A-Za-zÀ-ÿ'’.-]+(?:\s+[A-ZÀ-ÿ][A-Za-zÀ-ÿ'’.-]+){1,4})/i)
    || body.match(/reservation(?:\s+number)?\s+\d{8,12}\s+for\s+(.+?)\s+has been (?:successfully )?cancelled/i);
  const vrboName = subject.match(/(?:reserva inmediata|instant booking)\s+de\s+(.+?)\s*:/i)
    || body.match(/Nombre del viajero\s*\|?\s*([A-ZÀ-ÿ][A-Za-zÀ-ÿ'’.-]+(?:\s+[A-ZÀ-ÿ][A-Za-zÀ-ÿ'’.-]+){1,4})/i);
  if (platform==="airbnb" && airbnbName) guestName=airbnbName[1].trim();
  if (platform==="booking" && bookingName) guestName=bookingName[1].trim();
  if (platform==="vrbo" && vrboName) guestName=vrboName[1].trim();

  const monthMap:Record<string,number>={jan:1,january:1,ene:1,enero:1,feb:2,february:2,febrero:2,mar:3,march:3,marzo:3,apr:4,april:4,abr:4,abril:4,may:5,mayo:5,jun:6,june:6,junio:6,jul:7,july:7,julio:7,aug:8,august:8,ago:8,agosto:8,sep:9,september:9,sept:9,septiembre:9,oct:10,october:10,octubre:10,nov:11,november:11,noviembre:11,dec:12,december:12,dic:12,diciembre:12};
  let checkIn:string|null=null,checkOut:string|null=null;
  const dateParts=[...body.matchAll(/(?:check[- ]?in|check[- ]?out)\s*[:：]?\s*(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)?\s*(\d{1,2})\s+([A-Za-záéíóú]+)(?:\s+(20\d{2}))?/gi)];
  if(dateParts.length>=2){
    const received=new Date(message.receivedDateTime||Date.now());
    const receivedYear=received.getUTCFullYear();
    const inMonth=monthMap[String(dateParts[0][2]).toLowerCase()];
    const outMonth=monthMap[String(dateParts[1][2]).toLowerCase()];
    if(inMonth&&outMonth){
      let inYear=Number(dateParts[0][3]||receivedYear);
      let outYear=Number(dateParts[1][3]||inYear);
      if(!dateParts[0][3] && (inMonth<received.getUTCMonth()+1 || (inMonth===received.getUTCMonth()+1 && Number(dateParts[0][1])<received.getUTCDate()))) inYear++;
      if(!dateParts[1][3] && (outMonth<inMonth || (outMonth===inMonth && Number(dateParts[1][1])<Number(dateParts[0][1])))) outYear++;
      checkIn=inYear+"-"+String(inMonth).padStart(2,"0")+"-"+String(Number(dateParts[0][1])).padStart(2,"0");
      checkOut=outYear+"-"+String(outMonth).padStart(2,"0")+"-"+String(Number(dateParts[1][1])).padStart(2,"0");
    }
  }
  if(platform==="vrbo"){
    const range=body.match(/(?:Fechas\s*\|?\s*)?(\d{1,2})\s+(ene|enero|feb|febrero|mar|marzo|abr|abril|may|mayo|jun|junio|jul|julio|ago|agosto|sep|septiembre|oct|octubre|nov|noviembre|dic|diciembre)\s*[-–]\s*(\d{1,2})\s+(ene|enero|feb|febrero|mar|marzo|abr|abril|may|mayo|jun|junio|jul|julio|ago|agosto|sep|septiembre|oct|octubre|nov|noviembre|dic|diciembre)\s+(20\d{2})/i);
    if(range){
      const year=Number(range[5]),m1=monthMap[range[2].toLowerCase()],m2=monthMap[range[4].toLowerCase()];
      if(m1&&m2){checkIn=year+"-"+String(m1).padStart(2,"0")+"-"+String(Number(range[1])).padStart(2,"0");checkOut=year+"-"+String(m2).padStart(2,"0")+"-"+String(Number(range[3])).padStart(2,"0");}
    }
  }
  if(platform==="booking" && !checkIn){
    const subjectDate=subject.match(/(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)?(?:day)?[,]?\s*(\d{1,2})\s+([A-Za-z]+)\s+(20\d{2})/i);
    if(subjectDate){const m=monthMap[subjectDate[2].toLowerCase()];if(m)checkIn=subjectDate[3]+"-"+String(m).padStart(2,"0")+"-"+String(Number(subjectDate[1])).padStart(2,"0");}
  }

  let guestsCount:number|null=null,childrenCount:number|null=null,babiesCount:number|null=null;
  const vrboGuests=body.match(/(\d+)\s+adultos?\s*,\s*(\d+)\s+(?:menores?|niños?)/i);
  const bookingGuests=body.match(/(?:from\s*\()?\s*(\d+)\s+adults?\s*,?\s*(\d+)\s+children?/i);
  const guestMatch=vrboGuests||bookingGuests;
  if(guestMatch){guestsCount=Number(guestMatch[1])+Number(guestMatch[2]);childrenCount=Number(guestMatch[2]);}
  else {const simpleGuests=body.match(/(?:Guests|Guest count|Number of guests)\s*[:：]?\s*(\d{1,2})\s*(?:adults?)?/i);if(simpleGuests)guestsCount=Number(simpleGuests[1]);}

  let guestPaidAmount:number|null=null;
  if(platform==="airbnb"){
    const guestPaidSection=body.match(/Guest paid([\s\S]*?)(?:Host payout|You earn|$)/i)?.[1]||"";
    const total=guestPaidSection.match(/Total\s*\(\s*EUR\s*\)\s*€?\s*([0-9][0-9.,]*)/i);
    if(total) guestPaidAmount=parseMoney(total[1]);
  }else if(platform==="vrbo"){
    const travellerTotal=body.match(/Total del pago del viajero[\s\S]{0,140}?([0-9][0-9.,]*)\s*€/i)
      || body.match(/Total del pago del viajero[\s\S]{0,140}?€\s*([0-9][0-9.,]*)/i);
    if(travellerTotal)guestPaidAmount=parseMoney(travellerTotal[1]);
  }else{
    const explicit=body.match(/(?:total amount paid by guest|total price paid by guest|guest paid total)\s*[:：]?\s*(?:EUR\s*)?€?\s*([0-9][0-9.,]*)/i);
    if(explicit) guestPaidAmount=parseMoney(explicit[1]);
  }

  const payload={platform,externalReservationId:code,eventType,guestName,checkIn,checkOut,guestsCount,childrenCount,babiesCount,guestPaidAmount,bookingRequest,subject};
  if(bookingRequest) return {status:"review",reason:"Solicitud de Booking.com pendiente de aceptación; no se importa como reserva.",payload};  const complete=Boolean(code) && (cancelled || (Boolean(guestName&&checkIn&&checkOut&&guestPaidAmount!==null&&Number.isFinite(guestPaidAmount)&&guestPaidAmount>=0)));
  const reason=complete?null:platform==="booking"&&confirmed
    ?"Confirmación de Booking.com detectada, pero el correo no incluye huésped, salida ni total pagado. Completa esos datos antes de importar."
    :"Faltan datos verificables de la reserva; requiere revisión";
  return {status:complete?"ready":"review",reason,payload};
}
async function listMessages(from: string, to: string, platform?: string) {
  const start = new Date(`${from}T00:00:00.000Z`);
  const end = new Date(`${to}T23:59:59.999Z`);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || start > end) throw new Error("Rango de fechas no válido");
  const filter = `receivedDateTime ge ${start.toISOString()} and receivedDateTime le ${end.toISOString()}`;
  let url: string | undefined = `${GRAPH}/me/messages?$top=100&$select=id,internetMessageId,subject,from,receivedDateTime,body&$filter=${encodeURIComponent(filter)}&$orderby=receivedDateTime desc`;
  const messages: any[] = [];
  while (url) {
    const page = await graphGet(url);
    messages.push(...(page.value || []));
    url = page["@odata.nextLink"];
    if (messages.length > 2000) break;
  }
  return messages.map((message) => ({ message, parsed:parseMessage(message) }))
    .filter(({parsed}) => parsed.status !== "ignored" && (!platform || parsed.payload?.platform === platform));
}


// Microsoft Graph validation and change notifications are intentionally public endpoints.
integrationsPublicRouter.get("/integrations/outlook/webhook", (req,res) => {
  const token=String(req.query.validationToken || "");
  if (!token) return res.sendStatus(400);
  res.type("text/plain").status(200).send(token);
});
integrationsPublicRouter.post("/integrations/outlook/webhook", async (req,res) => {
  const validationToken=String(req.query.validationToken||"");
  if(validationToken) return res.status(200).type("text/plain").send(validationToken);
  try {
    const notifications=Array.isArray(req.body?.value)?req.body.value:[];
    for(const item of notifications){
      const subscription=await pool.query("SELECT client_state_hash FROM reservation_email_subscriptions WHERE subscription_id=$1 AND status='active'",[item.subscriptionId]);
      if(!subscription.rows[0] || !constantTimeEqual(sha(String(item.clientState||"")),subscription.rows[0].client_state_hash)) continue;
      await pool.query("INSERT INTO reservation_email_jobs(subscription_id,resource,message_id,change_type) VALUES($1,$2,$3,$4) ON CONFLICT(subscription_id,message_id) DO NOTHING",
        [item.subscriptionId,String(item.resource||""),item.resourceData?.id||null,item.changeType||null]);
    }
    res.sendStatus(202);
  } catch(error){res.status(500).json({error:(error as Error).message});}
});

let whatsappTrackingReady: Promise<void> | null = null;
async function ensureWhatsAppMessageTrackingTable() {
  if(!whatsappTrackingReady) {
    whatsappTrackingReady=pool.query(`CREATE TABLE IF NOT EXISTS whatsapp_message_tracking (
      provider_message_id text PRIMARY KEY,
      message_type text NOT NULL DEFAULT 'unknown',
      recipient_phone text,
      status text NOT NULL DEFAULT 'accepted',
      template_name text,
      template_language text,
      last_error text,
      meta_error jsonb,
      last_status_at timestamptz,
      events jsonb NOT NULL DEFAULT '[]'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )`).then(()=>undefined).catch(error=>{whatsappTrackingReady=null;throw error;});
  }
  await whatsappTrackingReady;
}

integrationsPublicRouter.get("/integrations/whatsapp/webhook", (req,res) => {
  const expected=process.env.META_WHATSAPP_VERIFY_TOKEN || "";
  const mode=String(req.query["hub.mode"]||"");
  const token=String(req.query["hub.verify_token"]||"");
  const challenge=String(req.query["hub.challenge"]||"");
  if(mode==="subscribe" && expected && constantTimeEqual(token,expected)) return res.status(200).type("text/plain").send(challenge);
  res.sendStatus(403);
});
integrationsPublicRouter.post("/integrations/whatsapp/webhook", async (req,res) => {
  try {
    const appSecret=process.env.META_APP_SECRET || "";
    const signature=String(req.headers["x-hub-signature-256"]||"");
    const raw=(req as any).rawBody as Buffer|undefined;
    if(!appSecret || !raw || !signature.startsWith("sha256=")) return res.sendStatus(401);
    const expected="sha256="+createHmac("sha256",appSecret).update(raw).digest("hex");
    if(!constantTimeEqual(signature,expected)) return res.sendStatus(401);
    await ensureWhatsAppMessageTrackingTable();
    for(const entry of req.body?.entry||[]) for(const change of entry.changes||[]) {
      for(const status of change.value?.statuses||[]) {
        const state=String(status.status||"unknown");
        const error=status.errors?.[0]||null;
        const errorText=error ? String(error.message||error.title||JSON.stringify(error)) : null;
        const statusAt=Number(status.timestamp);
        await pool.query(`INSERT INTO whatsapp_message_tracking
          (provider_message_id,message_type,recipient_phone,status,last_error,meta_error,last_status_at,events)
          VALUES($1::text,'unknown',$2::text,$3::text,$4::text,$5::jsonb,CASE WHEN $6::double precision>0 THEN to_timestamp($6::double precision) ELSE now() END,
            jsonb_build_array(jsonb_build_object('status',$3::text,'timestamp',$6::double precision,'recipient_id',$7::text,'errors',$5::jsonb)))
          ON CONFLICT(provider_message_id) DO UPDATE SET
            recipient_phone=COALESCE(EXCLUDED.recipient_phone,whatsapp_message_tracking.recipient_phone),
            status=EXCLUDED.status,last_error=EXCLUDED.last_error,meta_error=EXCLUDED.meta_error,
            last_status_at=EXCLUDED.last_status_at,
            events=whatsapp_message_tracking.events || EXCLUDED.events,updated_at=now()`,
          [status.id,status.recipient_id||null,state,errorText,JSON.stringify(error),Number.isFinite(statusAt)?statusAt:0,status.recipient_id||null]);
        await pool.query("UPDATE whatsapp_notification_outbox SET status=CASE WHEN $1='read' THEN 'delivered' WHEN $1 IN ('sent','delivered','failed') THEN $1 ELSE status END,last_error=$2 WHERE provider_message_id=$3",
          [state,errorText,status.id]);
      }
    }
    res.sendStatus(200);
  } catch(error){
    console.error("[whatsapp-webhook] processing failed", error);
    res.status(500).json({error:(error as Error).message});
  }
});

router.get("/integrations/outlook/review",async(_req,res)=>{
  const result=await pool.query("SELECT id,platform,external_reservation_id,event_type,received_at,subject,sender,error,parsed_payload FROM reservation_email_messages WHERE status='review' ORDER BY received_at DESC LIMIT 100");
  res.json(result.rows);
});
router.post("/integrations/outlook/review/:id/ignore",async(req,res)=>{
  const result=await pool.query("UPDATE reservation_email_messages SET status='ignored',processed_at=now() WHERE id=$1 AND status='review' RETURNING id",[Number(req.params.id)]);
  if(!result.rows[0]) return res.status(404).json({error:"Review item not found"});
  res.json({ok:true});
});
router.get("/integrations/outlook/status", async (_req,res) => {
  const row = await integration();
  res.json({ connected:row?.status === "connected", mailbox:row?.mailbox_address || null, lastSyncAt:row?.last_sync_at || null });
});
router.get("/integrations/outlook/connect", async (_req,res) => {
  try {
    const c = config(); const state = randomBytes(32).toString("hex");
    await pool.query(`INSERT INTO reservation_email_integrations(provider,oauth_state_hash,oauth_state_expires_at,status)
      VALUES('microsoft_graph',$1,now()+interval '10 minutes','authorizing')
      ON CONFLICT(provider) DO UPDATE SET oauth_state_hash=EXCLUDED.oauth_state_hash,oauth_state_expires_at=EXCLUDED.oauth_state_expires_at,status='authorizing'`, [sha(state)]);
    const url = new URL(`https://login.microsoftonline.com/${c.tenant}/oauth2/v2.0/authorize`);
    url.search = new URLSearchParams({ client_id:c.clientId,response_type:"code",redirect_uri:c.redirect,response_mode:"query",scope:SCOPES,state }).toString();
    res.json({ url:url.toString() });
  } catch(error) { res.status(500).json({error:(error as Error).message}); }
});
integrationsPublicRouter.get("/integrations/outlook/callback", async (req,res) => {
  try {
    if (req.query.error) return res.status(400).send("Microsoft authorization failed. Return to Rental Ledger Pro and try again.");
    const state = String(req.query.state || ""); const code = String(req.query.code || "");
    const row = await integration();
    if (!row?.oauth_state_hash || !row.oauth_state_expires_at || new Date(row.oauth_state_expires_at).getTime() < Date.now() || !constantTimeEqual(sha(state),row.oauth_state_hash)) return res.status(400).send("Invalid or expired OAuth state.");
    const c = config();
    const response = await fetch(`https://login.microsoftonline.com/${c.tenant}/oauth2/v2.0/token`, {method:"POST",headers:{"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({client_id:c.clientId,client_secret:c.secret,grant_type:"authorization_code",code,redirect_uri:c.redirect,scope:SCOPES})});
    const data = await response.json() as any;
    if (!response.ok) throw new Error(data.error_description || "Token exchange failed");
    const meResponse = await fetch(`${GRAPH}/me?$select=mail,userPrincipalName`,{headers:{authorization:`Bearer ${data.access_token}`}});
    const me = await meResponse.json() as any;
    await pool.query(`UPDATE reservation_email_integrations SET mailbox_address=$1,encrypted_access_token=$2,encrypted_refresh_token=$3,token_expires_at=now()+($4 || ' seconds')::interval,status='connected',oauth_state_hash=NULL,oauth_state_expires_at=NULL,updated_at=now() WHERE provider='microsoft_graph'`,
      [me.mail || me.userPrincipalName,encrypt(data.access_token),encrypt(data.refresh_token),String(data.expires_in || 3600)]);
    res.redirect(process.env.WEB_APP_URL ? `${process.env.WEB_APP_URL.replace(/\/$/,"")}/settings?outlook=connected` : "/settings");
  } catch(error) { res.status(500).send((error as Error).message); }
});
router.post("/integrations/outlook/subscription", async (_req,res) => {
  try {
    const publicUrl=process.env.API_PUBLIC_URL;
    if(!publicUrl) return res.status(503).json({error:"API_PUBLIC_URL is required"});
    const clientState=randomBytes(32).toString("hex");
    const expiresAt=new Date(Date.now()+60*60*1000*24*2);
    const token=await graphToken();
    const response=await fetch("https://graph.microsoft.com/v1.0/subscriptions",{method:"POST",headers:{authorization:"Bearer "+token,"content-type":"application/json"},body:JSON.stringify({changeType:"created,updated",notificationUrl:publicUrl.replace(/\/$/,"")+"/api/integrations/outlook/webhook",resource:"me/messages",expirationDateTime:expiresAt.toISOString(),clientState})});
    const data=await response.json() as any;
    if(!response.ok) return res.status(502).json({error:data.error?.message||"Graph subscription failed"});
    await pool.query("INSERT INTO reservation_email_subscriptions(subscription_id,resource,client_state_hash,expires_at,status) VALUES($1,$2,$3,$4,'active') ON CONFLICT(subscription_id) DO UPDATE SET resource=EXCLUDED.resource,client_state_hash=EXCLUDED.client_state_hash,expires_at=EXCLUDED.expires_at,status='active',updated_at=now()",
      [data.id,data.resource,sha(clientState),data.expirationDateTime]);
    res.status(201).json({id:data.id,expiresAt:data.expirationDateTime,resource:data.resource});
  } catch(error){res.status(500).json({error:(error as Error).message});}
});
router.post("/integrations/outlook/disconnect", async (_req,res) => {
  await pool.query(`UPDATE reservation_email_integrations SET mailbox_address=NULL,encrypted_access_token=NULL,encrypted_refresh_token=NULL,token_expires_at=NULL,delta_link=NULL,status='disconnected' WHERE provider='microsoft_graph'`);
  res.json({ok:true});
});
router.post("/integrations/outlook/manual/preview", async (req,res) => {
  try {
    const {from,to,platform} = req.body || {};
    const items = await listMessages(String(from),String(to),platform);
    const rows = [];
    for (const item of items) {
      const p = item.parsed;
      const status = p.status === "ready" ? "ready" : "review";
      const exists = p.payload?.externalReservationId ? await pool.query("SELECT id FROM reservations WHERE platform=$1 AND external_reservation_id=$2",[p.payload.platform,p.payload.externalReservationId]) : {rows:[]};
      const duplicate = exists.rows.length > 0 && p.payload?.eventType === "new";      const missingCancellationTarget = p.payload?.eventType === "cancelled" && exists.rows.length === 0;
      rows.push({messageId:item.message.id,subject:item.message.subject,receivedAt:item.message.receivedDateTime,platform:p.payload?.platform,status:duplicate?"duplicate":missingCancellationTarget?"review":status,reason:missingCancellationTarget?"No existe una reserva vinculada para cancelar.":p.reason,payload:p.payload});
    }
    res.json({total:rows.length,newCount:rows.filter(x=>x.status==="ready").length,duplicates:rows.filter(x=>x.status==="duplicate").length,review:rows.filter(x=>x.status==="review").length,items:rows});
  } catch(error) { res.status(400).json({error:(error as Error).message}); }
});
async function applyReservationEmail(message:any, parsed:any, allowNotifications:boolean) {
  let p=parsed.payload;
  // Booking.com sends a request email first (without a guest name or reservation
  // number), then a separate confirmation email. Carry over only the matching
  // request's itinerary/party details; never infer the guest name or payment.
  if (p?.platform==="booking" && p.eventType==="new" && p.externalReservationId && p.checkIn && !p.checkOut) {
    const pending=await pool.query(
      "SELECT id,parsed_payload FROM reservation_email_messages WHERE platform='booking' AND status='review' AND parsed_payload->>'bookingRequest'='true' AND parsed_payload->>'checkIn'=$1 ORDER BY received_at DESC LIMIT 2",
      [p.checkIn],
    );
    if(pending.rows.length===1){
      const request=pending.rows[0].parsed_payload||{};
      p={...p,checkOut:request.checkOut||null,guestsCount:request.guestsCount??null,childrenCount:request.childrenCount??null};
      await pool.query("UPDATE reservation_email_messages SET status='ignored',error=$1,processed_at=now() WHERE id=$2",
        [`Request superseded by confirmed Booking.com reservation ${p.externalReservationId}`,pending.rows[0].id]);
    }
  }
  if (parsed.status !== "ready" && p?.externalReservationId &&
      (p.eventType === "cancelled" || (p.guestName && p.checkIn && p.checkOut &&
       Number.isFinite(Number(p.guestPaidAmount)) && Number(p.guestPaidAmount) >= 0))) {
    parsed.status = "ready";
    parsed.reason = null;
  }
  if(parsed.status!=="ready" || !p?.externalReservationId){
    await pool.query("INSERT INTO reservation_email_messages(provider_message_id,internet_message_id,platform,external_reservation_id,event_type,received_at,subject,sender,status,parsed_payload,error,processed_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'review',$9::jsonb,$10,now()) ON CONFLICT(provider_message_id) DO UPDATE SET status='review',error=EXCLUDED.error,parsed_payload=EXCLUDED.parsed_payload",
      [message.id,message.internetMessageId,p?.platform||null,p?.externalReservationId||null,p?.eventType||null,message.receivedDateTime,message.subject,message.from?.emailAddress?.address,JSON.stringify(p||{}),parsed.reason||"Needs review"]);
    return {status:"review",reason:parsed.reason};
  }
  const processed=await pool.query("SELECT id,status FROM reservation_email_messages WHERE provider_message_id=$1",[message.id]);
  if(processed.rows[0]?.status==="processed") return {status:"duplicate"};
  const prior=await pool.query("SELECT received_at FROM reservation_email_messages WHERE platform=$1 AND external_reservation_id=$2 AND provider_message_id<>$3 AND status='processed' ORDER BY received_at DESC LIMIT 1",[p.platform,p.externalReservationId,message.id]);
  if(prior.rows[0] && new Date(prior.rows[0].received_at).getTime()>=new Date(message.receivedDateTime).getTime()) return {status:"stale"};
  let found=await pool.query("SELECT id FROM reservations WHERE platform=$1 AND external_reservation_id=$2 LIMIT 1",[p.platform,p.externalReservationId]);
  if(!found.rows[0] && p.eventType!=="cancelled" && p.guestName && p.checkIn && p.checkOut){
    const possible=await pool.query("SELECT id FROM reservations WHERE platform=$1 AND lower(trim(guest_name))=lower(trim($2)) AND check_in=$3 AND check_out=$4 AND status='active' LIMIT 2",[p.platform,p.guestName,p.checkIn,p.checkOut]);
    if(possible.rows.length>1) return {status:"review",reason:"Hay varias reservas manuales posibles; vinculación externa ambigua."};
    if(possible.rows.length===1){
      await pool.query("UPDATE reservations SET external_reservation_id=$1,external_confirmation_code=$1,sync_source='outlook',last_synced_at=$2 WHERE id=$3",[p.externalReservationId,message.receivedDateTime,possible.rows[0].id]);
      found=possible;
    }
  }
  let reservationId:number;
  if(p.eventType==="cancelled"){
    if(!found.rows[0]) return {status:"review",reason:"No existe una reserva vinculada para aplicar esta cancelación."};
    reservationId=Number(found.rows[0].id);
    await pool.query("UPDATE reservations SET status='cancelled',gross_amount=0,platform_fee=0,net_amount=0,booking_gross_amount=0,guest_paid_amount=0,cleaning_cost=0,last_synced_at=$1,sync_source='outlook' WHERE id=$2",[message.receivedDateTime,reservationId]);
  }else{
    const nights=Math.round((Date.parse(p.checkOut+"T00:00:00Z")-Date.parse(p.checkIn+"T00:00:00Z"))/86400000);
    if(nights<1 || !p.guestName || !Number.isFinite(p.guestPaidAmount)) return {status:"review",reason:"Datos esenciales incompletos."};
    const amount=Number(p.guestPaidAmount);
    const receivedAmount=await calculateReceivedAmount(p.platform,amount);
    const cleaningCost=await getCleaningCostFromDB(nights,p.checkOut);
    const bookingDate=String(message.receivedDateTime).slice(0,10);
    const accountingDate=accountingDateForReservation(p.platform,p.checkIn,p.checkOut);
    if(found.rows[0]){
      reservationId=Number(found.rows[0].id);
      await pool.query("UPDATE reservations SET status='active',guest_name=$1,booking_date=$2,check_in=$3,check_out=$4,nights=$5,gross_amount=$6,booking_gross_amount=NULL,guest_paid_amount=$7,platform_fee=0,net_amount=$6,guests_count=$8,children_count=$9,babies_count=$10,cleaning_cost=$11,year=$12,month=$13,last_synced_at=$14,sync_source='outlook' WHERE id=$15",
        [p.guestName,bookingDate,p.checkIn,p.checkOut,nights,receivedAmount,amount,p.guestsCount||1,p.childrenCount||0,p.babiesCount||0,cleaningCost,accountingDate.getUTCFullYear(),accountingDate.getUTCMonth()+1,message.receivedDateTime,reservationId]);
    }else{
      const inserted=await pool.query("INSERT INTO reservations(platform,status,guest_name,booking_date,check_in,check_out,nights,gross_amount,booking_gross_amount,guest_paid_amount,platform_fee,net_amount,cleaning_cost,guests_count,children_count,babies_count,needs_crib,needs_high_chair,needs_baby_bath,year,month,external_reservation_id,external_confirmation_code,sync_source,last_synced_at) VALUES($1,'active',$2,$3,$4,$5,$6,$7,NULL,$8,0,$7,$9,$10,$11,0,false,false,false,$12,$13,$14,$14,'outlook',$15) RETURNING id",
        [p.platform,p.guestName,bookingDate,p.checkIn,p.checkOut,nights,receivedAmount,amount,cleaningCost,p.guestsCount||1,p.childrenCount||0,accountingDate.getUTCFullYear(),accountingDate.getUTCMonth()+1,p.externalReservationId,message.receivedDateTime]);
      reservationId=Number(inserted.rows[0].id);
    }
    await autoCreateCleaning(reservationId,p.checkOut,nights);
  }
  await pool.query("INSERT INTO reservation_email_messages(provider_message_id,internet_message_id,platform,external_reservation_id,event_type,received_at,subject,sender,status,parsed_payload,error,processed_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'processed',$9::jsonb,NULL,now()) ON CONFLICT(provider_message_id) DO UPDATE SET status='processed',parsed_payload=EXCLUDED.parsed_payload,error=NULL,processed_at=now()",
    [message.id,message.internetMessageId,p.platform,p.externalReservationId,p.eventType,message.receivedDateTime,message.subject,message.from?.emailAddress?.address,JSON.stringify(p)]);
  if(allowNotifications) await enqueueReservationNotification(reservationId,p.eventType);
  return {status:found.rows[0]?(p.eventType==="cancelled"?"cancelled":"updated"):"imported",reservationId};
}

router.post("/integrations/outlook/review/:id/reprocess", async (req,res) => {
  try {
    const id=Number(req.params.id);
    const result=await pool.query("SELECT * FROM reservation_email_messages WHERE id=$1 AND status='review'",[id]);
    const item=result.rows[0];
    if(!item) return res.status(404).json({error:"Review item not found"});
    const p={...(item.parsed_payload||{})};
    if(!p.externalReservationId) return res.status(400).json({error:"Este correo no contiene un identificador de reserva confirmada."});
    const input=req.body||{};
    const guestName=String(input.guestName??p.guestName??"").trim();
    const checkIn=String(input.checkIn??p.checkIn??"");
    const checkOut=String(input.checkOut??p.checkOut??"");
    const guestPaidAmount=Number(input.guestPaidAmount??p.guestPaidAmount);
    const guestsCount=Number(input.guestsCount??p.guestsCount??1);
    const childrenCount=Number(input.childrenCount??p.childrenCount??0);
    if(!guestName || !/^20\d{2}-\d{2}-\d{2}$/.test(checkIn) || !/^20\d{2}-\d{2}-\d{2}$/.test(checkOut) ||
       !Number.isFinite(guestPaidAmount) || guestPaidAmount<0 || !Number.isInteger(guestsCount) || guestsCount<1 ||
       !Number.isInteger(childrenCount) || childrenCount<0 || childrenCount>guestsCount) {
      return res.status(400).json({error:"Completa huésped, fechas, total pagado por el huésped y número de huéspedes válidos."});
    }
    const parsed={status:"ready",reason:null,payload:{...p,guestName,checkIn,checkOut,guestPaidAmount,guestsCount,childrenCount}};
    const outcome=await applyReservationEmail({
      id:item.provider_message_id,internetMessageId:item.internet_message_id,receivedDateTime:item.received_at,
      subject:item.subject,from:{emailAddress:{address:item.sender}},
    },parsed,false);
    if(outcome.status==="review" || outcome.status==="stale") return res.status(409).json({error:outcome.reason||"El mensaje no se pudo aplicar",outcome});
    return res.json({ok:true,...outcome});
  } catch(error) { return res.status(400).json({error:(error as Error).message}); }
});

router.post("/integrations/outlook/manual/import", async (req,res) => {
  try {
    if (process.env.INTEGRATION_IMPORT_ENABLED !== "true") return res.status(403).json({error:"Historical import is disabled. Set INTEGRATION_IMPORT_ENABLED=true for a local test environment."});
    const ids = Array.isArray(req.body?.messageIds) ? req.body.messageIds.filter((x:any)=>typeof x==="string") : [];
    if (!ids.length || ids.length > 500) return res.status(400).json({error:"Select between 1 and 500 messages."});
    const from = String(req.body.from || ""); const to = String(req.body.to || "");
    const all = await listMessages(from,to,req.body.platform);
    const selected = all.filter(({message})=>ids.includes(message.id)).sort((a,b)=>new Date(a.message.receivedDateTime).getTime()-new Date(b.message.receivedDateTime).getTime());
    if (selected.length !== ids.length) return res.status(400).json({error:"Some selected messages are outside the requested range or no longer available."});
    const outcomes = [];
    for(const {message,parsed} of selected){
      const result=await applyReservationEmail(message,parsed,process.env.INTEGRATION_IMPORT_ALLOW_NOTIFICATIONS==="true");
      outcomes.push({messageId:message.id,...result});
    }
    res.json({outcomes,imported:outcomes.filter(x=>["imported","updated","cancelled"].includes(x.status)).length,updated:outcomes.filter(x=>x.status==="updated").length,cancelled:outcomes.filter(x=>x.status==="cancelled").length,review:outcomes.filter(x=>x.status==="review").length,duplicates:outcomes.filter(x=>x.status==="duplicate").length});
  } catch(error) { res.status(400).json({error:(error as Error).message}); }
});

router.get("/integrations/whatsapp/recipients",async (_req,res)=>{
  const rows=await pool.query("SELECT id,display_name,phone_number,enabled,consent_confirmed,notify_new,notify_modified,notify_cancelled,platforms FROM whatsapp_notification_recipients ORDER BY id");
  res.json(rows.rows);
});
router.post("/integrations/whatsapp/recipients",async (req,res)=>{
  const {displayName,phoneNumber,consentConfirmed=false,enabled=true,notifyNew=true,notifyModified=true,notifyCancelled=true,platforms=["airbnb","booking","vrbo"]}=req.body||{};
  if(!displayName||consentConfirmed!==true||!/^\+[1-9]\d{7,14}$/.test(phoneNumber||"")) return res.status(400).json({error:"Nombre, número E.164 y confirmación de consentimiento obligatorios."});
  const result=await pool.query(`INSERT INTO whatsapp_notification_recipients(display_name,phone_number,consent_confirmed,consent_confirmed_at,enabled,notify_new,notify_modified,notify_cancelled,platforms) VALUES($1,$2,true,now(),$3,$4,$5,$6,$7) RETURNING id,display_name,phone_number,enabled,consent_confirmed,notify_new,notify_modified,notify_cancelled,platforms`,[displayName,phoneNumber,enabled,notifyNew,notifyModified,notifyCancelled,platforms]);
  res.status(201).json(result.rows[0]);
});
router.put("/integrations/whatsapp/recipients/:id",async (req,res)=>{
  const {displayName,phoneNumber,enabled,notifyNew,notifyModified,notifyCancelled,platforms}=req.body||{};
  if(!/^\+[1-9]\d{7,14}$/.test(phoneNumber||"")) return res.status(400).json({error:"Número E.164 no válido."});
  const result=await pool.query(`UPDATE whatsapp_notification_recipients SET display_name=$1,phone_number=$2,enabled=$3,notify_new=$4,notify_modified=$5,notify_cancelled=$6,platforms=$7,updated_at=now() WHERE id=$8 RETURNING id,display_name,phone_number,enabled,notify_new,notify_modified,notify_cancelled,platforms`,[displayName,phoneNumber,enabled,notifyNew,notifyModified,notifyCancelled,platforms,Number(req.params.id)]);
  if(!result.rows[0]) return res.status(404).json({error:"Destinatario no encontrado"});
  return res.json(result.rows[0]);
});
router.delete("/integrations/whatsapp/recipients/:id",async (req,res)=>{
  await pool.query("DELETE FROM whatsapp_notification_recipients WHERE id=$1",[Number(req.params.id)]); res.status(204).end();
});
router.get("/integrations/whatsapp/status", async (_req,res) => {
  const mode = process.env.META_WHATSAPP_MODE === "test" ? "test" : "business";
  const templateName = (process.env.META_WHATSAPP_TEST_TEMPLATE || (mode === "test" ? "hello_world" : "")).trim();
  const languageCode = process.env.META_WHATSAPP_TEST_TEMPLATE_LANGUAGE
    || (mode === "test" ? "en_US" : process.env.META_WHATSAPP_TEMPLATE_LANGUAGE || "en_GB");
  const businessCredentialsConfigured = Boolean(process.env.META_WHATSAPP_ACCESS_TOKEN && process.env.META_WHATSAPP_PHONE_NUMBER_ID && process.env.META_GRAPH_API_VERSION);
  const testCredentialsConfigured = Boolean(process.env.META_WHATSAPP_TEST_ACCESS_TOKEN && process.env.META_WHATSAPP_TEST_PHONE_NUMBER_ID && process.env.META_GRAPH_API_VERSION);
  const credentialsConfigured = mode === "test" ? testCredentialsConfigured : businessCredentialsConfigured;
  const templateConfigured = Boolean(templateName) && (mode === "test"
    ? templateName.toLowerCase() === "hello_world"
    : templateName.toLowerCase() !== "hello_world");
  res.json({
    configured: credentialsConfigured,
    mode,
    phoneNumberIdConfigured: mode === "test"
      ? Boolean(process.env.META_WHATSAPP_TEST_PHONE_NUMBER_ID)
      : Boolean(process.env.META_WHATSAPP_PHONE_NUMBER_ID),
    senderPhoneNumberId: mode === "test"
      ? process.env.META_WHATSAPP_TEST_PHONE_NUMBER_ID || null
      : process.env.META_WHATSAPP_PHONE_NUMBER_ID || null,
    businessCredentialsConfigured,
    testCredentialsConfigured,
    templateName: templateName || null,
    languageCode,
    ready: credentialsConfigured && templateConfigured,
  });
});

router.get("/integrations/whatsapp/outbox",async (_req,res)=>{
  try{
    const rows=await pool.query(`SELECT o.id,o.reservation_id,o.event_type,o.event_version,o.template_name,
      o.provider_message_id,o.status,o.attempts,o.next_attempt_at,o.last_error,o.created_at,o.sent_at,
      r.display_name AS recipient_name,r.phone_number
      FROM whatsapp_notification_outbox o
      LEFT JOIN whatsapp_notification_recipients r ON r.id=o.recipient_id
      ORDER BY o.created_at DESC,o.id DESC LIMIT 100`);
    const counts=await pool.query(`SELECT status,count(*)::int AS count FROM whatsapp_notification_outbox GROUP BY status`);
    return res.json({items:rows.rows,counts:counts.rows});
  }catch(error){return res.status(500).json({error:(error as Error).message});}
});

router.get("/integrations/whatsapp/test/:messageId",async (req,res)=>{
  res.set("Cache-Control","no-store, no-cache, must-revalidate, proxy-revalidate").set("Pragma","no-cache").set("Expires","0");
  try {
    const messageId=String(req.params.messageId||"");
    if(!/^wamid\./.test(messageId)) return res.status(400).json({error:"Identificador de mensaje no válido."});
    await ensureWhatsAppMessageTrackingTable();
    const result=await pool.query("SELECT provider_message_id AS \"messageId\",message_type AS \"messageType\",recipient_phone AS \"recipientPhone\",status,template_name AS \"templateName\",template_language AS \"templateLanguage\",last_error AS \"lastError\",meta_error AS \"metaError\",last_status_at AS \"lastStatusAt\",events,created_at AS \"createdAt\",updated_at AS \"updatedAt\" FROM whatsapp_message_tracking WHERE provider_message_id=$1",[messageId]);
    if(!result.rows[0]) return res.status(404).json({error:"Todavía no hay confirmación de estado para este mensaje.",status:"accepted"});
    return res.json(result.rows[0]);
  } catch(error) { return res.status(500).json({error:(error as Error).message}); }
});

router.post("/integrations/whatsapp/test",async (req,res)=>{
  try {
    const {phoneNumber}=req.body||{};
    if(!/^\+[1-9]\d{7,14}$/.test(phoneNumber||"")) return res.status(400).json({error:"Número E.164 no válido."});
    const recipient=await pool.query("SELECT id FROM whatsapp_notification_recipients WHERE phone_number=$1 AND enabled=true AND consent_confirmed=true",[phoneNumber]);
    if(!recipient.rows[0]) return res.status(403).json({error:"El destinatario debe estar registrado y haber confirmado el consentimiento."});
    const mode=process.env.META_WHATSAPP_MODE === "test" ? "test" : "business";
    // Test sends use the Meta test sender and token; the notification outbox
    // always uses the separate Business credentials below.
    const token=mode === "test" ? process.env.META_WHATSAPP_TEST_ACCESS_TOKEN : process.env.META_WHATSAPP_ACCESS_TOKEN;
    const phoneId=mode === "test" ? process.env.META_WHATSAPP_TEST_PHONE_NUMBER_ID : process.env.META_WHATSAPP_PHONE_NUMBER_ID;
    const version=process.env.META_GRAPH_API_VERSION;
    const templateName=(process.env.META_WHATSAPP_TEST_TEMPLATE || (mode === "test" ? "hello_world" : "")).trim();
    const languageCode=process.env.META_WHATSAPP_TEST_TEMPLATE_LANGUAGE
      || (mode === "test" ? "en_US" : process.env.META_WHATSAPP_TEMPLATE_LANGUAGE || "en_GB");

    if(!token||!phoneId||!version) return res.status(503).json({error:mode === "test"
      ? "Falta configurar META_WHATSAPP_TEST_ACCESS_TOKEN, META_WHATSAPP_TEST_PHONE_NUMBER_ID o META_GRAPH_API_VERSION."
      : "Falta configurar META_WHATSAPP_ACCESS_TOKEN, META_WHATSAPP_PHONE_NUMBER_ID o META_GRAPH_API_VERSION."});
    if(mode === "business" && (!templateName || templateName.toLowerCase() === "hello_world")) {
      return res.status(503).json({error:"Configura META_WHATSAPP_TEST_TEMPLATE con el nombre de una plantilla aprobada para tu número de WhatsApp Business. hello_world solo se permite en modo test con el número público de pruebas de Meta."});
    }
    if(mode === "test" && templateName.toLowerCase() !== "hello_world") {
      return res.status(503).json({error:"En modo test de Meta utiliza la plantilla hello_world. Para tu número Business, cambia META_WHATSAPP_MODE a business y configura una plantilla aprobada."});
    }

    let parameters:string[]=[];
    const rawParameters=process.env.META_WHATSAPP_TEST_TEMPLATE_PARAMETERS;
    if(rawParameters) {
      let parsed:any;
      try { parsed=JSON.parse(rawParameters); }
      catch { return res.status(503).json({error:"META_WHATSAPP_TEST_TEMPLATE_PARAMETERS debe ser un array JSON de textos."}); }
      if(!Array.isArray(parsed) || parsed.some((value:any)=>typeof value!=="string") || parsed.length>10) {
        return res.status(503).json({error:"META_WHATSAPP_TEST_TEMPLATE_PARAMETERS debe ser un array JSON de hasta 10 textos."});
      }
      parameters=parsed;
    }

    const template:any={name:templateName,language:{code:languageCode}};
    if(parameters.length) template.components=[{type:"body",parameters:parameters.map((value)=>({type:"text",text:value}))}];
    const response=await fetch(`https://graph.facebook.com/${version}/${phoneId}/messages`,{
      method:"POST",
      headers:{authorization:`Bearer ${token}`,"content-type":"application/json"},
      body:JSON.stringify({messaging_product:"whatsapp",to:phoneNumber,type:"template",template}),
    });
    const data=await response.json() as any;
    if(!response.ok) {
      const metaError=data.error||{};
      const detail=metaError.message||"WhatsApp send failed";
      const code=metaError.code ? ` (Meta ${metaError.code}${metaError.error_subcode ? `/${metaError.error_subcode}` : ""})` : "";
      return res.status(502).json({error:detail+code,metaError:{type:metaError.type||null,code:metaError.code||null,errorSubcode:metaError.error_subcode||null,fbtraceId:metaError.fbtrace_id||null}});
    }
    const messageId=String(data.messages?.[0]?.id||"");
    if(!messageId) return res.status(502).json({error:"Meta aceptó la solicitud pero no devolvió un identificador de mensaje."});
    await ensureWhatsAppMessageTrackingTable();
    await pool.query(`INSERT INTO whatsapp_message_tracking
      (provider_message_id,message_type,recipient_phone,status,template_name,template_language)
      VALUES($1,'test',$2,'accepted',$3,$4)
      ON CONFLICT(provider_message_id) DO UPDATE SET
        message_type='test',recipient_phone=EXCLUDED.recipient_phone,
        template_name=EXCLUDED.template_name,template_language=EXCLUDED.template_language,updated_at=now()`,
      [messageId,phoneNumber,templateName,languageCode]);
    return res.json({ok:true,messageId,templateName,languageCode,status:"accepted"});
  } catch(error) {return res.status(500).json({error:(error as Error).message});}
});

async function runWhatsAppOutbox() {
  const sender=getWhatsAppSenderConfig();
  const {token,phoneNumberId:phoneId,apiVersion:version,languageCode}=sender;
  const claimed=await pool.query("WITH picked AS (SELECT id FROM whatsapp_notification_outbox WHERE (status='pending' OR (status='sending' AND claimed_at<now()-interval '10 minutes')) AND next_attempt_at<=now() AND attempts<5 ORDER BY id LIMIT 20 FOR UPDATE SKIP LOCKED) UPDATE whatsapp_notification_outbox o SET status='sending',claimed_at=now(),attempts=o.attempts+1 FROM picked WHERE o.id=picked.id RETURNING o.*");
  const results=[];
  for(const item of claimed.rows){
    const recipient=await pool.query("SELECT phone_number FROM whatsapp_notification_recipients WHERE id=$1 AND enabled=true AND consent_confirmed=true",[item.recipient_id]);
    if(!recipient.rows[0]){await pool.query("UPDATE whatsapp_notification_outbox SET status='failed',last_error='Recipient disabled or deleted' WHERE id=$1",[item.id]);continue;}
    const response=await fetch("https://graph.facebook.com/"+version+"/"+phoneId+"/messages",{method:"POST",headers:{authorization:"Bearer "+token,"content-type":"application/json"},body:JSON.stringify({messaging_product:"whatsapp",to:recipient.rows[0].phone_number,type:"template",template:{name:item.template_name,language:{code:languageCode},components:[{type:"body",parameters:(item.template_parameters||[]).map((value:string)=>({type:"text",text:String(value)}))}]}})});
    const data=await response.json() as any;
    if(response.ok){
      const messageId=String(data.messages?.[0]?.id||"");
      await pool.query("UPDATE whatsapp_notification_outbox SET status='sent',provider_message_id=$1,sent_at=now(),last_error=NULL WHERE id=$2",[messageId,item.id]);
      if(messageId){
        await ensureWhatsAppMessageTrackingTable();
        await pool.query(`INSERT INTO whatsapp_message_tracking(provider_message_id,message_type,recipient_phone,status,template_name,template_language)
          VALUES($1,'notification',$2,'sent',$3,$4)
          ON CONFLICT(provider_message_id) DO UPDATE SET message_type='notification',recipient_phone=EXCLUDED.recipient_phone,status='sent',updated_at=now()`,
          [messageId,recipient.rows[0].phone_number,item.template_name,languageCode]);
      }
      results.push({id:item.id,status:"sent"});
    }
    else {const delay=Math.min(60,2**Number(item.attempts));await pool.query("UPDATE whatsapp_notification_outbox SET status=$1,last_error=$2,next_attempt_at=now()+($3 || ' minutes')::interval WHERE id=$4",[Number(item.attempts)>=5?"failed":"pending",data.error?.message||"WhatsApp error",String(delay),item.id]);results.push({id:item.id,status:"failed"});}
  }
  return {processed:results.length,results};
}

async function renewOutlookSubscriptions() {
  const expiring=await pool.query("SELECT * FROM reservation_email_subscriptions WHERE status='active' AND expires_at<now()+interval '24 hours'");
  const token=expiring.rows.length?await graphToken():null;
  const results=[];
  for(const subscription of expiring.rows){
    try{
      const expiresAt=new Date(Date.now()+48*60*60*1000).toISOString();
      const response=await fetch(GRAPH+"/subscriptions/"+encodeURIComponent(subscription.subscription_id),{method:"PATCH",headers:{authorization:"Bearer "+token,"content-type":"application/json"},body:JSON.stringify({expirationDateTime:expiresAt})});
      const data=await response.json() as any;
      if(!response.ok)throw new Error(data.error?.message||"Graph subscription renewal failed");
      await pool.query("UPDATE reservation_email_subscriptions SET expires_at=$1,updated_at=now() WHERE subscription_id=$2",[data.expirationDateTime,subscription.subscription_id]);
      results.push({id:subscription.subscription_id,status:"renewed"});
    }catch(error){
      await pool.query("UPDATE reservation_email_subscriptions SET status='reauthorization_required',updated_at=now() WHERE subscription_id=$1",[subscription.subscription_id]);
      results.push({id:subscription.subscription_id,status:"failed",error:(error as Error).message});
    }
  }
  return results;
}

async function reconcileOutlookDelta() {
  const row=await integration();
  if(!row?.encrypted_access_token) return {scanned:0,status:"not_connected"};
  const baseline=!row.last_sync_at;
  let url:string|undefined=row.delta_link||GRAPH+"/me/mailFolders/inbox/messages/delta?$select=id,internetMessageId,subject,from,receivedDateTime,body";
  let scanned=0,pages=0;
  try{
    while(url && pages<10){
      const page=await graphGet(url);
      for(const message of page.value||[]){
        if(!message.id || message["@removed"]) continue;
        if(!baseline){
          await pool.query("INSERT INTO reservation_email_jobs(subscription_id,resource,message_id,change_type) VALUES('delta-reconcile',$1,$2,'updated') ON CONFLICT(subscription_id,message_id) DO NOTHING",["me/messages/"+message.id,message.id]);
          scanned++;
        }
      }
      url=page["@odata.nextLink"]||page["@odata.deltaLink"]||undefined;
      if(page["@odata.nextLink"]){
        await pool.query("UPDATE reservation_email_integrations SET delta_link=$1,updated_at=now() WHERE provider='microsoft_graph'",[url]);
      }else if(page["@odata.deltaLink"]){
        await pool.query("UPDATE reservation_email_integrations SET delta_link=$1,last_sync_at=now(),updated_at=now() WHERE provider='microsoft_graph'",[page["@odata.deltaLink"]]);
        url=undefined;
      }else{url=undefined;}
      pages++;
    }
    return {scanned,pages,status:baseline?(url?"initial_baseline_continuing":"initial_baseline_complete"):(url?"continuing":"complete")};
  }catch(error){
    const message=(error as Error).message;
    if(/410|syncstate|resync/i.test(message)){
      await pool.query("UPDATE reservation_email_integrations SET delta_link=NULL,last_sync_at=NULL,updated_at=now() WHERE provider='microsoft_graph'");
      return {scanned,pages,status:"delta_reset"};
    }
    throw error;
  }
}

async function processOutlookJobs() {
  const claimed=await pool.query("WITH picked AS (SELECT id FROM reservation_email_jobs WHERE status='pending' OR (status='processing' AND updated_at<now()-interval '10 minutes') ORDER BY received_at LIMIT 20 FOR UPDATE SKIP LOCKED) UPDATE reservation_email_jobs j SET status='processing',updated_at=now(),attempts=j.attempts+1 FROM picked WHERE j.id=picked.id RETURNING j.*");
  const results=[];
  for(const job of claimed.rows){
    try{
      if(!job.message_id){await pool.query("UPDATE reservation_email_jobs SET status='processed',processed_at=now(),updated_at=now() WHERE id=$1",[job.id]);continue;}
      const message=await graphGet(GRAPH+"/me/messages/"+encodeURIComponent(job.message_id)+"?$select=id,internetMessageId,subject,from,receivedDateTime,body");
      const parsed=parseMessage(message);
      if(parsed.status==="ignored"){await pool.query("UPDATE reservation_email_jobs SET status='processed',processed_at=now() WHERE id=$1",[job.id]);continue;}
      const result=await applyReservationEmail(message,parsed,true);
      if(result.status==="review"){
        // applyReservationEmail has already persisted the review payload (including
        // any linked Booking.com request details).
        await pool.query("UPDATE reservation_email_jobs SET status='processed',processed_at=now() WHERE id=$1",[job.id]);
      }else{await pool.query("UPDATE reservation_email_jobs SET status='processed',processed_at=now(),last_error=NULL WHERE id=$1",[job.id]);}
      results.push({id:job.id,status:result.status});
    }catch(error){
      const attempts=Number(job.attempts);
      await pool.query("UPDATE reservation_email_jobs SET status=$1,last_error=$2,updated_at=now() WHERE id=$3",[attempts>=5?"failed":"pending",(error as Error).message,job.id]);
      results.push({id:job.id,status:"failed"});
    }
  }
  return {processed:results.length,results};
}

integrationsPublicRouter.get("/integrations/cron",async(req,res)=>{
  const secret=process.env.CRON_SECRET||"";
  const authorization=String(req.headers.authorization||"");
  if(!secret || !constantTimeEqual(authorization,"Bearer "+secret)) return res.sendStatus(401);
  try{
    const renewals=await renewOutlookSubscriptions();
    const delta=await reconcileOutlookDelta();
    const outlook=await processOutlookJobs();
    const whatsapp=await runWhatsAppOutbox();
    return res.json({renewals,delta,outlook,whatsapp});
  }catch(error){return res.status(500).json({error:(error as Error).message});}
});

router.post("/integrations/whatsapp/outbox/run",async (_req,res)=>{
  try{res.json(await runWhatsAppOutbox());}  catch(error){res.status(500).json({error:(error as Error).message});}
});

export default router;