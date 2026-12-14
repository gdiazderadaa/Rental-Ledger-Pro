import { Router } from "express";
import { createHash, randomBytes, createECDH, createPrivateKey, sign, createCipheriv, hkdfSync } from "node:crypto";
import { pool } from "@workspace/db";
export const pushPublicRouter=Router(), pushAdminRouter=Router();
const appName="San Ignacio 2", b64=(v:Buffer|string)=>Buffer.from(v).toString("base64url"), hash=(v:string)=>createHash("sha256").update(v).digest("hex");
function keys(){const pub=process.env.WEB_PUSH_VAPID_PUBLIC_KEY||"",priv=process.env.WEB_PUSH_VAPID_PRIVATE_KEY||"";if(!pub||!priv)throw Error("Configura las claves VAPID WEB_PUSH_VAPID_PUBLIC_KEY y WEB_PUSH_VAPID_PRIVATE_KEY.");return{pub,priv};}
function auth(endpoint:string){const {pub,priv}=keys(),u=new URL(endpoint),p=Buffer.from(pub,"base64url");if(p.length!==65)throw Error("VAPID public key inválida");const h=b64(JSON.stringify({typ:"JWT",alg:"ES256"})),d=b64(JSON.stringify({aud:u.origin,exp:Math.floor(Date.now()/1000)+43200,sub:process.env.WEB_PUSH_SUBJECT||"mailto:admin@example.com"})),input=h+"."+d;
const key=createPrivateKey({key:{kty:"EC",crv:"P-256",x:b64(p.subarray(1,33)),y:b64(p.subarray(33,65)),d:priv},format:"jwk"});
return "vapid t="+input+"."+b64(sign("sha256",Buffer.from(input),{key,dsaEncoding:"ieee-p1363"}))+", k="+pub;}
function encrypt(sub:any,text:string){const client=Buffer.from(sub.p256dh,"base64url"),secret=Buffer.from(sub.auth,"base64url"),ec=createECDH("prime256v1");ec.generateKeys();const server=ec.getPublicKey(),shared=ec.computeSecret(client);
const info=Buffer.concat([Buffer.from("WebPush: info\0"),client,server]),ikm=Buffer.from(hkdfSync("sha256",shared,secret,info,32)),salt=randomBytes(16);
const cek=Buffer.from(hkdfSync("sha256",ikm,salt,Buffer.from("Content-Encoding: aes128gcm\0"),16)),nonce=Buffer.from(hkdfSync("sha256",ikm,salt,Buffer.from("Content-Encoding: nonce\0"),12));
const c=createCipheriv("aes-128-gcm",cek,nonce),data=Buffer.concat([c.update(Buffer.concat([Buffer.from(text),Buffer.from([2])])),c.final(),c.getAuthTag()]);
const head=Buffer.alloc(21);salt.copy(head);head.writeUInt32BE(4096,16);head[20]=server.length;return Buffer.concat([head,server,data]);}
async function deliver(device:any,payload:any){const body=encrypt({p256dh:device.p256dh,auth:device.auth},JSON.stringify(payload));
const response=await fetch(device.endpoint,{method:"POST",headers:{Authorization:auth(device.endpoint),"Content-Encoding":"aes128gcm","Content-Type":"application/octet-stream",TTL:"86400",Urgency:"high"},body});
if(response.status===404||response.status===410){await pool.query("DELETE FROM push_notification_devices WHERE id=$1",[device.id]);return;}
if(!response.ok)throw Error("Proveedor push: HTTP "+response.status);
await pool.query("UPDATE push_notification_devices SET last_seen_at=now() WHERE id=$1",[device.id]);}
pushPublicRouter.get("/push/public-key",(_q,s)=>{try{s.set("Cache-Control","no-store").json({publicKey:keys().pub,appName});}catch(e){s.status(503).json({error:(e as Error).message});}});
pushPublicRouter.post("/push/enroll",async(q,s)=>{try{const token=String(q.body?.token||""),name=String(q.body?.deviceName||"").trim().slice(0,80),sub=q.body?.subscription;
if(!token||!name||!sub?.endpoint||!sub?.keys?.p256dh||!sub?.keys?.auth||!String(sub.endpoint).startsWith("https://"))return s.status(400).json({error:"Invitación, nombre y suscripción válidos son obligatorios."});
const inv=await pool.query("UPDATE push_enrollment_invites SET used_at=now() WHERE token_hash=$1 AND used_at IS NULL AND expires_at>now() RETURNING id",[hash(token)]);
if(!inv.rows[0])return s.status(410).json({error:"Invitación caducada o utilizada. Solicita otra a administración."});
await pool.query(`INSERT INTO push_notification_devices(display_name,endpoint,p256dh,auth) VALUES($1,$2,$3,$4)
ON CONFLICT(endpoint) DO UPDATE SET display_name=EXCLUDED.display_name,p256dh=EXCLUDED.p256dh,auth=EXCLUDED.auth,enabled=true,last_seen_at=now()`,[name,sub.endpoint,sub.keys.p256dh,sub.keys.auth]);
s.status(201).json({ok:true,appName});
}catch(e){s.status(500).json({error:(e as Error).message});}});
pushAdminRouter.get("/push/devices",async(_q,s)=>{const x=await pool.query("SELECT id,display_name,enabled,notify_new,notify_modified,notify_cancelled,created_at,last_seen_at FROM push_notification_devices ORDER BY created_at DESC");s.json(x.rows);});
pushAdminRouter.post("/push/invitations",async(_q,s)=>{try{const token=randomBytes(32).toString("base64url"),expires=new Date(Date.now()+86400000),base=(process.env.WEB_APP_URL||"").replace(/\/$/,"");if(!base)return s.status(503).json({error:"WEB_APP_URL no configurada."});
await pool.query("INSERT INTO push_enrollment_invites(token_hash,expires_at) VALUES($1,$2)",[hash(token),expires]);const inviteUrl=new URL("/push-setup",base);inviteUrl.searchParams.set("token",token);const bypass=process.env.WEB_APP_PROTECTION_BYPASS;if(bypass)inviteUrl.searchParams.set("x-vercel-protection-bypass",bypass);s.status(201).json({url:inviteUrl.toString(),expiresAt:expires});}catch(e){s.status(500).json({error:(e as Error).message});}});
pushAdminRouter.patch("/push/devices/:id",async(q,s)=>{const b=q.body||{},x=await pool.query(`UPDATE push_notification_devices SET enabled=COALESCE($1,enabled),notify_new=COALESCE($2,notify_new),notify_modified=COALESCE($3,notify_modified),notify_cancelled=COALESCE($4,notify_cancelled) WHERE id=$5 RETURNING id,display_name,enabled,notify_new,notify_modified,notify_cancelled`,[typeof b.enabled==="boolean"?b.enabled:null,typeof b.notifyNew==="boolean"?b.notifyNew:null,typeof b.notifyModified==="boolean"?b.notifyModified:null,typeof b.notifyCancelled==="boolean"?b.notifyCancelled:null,Number(q.params.id)]);if(!x.rows[0])return s.sendStatus(404);s.json(x.rows[0]);});
pushAdminRouter.delete("/push/devices/:id",async(q,s)=>{await pool.query("DELETE FROM push_notification_devices WHERE id=$1",[Number(q.params.id)]);s.sendStatus(204);});
pushAdminRouter.post("/push/test/:id",async(q,s)=>{try{const x=await pool.query("SELECT * FROM push_notification_devices WHERE id=$1 AND enabled=true",[Number(q.params.id)]);if(!x.rows[0])return s.status(404).json({error:"Dispositivo no encontrado."});await deliver(x.rows[0],{title:appName,body:"Las notificaciones están configuradas correctamente.",url:"/settings",tag:"push-test"});s.json({ok:true});}catch(e){s.status(502).json({error:(e as Error).message});}});
export async function sendReservationPush(id:number,event:"new"|"modified"|"cancelled"){const x=await pool.query("SELECT id,platform,guest_name,check_in,check_out FROM reservations WHERE id=$1",[id]),r=x.rows[0];if(!r)return;
const flag=event==="new"?"notify_new":event==="modified"?"notify_modified":"notify_cancelled",d=await pool.query("SELECT * FROM push_notification_devices WHERE enabled=true AND "+flag+"=true");
const label=event==="new"?"Nueva reserva":event==="modified"?"Reserva modificada":"Reserva cancelada";
const payload={title:appName+" · "+label,body:String(r.guest_name)+" · "+String(r.check_in).slice(0,10)+" – "+String(r.check_out).slice(0,10)+" · "+r.platform,url:"/reservations?reservationId="+id,reservationId:id,eventType:event,tag:"reservation-"+id+"-"+event};
const result=await Promise.allSettled(d.rows.map((device:any)=>deliver(device,payload)));const errors=result.filter(v=>v.status==="rejected");if(errors.length)console.error("[push] fallos de entrega",errors.length);}


export async function sendNukiAccessCodeReminderPush(reservationId:number,checkIn:string) {
  const reservation=await pool.query("SELECT id,guest_name,check_in FROM reservations WHERE id=$1 AND status='active'",[reservationId]);
  const r=reservation.rows[0];
  if(!r) return {devices:0,failed:0};
  const devices=await pool.query("SELECT * FROM push_notification_devices WHERE enabled=true");
  const payload={
    title:appName+" · Comprobar código Nuki",
    body:"Comprueba que el código de acceso está creado para "+String(r.guest_name)+" · Entrada: "+String(checkIn).slice(0,10),
    url:"/reservations?reservationId="+reservationId,
    reservationId,
    eventType:"nuki_access_code_reminder",
    tag:"nuki-access-code-reminder-"+reservationId+"-"+String(checkIn).slice(0,10)
  };
  const results=await Promise.allSettled(devices.rows.map((device:any)=>deliver(device,payload)));
  const failed=results.filter(result=>result.status==="rejected").length;
  if(failed) console.error("[push] Nuki reminder delivery failures",failed);
  return {devices:devices.rows.length,failed};
}
