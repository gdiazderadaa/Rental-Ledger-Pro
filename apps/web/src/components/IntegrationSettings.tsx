import {useEffect,useState} from "react";import{Card,CardContent,CardHeader,CardTitle}from"@/components/ui/card";import{Button}from"@/components/ui/button";import{Input}from"@/components/ui/input";import{Label}from"@/components/ui/label";import{authFetch}from"@/lib/auth-fetch";
const API=((import.meta.env as Record<string,string>).VITE_API_BASE_URL??"").replace(/\/$/,"");type PreviewItem={messageId:string;subject:string;receivedAt:string;platform:string;status:string;reason?:string|null;payload?:any};
export function IntegrationSettings(){const[connected,setConnected]=useState(false),[from,setFrom]=useState("2026-01-01"),[to,setTo]=useState(new Date().toISOString().slice(0,10)),[platform,setPlatform]=useState("all"),[items,setItems]=useState<PreviewItem[]>([]),[reviewItems,setReviewItems]=useState<any[]>([]),[selected,setSelected]=useState<string[]>([]),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
const load=async()=>{const s=await authFetch(API+"/api/integrations/gmail/status");if(s.ok)setConnected((await s.json()).connected);const r=await authFetch(API+"/api/integrations/gmail/review");if(r.ok)setReviewItems(await r.json());};useEffect(()=>{load().catch(console.error);},[]);
const connect=async()=>{setBusy(true);setMessage("");try{const r=await authFetch(API+"/api/integrations/gmail/connect"),d=await r.json();if(!r.ok)throw Error(d.error||"No se pudo iniciar la conexión");location.href=d.url;}catch(e){setMessage((e as Error).message);setBusy(false);}};
const preview=async()=>{setBusy(true);setMessage("");setSelected([]);try{const r=await authFetch(API+"/api/integrations/gmail/manual/preview",{method:"POST",body:JSON.stringify({from,to,platform:platform==="all"?undefined:platform})}),d=await r.json();if(!r.ok)throw Error(d.error||"Error");setItems(d.items||[]);setMessage(`Analizados: ${d.total}; nuevos: ${d.newCount}; duplicados: ${d.duplicates}; revisión: ${d.review}`);await load();}catch(e){setMessage((e as Error).message);}finally{setBusy(false);}};
const importSelected=async()=>{if(!selected.length||!confirm(`¿Importar ${selected.length} mensajes?`))return;setBusy(true);try{const r=await authFetch(API+"/api/integrations/gmail/manual/import",{method:"POST",body:JSON.stringify({from,to,platform:platform==="all"?undefined:platform,messageIds:selected})}),d=await r.json();if(!r.ok)throw Error(d.error||"Error al importar");setMessage(`Importadas: ${d.imported}; duplicadas: ${d.duplicates}; revisión: ${d.review}`);setItems(v=>v.filter(x=>!selected.includes(x.messageId)));setSelected([]);await load();}catch(e){setMessage((e as Error).message);}finally{setBusy(false);}};
const updateReviewField=(id:number,key:string,value:any)=>setReviewItems(v=>v.map(item=>{if(item.id!==id)return item;const p=item.parsed_payload||{},next={...p,[key]:value};if(key==="childrenCount"||key==="babiesCount"){const adults=Math.max(1,Number(p.guestsCount??1)-Number(p.childrenCount??0)-Number(p.babiesCount??0));next.guestsCount=adults+Number(next.childrenCount??0)+Number(next.babiesCount??0);}return{...item,parsed_payload:next};}));
const reprocessReview=async(item:any)=>{const p=item.parsed_payload||{};setBusy(true);try{const r=await authFetch(API+"/api/integrations/gmail/review/"+item.id+"/reprocess",{method:"POST",body:JSON.stringify({externalReservationId:p.externalReservationId,guestName:p.guestName,checkIn:p.checkIn,checkOut:p.checkOut,guestPaidAmount:p.guestPaidAmount,guestsCount:p.guestsCount,childrenCount:p.childrenCount,babiesCount:p.babiesCount})}),d=await r.json();if(!r.ok)throw Error(d.error||"No se pudo procesar");setMessage("Reserva importada correctamente.");await load();}catch(e){setMessage((e as Error).message);}finally{setBusy(false);}};
const ignoreReview=async(id:number)=>{const r=await authFetch(API+"/api/integrations/gmail/review/"+id+"/ignore",{method:"POST"});if(r.ok)setReviewItems(v=>v.filter(x=>x.id!==id));};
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
                <div><Label>Niños</Label><Input type="number" min="0" step="1" value={p.childrenCount??0} onChange={e=>updateReviewField(item.id,"childrenCount",Math.max(0,Number(e.target.value)||0))}/></div>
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

    </CardContent></Card>;
}