import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authFetch } from "@/lib/auth-fetch";
import { CheckCircle2, AlertCircle, RefreshCw, Mail } from "lucide-react";

const API = ((import.meta.env as Record<string,string>).VITE_API_BASE_URL ?? "").replace(/\/$/,"");
type Status = { connected:boolean; mailbox?:string|null; lastSyncAt?:string|null; lastAttemptAt?:string|null; lastError?:string|null };
type Review = { id:number; platform:string|null; external_reservation_id:string|null; event_type:string|null; received_at:string; subject:string; sender:string; error:string|null; parsed_payload:any };
type HistoryItem = { id:number; platform:string|null; external_reservation_id:string|null; event_type:string|null; received_at:string; subject:string; sender:string; status:string; error:string|null };
type PreviewItem = { messageId:string; subject:string; receivedAt:string; platform:string; status:string; reason?:string|null };

function formatDate(value?:string|null) {
  if (!value) return "Nunca";
  return new Intl.DateTimeFormat("es-ES",{dateStyle:"medium",timeStyle:"short"}).format(new Date(value));
}
export function IntegrationSettings() {
  const [status,setStatus]=useState<Status>({connected:false});
  const [review,setReview]=useState<Review[]>([]);
  const [history,setHistory]=useState<HistoryItem[]>([]);
  const [tab,setTab]=useState<"resumen"|"pendientes"|"historial"|"configuracion">("resumen");
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [from,setFrom]=useState("2026-01-01");
  const [to,setTo]=useState(new Date().toISOString().slice(0,10));
  const [platform,setPlatform]=useState("all");
  const [preview,setPreview]=useState<PreviewItem[]>([]);
  const [selected,setSelected]=useState<string[]>([]);

  const load=useCallback(async()=>{
    const [s,r,h]=await Promise.all([
      authFetch(API+"/api/integrations/gmail/status"),
      authFetch(API+"/api/integrations/gmail/review"),
      authFetch(API+"/api/integrations/gmail/history"),
    ]);
    if(s.ok)setStatus(await s.json());
    if(r.ok)setReview(await r.json());
    if(h.ok)setHistory(await h.json());
  },[]);
  useEffect(()=>{load().catch(console.error);},[load]);

  const connect=async()=>{
    setBusy(true);setMessage("");
    try { const r=await authFetch(API+"/api/integrations/gmail/connect");const d=await r.json();if(!r.ok)throw Error(d.error||"No se pudo iniciar la conexión");window.location.href=d.url; }
    catch(e){setMessage((e as Error).message);setBusy(false);}
  };
  const sync=async()=>{
    setBusy(true);setMessage("");
    try {const r=await authFetch(API+"/api/integrations/gmail/sync",{method:"POST"});const d=await r.json();if(!r.ok)throw Error(d.error||"Error al sincronizar");setMessage(`Revisados: ${d.scanned}; importados/actualizados: ${d.imported}; pendientes: ${d.review}; duplicados: ${d.duplicates}.`);await load();}
    catch(e){setMessage((e as Error).message);await load();}
    finally{setBusy(false);}
  };
  const updateField=(id:number,key:string,value:any)=>setReview(items=>items.map(item=>item.id!==id?item:{...item,parsed_payload:{...(item.parsed_payload||{}),[key]:value}}));
  const updateGuestCount=(id:number,field:"adultsCount"|"childrenCount"|"babiesCount",rawValue:number)=>{
    setReview(items=>items.map(item=>{
      if(item.id!==id)return item;
      const p=item.parsed_payload||{};
      const children=Number(p.childrenCount??0);
      const babies=Number(p.babiesCount??0);
      const adults=Math.max(1,Number(p.guestsCount??1)-children-babies);
      const next=Math.max(field==="adultsCount"?1:0,Number(rawValue)||0);
      const nextAdults=field==="adultsCount"?next:adults;
      const nextChildren=field==="childrenCount"?next:children;
      const nextBabies=field==="babiesCount"?next:babies;
      return {...item,parsed_payload:{...p,guestsCount:nextAdults+nextChildren+nextBabies,childrenCount:nextChildren,babiesCount:nextBabies}};
    }));
  };
  const approve=async(item:Review)=>{
    setBusy(true);setMessage("");
    const p=item.parsed_payload||{};
    try{const r=await authFetch(API+`/api/integrations/gmail/review/${item.id}/reprocess`,{method:"POST",body:JSON.stringify({externalReservationId:p.externalReservationId,guestName:p.guestName,checkIn:p.checkIn,checkOut:p.checkOut,guestPaidAmount:p.guestPaidAmount,guestsCount:p.guestsCount,childrenCount:p.childrenCount,babiesCount:p.babiesCount})});const d=await r.json();if(!r.ok)throw Error(d.error||"No se pudo procesar");setMessage("Reserva guardada correctamente.");await load();}
    catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
  };
  const ignore=async(id:number)=>{const r=await authFetch(API+`/api/integrations/gmail/review/${id}/ignore`,{method:"POST"});if(r.ok)await load();};
  const analyse=async()=>{
    setBusy(true);setMessage("");setSelected([]);
    try{const r=await authFetch(API+"/api/integrations/gmail/manual/preview",{method:"POST",body:JSON.stringify({from,to,platform:platform==="all"?undefined:platform})});const d=await r.json();if(!r.ok)throw Error(d.error||"Error al analizar");setPreview(d.items||[]);setMessage(`Analizados: ${d.total}; nuevos: ${d.newCount}; duplicados: ${d.duplicates}; revisión: ${d.review}.`);await load();}
    catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
  };
  const importSelected=async()=>{
    if(!selected.length)return;
    setBusy(true);
    try{const r=await authFetch(API+"/api/integrations/gmail/manual/import",{method:"POST",body:JSON.stringify({from,to,platform:platform==="all"?undefined:platform,messageIds:selected})});const d=await r.json();if(!r.ok)throw Error(d.error||"Error al importar");setMessage(`Importadas/actualizadas: ${d.imported}; revisión: ${d.review}; duplicadas: ${d.duplicates}.`);setPreview([]);setSelected([]);await load();}
    catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
  };
  const tabs=[["resumen","Resumen"],["pendientes","Pendientes"],["historial","Historial"],["configuracion","Configuración"]] as const;

  return <div className="space-y-5">
    <Card>
      <CardHeader className="bg-muted/30 border-b pb-4"><CardTitle className="flex items-center gap-2 text-base"><Mail size={18}/> Gmail · Importación automática</CardTitle></CardHeader>
      <CardContent className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">{status.connected?<CheckCircle2 className="text-green-600"/>:<AlertCircle className="text-amber-600"/>}<div><p className="font-semibold">{status.connected?"Gmail conectado":"Gmail sin conectar"}</p><p className="text-sm text-muted-foreground">{status.mailbox||"Conecta la cuenta que recibe los correos de las plataformas"}</p></div></div>
          <div className="flex gap-2"><Button variant="outline" onClick={load} disabled={busy}>Actualizar</Button><Button onClick={status.connected?sync:connect} disabled={busy}>{busy?<RefreshCw className="mr-2 h-4 w-4 animate-spin"/>:status.connected?<RefreshCw className="mr-2 h-4 w-4"/>:<Mail className="mr-2 h-4 w-4"/>}{status.connected?"Sincronizar ahora":"Conectar Gmail"}</Button></div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Última sincronización correcta</p><p className="font-medium mt-1">{formatDate(status.lastSyncAt)}</p></div>
          <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Pendientes de revisión</p><p className="font-medium mt-1">{review.length}</p></div>
          <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Último intento</p><p className="font-medium mt-1">{formatDate(status.lastAttemptAt)}</p></div>
        </div>
        {status.lastError&&<p className="text-sm text-destructive">{status.lastError}</p>}
        {message&&<p className="rounded-md bg-muted p-3 text-sm">{message}</p>}
        <div className="flex flex-wrap gap-2 border-b pb-3">{tabs.map(([id,label])=><Button key={id} size="sm" variant={tab===id?"default":"outline"} onClick={()=>setTab(id)}>{label}{id==="pendientes"&&review.length>0?` (${review.length})`:""}</Button>)}</div>
        {tab==="resumen"&&<div className="space-y-2 text-sm"><p className="font-semibold">Cómo funciona</p><p>La aplicación consulta Gmail periódicamente desde el servidor. Las confirmaciones completas se importan automáticamente; los correos incompletos, solicitudes sin confirmar y cambios ambiguos aparecen en Pendientes.</p><p className="text-muted-foreground">El proceso periódico se ejecuta mediante un programador externo cada cinco minutos. La sincronización manual está disponible con el botón «Sincronizar ahora».</p></div>}
        {tab==="pendientes"&&<div className="space-y-4">{review.length===0?<p className="text-sm text-muted-foreground">No hay correos pendientes de revisión.</p>:review.map(item=>{const p=item.parsed_payload||{};const adultsCount=Math.max(1,Number(p.guestsCount??1)-Number(p.childrenCount??0)-Number(p.babiesCount??0));return <div key={item.id} className="rounded-lg border p-4 space-y-3"><div className="flex justify-between gap-3"><div className="min-w-0"><p className="font-semibold text-sm">{item.platform||"Correo"} · {item.event_type||"evento"}</p><p className="text-sm break-words">{item.subject}</p><p className="text-xs text-muted-foreground">{formatDate(item.received_at)} · {item.error||"Datos incompletos"}</p></div><Button size="sm" variant="outline" onClick={()=>ignore(item.id)}>Ignorar</Button></div>{item.event_type==="cancelled"?<Button disabled={busy} onClick={()=>approve(item)}>Confirmar cancelación</Button>:<div className="grid grid-cols-1 sm:grid-cols-2 gap-3"><div><Label>ID de reserva</Label><Input value={p.externalReservationId||""} onChange={e=>updateField(item.id,"externalReservationId",e.target.value)}/></div><div><Label>Huésped</Label><Input value={p.guestName||""} onChange={e=>updateField(item.id,"guestName",e.target.value)}/></div><div><Label>Entrada</Label><Input type="date" value={p.checkIn||""} onChange={e=>updateField(item.id,"checkIn",e.target.value)}/></div><div><Label>Salida</Label><Input type="date" value={p.checkOut||""} onChange={e=>updateField(item.id,"checkOut",e.target.value)}/></div><div><Label>Total pagado (€)</Label><Input type="number" min="0" step="0.01" value={p.guestPaidAmount??""} onChange={e=>updateField(item.id,"guestPaidAmount",e.target.value===""?"":Number(e.target.value))}/></div><div><Label>Adultos</Label><Input type="number" min="1" step="1" value={adultsCount} onChange={e=>updateGuestCount(item.id,"adultsCount",Number(e.target.value))}/></div><div><Label>Niños</Label><Input type="number" min="0" step="1" value={p.childrenCount??0} onChange={e=>updateGuestCount(item.id,"childrenCount",Number(e.target.value))}/></div><div><Label>Bebés</Label><Input type="number" min="0" step="1" value={p.babiesCount??0} onChange={e=>updateGuestCount(item.id,"babiesCount",Number(e.target.value))}/></div><Button className="sm:col-span-2" disabled={busy} onClick={()=>approve(item)}>Guardar y crear/actualizar reserva</Button></div>}</div>})}</div>}
        {tab==="historial"&&<div className="space-y-2">{history.length===0?<p className="text-sm text-muted-foreground">Todavía no hay actividad registrada.</p>:history.map(item=><div key={item.id} className="flex items-start justify-between gap-3 border-b last:border-0 py-2 text-sm"><div className="min-w-0"><p className="font-medium">{item.platform||"Correo"} · {item.event_type||"mensaje"} · <span className="capitalize">{item.status}</span></p><p className="truncate">{item.subject}</p><p className="text-xs text-muted-foreground">{formatDate(item.received_at)}{item.external_reservation_id?` · ${item.external_reservation_id}`:""}</p></div>{item.error&&<span className="text-xs text-destructive">{item.error}</span>}</div>)}</div>}
        {tab==="configuracion"&&<div className="space-y-4"><p className="text-sm text-muted-foreground">Conecta Gmail para permitir la lectura de mensajes de Airbnb, Booking.com y Vrbo.</p><Button onClick={connect} disabled={busy||status.connected}>{status.connected?"Cuenta conectada":"Conectar cuenta de Google"}</Button><div className="border-t pt-4 space-y-3"><p className="font-semibold text-sm">Importación histórica</p><p className="text-xs text-muted-foreground">Analiza un periodo anterior y selecciona qué correos importar. Los duplicados se detectan y no se vuelven a crear.</p><div className="grid grid-cols-1 sm:grid-cols-3 gap-3"><div><Label>Desde</Label><Input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></div><div><Label>Hasta</Label><Input type="date" value={to} onChange={e=>setTo(e.target.value)}/></div><div><Label>Plataforma</Label><select className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={platform} onChange={e=>setPlatform(e.target.value)}><option value="all">Todas</option><option value="airbnb">Airbnb</option><option value="booking">Booking.com</option><option value="vrbo">Vrbo</option></select></div></div><div className="flex flex-wrap gap-2"><Button variant="outline" disabled={!status.connected||busy} onClick={analyse}>Analizar correos</Button><Button disabled={!selected.length||busy} onClick={importSelected}>Importar seleccionadas ({selected.length})</Button></div>{preview.length>0&&<div className="max-h-80 overflow-auto rounded-md border p-3 space-y-2">{preview.map(item=><label key={item.messageId} className="flex gap-2 border-b last:border-0 pb-2 text-sm"><input type="checkbox" disabled={item.status==="duplicate"} checked={selected.includes(item.messageId)} onChange={e=>setSelected(v=>e.target.checked?[...v,item.messageId]:v.filter(x=>x!==item.messageId))}/><span><strong>{item.platform} · {item.status}</strong><br/>{item.subject}<br/><span className="text-xs text-muted-foreground">{item.reason||item.receivedAt}</span></span></label>)}</div>}</div></div>}
      </CardContent>
    </Card>
  </div>;
}
