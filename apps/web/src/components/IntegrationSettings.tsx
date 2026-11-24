import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authFetch } from "@/lib/auth-fetch";

const API = ((import.meta.env as Record<string,string>).VITE_API_BASE_URL ?? "").replace(/\/$/,"");
type PreviewItem = {messageId:string;subject:string;receivedAt:string;platform:string;status:string;reason?:string|null;payload?:any};

export function IntegrationSettings() {
  const [connected,setConnected]=useState(false);
  const [from,setFrom]=useState("2026-01-01");
  const [to,setTo]=useState(new Date().toISOString().slice(0,10));
  const [platform,setPlatform]=useState("all");
  const [items,setItems]=useState<PreviewItem[]>([]);
  const [reviewItems,setReviewItems]=useState<any[]>([]);
  const [selected,setSelected]=useState<string[]>([]);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [recipients,setRecipients]=useState<any[]>([]);
  const [name,setName]=useState("");
  const [phone,setPhone]=useState("");
  const [consent,setConsent]=useState(false);
  const [whatsappConfig,setWhatsappConfig]=useState<any>(null);

  const load=async()=>{
    const [status,people,whatsapp]=await Promise.all([
      authFetch(`${API}/api/integrations/gmail/status`),
      authFetch(`${API}/api/integrations/whatsapp/recipients`),
      authFetch(`${API}/api/integrations/whatsapp/status`)
    ]);
    if(status.ok)setConnected((await status.json()).connected);
    if(people.ok)setRecipients(await people.json());
    if(whatsapp.ok)setWhatsappConfig(await whatsapp.json());
    const review=await authFetch(`${API}/api/integrations/gmail/review`);
    if(review.ok)setReviewItems(await review.json());
  };
  useEffect(()=>{load().catch(console.error);},[]);
  const connect=async()=>{
    setBusy(true);setMessage("");
    try{
      const r=await authFetch(`${API}/api/integrations/gmail/connect`);
      const d=await r.json();if(!r.ok)throw new Error(d.error||"No se pudo iniciar la conexión con Gmail");
      window.location.href=d.url;
    }catch(e){setMessage((e as Error).message);setBusy(false);}
  };
  const preview=async()=>{
    setBusy(true);setMessage("");setSelected([]);
    try{
      const r=await authFetch(`${API}/api/integrations/gmail/manual/preview`,{method:"POST",body:JSON.stringify({from,to,platform:platform==="all"?undefined:platform})});
      const d=await r.json();if(!r.ok)throw new Error(d.error || "Error");
      setItems(d.items || []);setMessage(`Analizados: ${d.total}; nuevos posibles: ${d.newCount}; duplicados: ${d.duplicates}; revisión: ${d.review}`);
      await load();
    }catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
  };
  const importSelected=async()=>{
    if(!selected.length || !confirm(`¿Importar ${selected.length} mensajes seleccionados? No se enviarán WhatsApp históricos.`))return;
    setBusy(true);
    try{
      const r=await authFetch(`${API}/api/integrations/gmail/manual/import`,{method:"POST",body:JSON.stringify({from,to,platform:platform==="all"?undefined:platform,messageIds:selected})});
      const d=await r.json();if(!r.ok)throw new Error(d.error || "Error al importar");
      setMessage(`Importadas: ${d.imported}; duplicadas: ${d.duplicates}; revisión: ${d.review}`);
      setItems(current=>current.filter(x=>!selected.includes(x.messageId)));setSelected([]);
      await load();
    }catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
  };
  const updateReviewField=(id:number,key:string,value:any)=>setReviewItems(current=>current.map(item=>{
    if(item.id!==id)return item;
    const p=item.parsed_payload||{};
    const next={...p,[key]:value};
    if(key==="childrenCount"||key==="babiesCount"){
      const adults=Math.max(1,Number(p.guestsCount??1)-Number(p.childrenCount??0)-Number(p.babiesCount??0));
      next.guestsCount=adults+Number(next.childrenCount??0)+Number(next.babiesCount??0);
    }
    return {...item,parsed_payload:next};
  }));
  const reprocessReview=async(item:any)=>{
    const p=item.parsed_payload||{};
    setBusy(true);
    try{
      const r=await authFetch(API+"/api/integrations/gmail/review/"+item.id+"/reprocess",{method:"POST",body:JSON.stringify({
        externalReservationId:p.externalReservationId,guestName:p.guestName,checkIn:p.checkIn,checkOut:p.checkOut,guestPaidAmount:p.guestPaidAmount,
        guestsCount:p.guestsCount,childrenCount:p.childrenCount,babiesCount:p.babiesCount
      })});
      const d=await r.json();if(!r.ok)throw new Error(d.error||"No se pudo reprocessar");
      setMessage("Reserva importada correctamente. No se ha enviado ninguna notificación histórica.");
      await load();
    }catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
  };
  const ignoreReview=async(id:number)=>{
    const r=await authFetch(API+"/api/integrations/gmail/review/"+id+"/ignore",{method:"POST"});
    if(r.ok){setReviewItems(current=>current.filter(item=>item.id!==id));}
  };
  const add=async()=>{
    const r=await authFetch(`${API}/api/integrations/whatsapp/recipients`,{method:"POST",body:JSON.stringify({displayName:name,phoneNumber:phone,consentConfirmed:consent})});
    const d=await r.json();if(!r.ok)return setMessage(d.error || "No se pudo añadir");
    setName("");setPhone("");setConsent(false);await load();
  };
  const updateRecipient=async(person:any,key:string,value:any)=>{
    const payload={displayName:person.display_name,phoneNumber:person.phone_number,enabled:person.enabled,notifyNew:person.notify_new,notifyModified:person.notify_modified,notifyCancelled:person.notify_cancelled,platforms:person.platforms,[key]:value};
    const r=await authFetch(API+"/api/integrations/whatsapp/recipients/"+person.id,{method:"PUT",body:JSON.stringify(payload)});
    const d=await r.json();if(!r.ok){setMessage(d.error||"No se pudo actualizar el destinatario");return;}await load();
  };
  const test=async(phoneNumber:string)=>{
    if(!whatsappConfig?.ready) {
      setMessage("La configuración de WhatsApp no está lista. Revisa el modo y la plantilla de prueba en las variables de entorno de la API.");
      return;
    }
    setBusy(true);setMessage("Enviando mensaje de prueba a Meta...");
    try {
      const r=await authFetch(`${API}/api/integrations/whatsapp/test`,{method:"POST",body:JSON.stringify({phoneNumber})});
      const d=await r.json();
      if(!r.ok) throw new Error(d.error || "Error WhatsApp");
      setMessage(`Meta ha aceptado el mensaje (${d.messageId}). Esperando confirmación de entrega...`);
      let latest:any={status:"accepted"};
      for(let attempt=0;attempt<8;attempt++){
        await new Promise(resolve=>setTimeout(resolve,1500));
        const statusResponse=await authFetch(`${API}/api/integrations/whatsapp/test/${encodeURIComponent(d.messageId)}`);
        if(statusResponse.ok){
          latest=await statusResponse.json();
          if(["delivered","read","failed"].includes(latest.status)) break;
        }
      }
      const labels:Record<string,string>={accepted:"Aceptado por Meta; pendiente de confirmación",sent:"Enviado por Meta; pendiente de entrega",delivered:"Entregado al dispositivo",read:"Leído",failed:"Fallido"};
      const summary=labels[latest.status]||`Estado: ${latest.status}`;
      setMessage(`Prueba ${d.templateName} (${d.languageCode}): ${summary} · ${d.messageId}${latest.lastError ? ` · Error: ${latest.lastError}` : ""}`);
    } catch(e) {
      setMessage((e as Error).message);
    } finally {setBusy(false);}
  };
  return <Card className="shadow-sm">
    <CardHeader className="bg-muted/30 border-b pb-4"><CardTitle className="text-base">Integración de Gmail y WhatsApp</CardTitle></CardHeader>
    <CardContent className="p-6 space-y-6">
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div><h3 className="font-semibold">Gmail</h3><p className="text-sm text-muted-foreground">{connected?"Cuenta conectada":"Cuenta no conectada"}</p></div>
          <div className="flex gap-2"><Button onClick={connect} disabled={connected||busy}>{busy?"Conectando...":"Conectar Gmail"}</Button></div>
        </div>
        <p className="text-sm text-muted-foreground">Conecta una cuenta Gmail y busca correos de Airbnb, Booking.com y Vrbo. Analiza primero los mensajes y selecciona manualmente qué reservas importar. La sincronización automática se configurará después de validar esta prueba.</p>
        <div className="border rounded-md p-3 space-y-2">
          <div className="flex items-center justify-between"><h4 className="font-semibold text-sm">Correos pendientes de revisión</h4><span className="text-xs text-muted-foreground">{reviewItems.length}</span></div>
          {reviewItems.length===0?<p className="text-xs text-muted-foreground">No hay excepciones pendientes.</p>:reviewItems.map(item=>{
            const p=item.parsed_payload||{};
            return <div key={item.id} className="border-t pt-3 space-y-2 text-sm">
              <div className="flex items-start justify-between gap-2"><span className="min-w-0"><strong>{item.platform||"Correo"} · {item.event_type||"evento"}</strong><br/>{item.subject}<br/><span className="text-xs text-muted-foreground">{item.error||"Datos incompletos"}</span></span><Button size="sm" variant="outline" onClick={()=>ignoreReview(item.id)}>Ignorar</Button></div>
              {item.external_reservation_id || item.platform!=="booking"?<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div><Label>ID de reserva</Label><Input value={p.externalReservationId||""} onChange={e=>updateReviewField(item.id,"externalReservationId",e.target.value)} placeholder="Identificador de la plataforma"/></div>
                <div><Label>Huésped</Label><Input value={p.guestName||""} onChange={e=>updateReviewField(item.id,"guestName",e.target.value)} placeholder="Nombre completo"/></div>
                <div><Label>Total pagado por huésped (€)</Label><Input type="number" min="0" step="0.01" value={p.guestPaidAmount??""} onChange={e=>updateReviewField(item.id,"guestPaidAmount",e.target.value===""?"":Number(e.target.value))}/></div>
                <div><Label>Entrada</Label><Input type="date" value={p.checkIn||""} onChange={e=>updateReviewField(item.id,"checkIn",e.target.value)}/></div>
                <div><Label>Salida</Label><Input type="date" value={p.checkOut||""} onChange={e=>updateReviewField(item.id,"checkOut",e.target.value)}/></div>
                <div><Label>Adultos</Label><Input type="number" min="1" step="1" value={Math.max(1,Number(p.guestsCount??1)-Number(p.childrenCount??0)-Number(p.babiesCount??0))} onChange={e=>updateReviewField(item.id,"guestsCount",Math.max(1,Number(e.target.value)||1)+Number(p.childrenCount??0)+Number(p.babiesCount??0))}/></div>
                <div><Label>Menores</Label><Input type="number" min="0" step="1" value={p.childrenCount??0} onChange={e=>updateReviewField(item.id,"childrenCount",Math.max(0,Number(e.target.value)||0))}/></div>
                <div><Label>Bebés</Label><Input type="number" min="0" step="1" value={p.babiesCount??0} onChange={e=>updateReviewField(item.id,"babiesCount",Math.max(0,Number(e.target.value)||0))}/></div>
                <div className="sm:col-span-2"><Button size="sm" disabled={busy} onClick={()=>reprocessReview(item)}>Guardar y crear/actualizar reserva</Button></div>
              </div>:<p className="text-xs text-muted-foreground">Solicitud Booking.com sin identificador confirmado. Se vinculará automáticamente cuando llegue una confirmación compatible; si hay varias coincidencias, quedará pendiente de revisión.</p>}
            </div>;
          })}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div><Label>Desde</Label><Input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></div>
          <div><Label>Hasta</Label><Input type="date" value={to} onChange={e=>setTo(e.target.value)}/></div>
          <div><Label>Plataforma</Label><select className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={platform} onChange={e=>setPlatform(e.target.value)}><option value="all">Todas</option><option value="airbnb">Airbnb</option><option value="booking">Booking.com</option><option value="vrbo">Vrbo</option></select></div>
        </div>
        <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={!connected||busy} onClick={preview}>{busy?"Procesando...":"Analizar correos"}</Button><Button disabled={!selected.length||busy} onClick={importSelected}>Procesar seleccionadas ({selected.length})</Button></div>
        {message&&<p className="rounded-md bg-muted p-3 text-sm">{message}</p>}
        {items.length>0&&<div className="max-h-96 overflow-auto rounded-md border p-3 space-y-2">{items.map(item=><label key={item.messageId} className="flex gap-3 border-b last:border-0 pb-2 text-sm">
          <input type="checkbox" disabled={item.status==="duplicate"} checked={selected.includes(item.messageId)} onChange={e=>setSelected(current=>e.target.checked?[...current,item.messageId]:current.filter(x=>x!==item.messageId))}/>
          <span><strong>{item.platform} · {item.status}</strong><br/>{item.subject}<br/><span className="text-muted-foreground">{item.reason || item.receivedAt}</span></span>
        </label>)}</div>}
        <p className="text-xs text-muted-foreground">La importación requiere INTEGRATION_IMPORT_ENABLED=true en local. Las solicitudes pendientes y los mensajes incompletos quedan para revisión; puedes completar los datos de una confirmación y reprocessarla. No se envían notificaciones históricas.</p>
      </section>
      <section className="border-t pt-5 space-y-3">
        <h3 className="font-semibold">Destinatarios de WhatsApp</h3>
        <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2"><Input placeholder="Nombre" value={name} onChange={e=>setName(e.target.value)}/><Input placeholder="+447..." value={phone} onChange={e=>setPhone(e.target.value)}/><Button onClick={add} disabled={!name.trim()||!phone.trim()||!consent}>Añadir</Button></div><label className="flex items-start gap-2 text-xs text-muted-foreground"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/>Confirmo que este destinatario ha aceptado recibir notificaciones por WhatsApp.</label>
        {recipients.map(person=><div key={person.id} className="space-y-3 border rounded-md p-3 text-sm"><div className="flex flex-wrap items-center justify-between gap-2"><span><strong>{person.display_name}</strong><br/>{person.phone_number}</span><div className="flex gap-2"><Button size="sm" variant="outline" onClick={()=>test(person.phone_number)}>Enviar prueba</Button><Button size="sm" variant="ghost" onClick={async()=>{await authFetch(`${API}/api/integrations/whatsapp/recipients/${person.id}`,{method:"DELETE"});await load();}}>Eliminar</Button></div></div><div className="flex flex-wrap gap-4 text-xs"><label className="flex gap-1 items-center"><input type="checkbox" checked={person.enabled} onChange={e=>updateRecipient(person,"enabled",e.target.checked)}/>Activo</label><label className="flex gap-1 items-center"><input type="checkbox" checked={person.notify_new} onChange={e=>updateRecipient(person,"notifyNew",e.target.checked)}/>Nuevas</label><label className="flex gap-1 items-center"><input type="checkbox" checked={person.notify_modified} onChange={e=>updateRecipient(person,"notifyModified",e.target.checked)}/>Modificaciones</label><label className="flex gap-1 items-center"><input type="checkbox" checked={person.notify_cancelled} onChange={e=>updateRecipient(person,"notifyCancelled",e.target.checked)}/>Cancelaciones</label></div></div>)}
        <div className="rounded-md bg-muted/40 p-3 text-xs text-muted-foreground space-y-1">
          {whatsappConfig?.ready ? (
            <p>Configuración lista · modo {whatsappConfig.mode === "test" ? "prueba Meta" : "WhatsApp Business"} · plantilla <strong>{whatsappConfig.templateName}</strong> · idioma {whatsappConfig.languageCode}.</p>
          ) : (
            <p>Falta configurar la plantilla de prueba en las variables de entorno de la API. Para un número Business, define META_WHATSAPP_MODE=business, META_WHATSAPP_TEST_TEMPLATE con una plantilla aprobada y META_WHATSAPP_TEST_TEMPLATE_LANGUAGE con su idioma. hello_world solo se admite en modo test con el número público de Meta.</p>
          )}
          <p>Las notificaciones automáticas usan sus propias plantillas aprobadas y no dependen de esta plantilla de prueba.</p>
        </div>
      </section>
    </CardContent>
  </Card>;
}
