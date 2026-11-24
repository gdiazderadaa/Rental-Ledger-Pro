const MONTHS = {jan:1,january:1,ene:1,enero:1,feb:2,february:2,febrero:2,mar:3,march:3,marzo:3,apr:4,april:4,abr:4,abril:4,may:5,mayo:5,jun:6,june:6,junio:6,jul:7,july:7,julio:7,aug:8,august:8,ago:8,agosto:8,sep:9,september:9,sept:9,septiembre:9,oct:10,october:10,octubre:10,nov:11,november:11,noviembre:11,dec:12,december:12,dic:12,diciembre:12};
const MONTH_NAMES = Object.keys(MONTHS).join("|");
function decodeBody(value) { return Buffer.from(value.replace(/-/g,"+").replace(/_/g,"/"),"base64").toString("utf8"); }
function collectBody(part) { if (!part) return ""; return (part.body?.data ? decodeBody(part.body.data) : "") + (part.parts || []).map(collectBody).join("\n"); }
function htmlText(value) {
  return value.replace(/<style[\s\S]*?<\/style>/gi," ").replace(/<script[\s\S]*?<\/script>/gi," ")
    .replace(/<\/(?:div|p|tr|td|table|li|h[1-6])\s*>/gi,"\n").replace(/<br\s*\/?>/gi,"\n")
    .replace(/<[^>]+>/g," ").replace(/&nbsp;|&#160;/gi," ").replace(/&amp;/gi,"&")
    .replace(/&lt;/gi,"<").replace(/&gt;/gi,">").replace(/&#39;|&apos;/gi,"'").replace(/&quot;/gi,'"')
    .replace(/\s+/g," ").trim();
}
function header(message,name) { return String(message.payload?.headers?.find(h=>h.name?.toLowerCase()===name.toLowerCase())?.value || ""); }
function parseMoney(value) {
  const normalized=value.trim().replace(/[^0-9,.-]/g,""); if(!normalized) return null;
  const comma=normalized.lastIndexOf(",")>normalized.lastIndexOf(".");
  const canonical=comma?normalized.replace(/\./g,"").replace(",","."):normalized.replace(/,(?=\d{3}(?:\D|$))/g,"");
  const amount=Number(canonical); return Number.isFinite(amount)?amount:null;
}
function parseDateToken(value) {
  const text=value.slice(0,180);
  let m=text.match(/\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if(m) return {day:+m[3],month:+m[2],year:+m[1]};
  m=text.match(/\b(\d{1,2})[/.](\d{1,2})[/.](20\d{2})\b/);
  if(m) return {day:+m[1],month:+m[2],year:+m[3]};
  const weekday="(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)[,\\s]+)?";
  m=new RegExp("\\b"+weekday+"(\\d{1,2})\\s+("+MONTH_NAMES+")(?:,?\\s+(20\\d{2}))?\\b","i").exec(text);
  if(m) return {day:+m[1],month:MONTHS[m[2].toLowerCase()],year:m[3]?+m[3]:null};
  m=new RegExp("\\b"+weekday+"("+MONTH_NAMES+")\\s+(\\d{1,2})(?:,?\\s+(20\\d{2}))?\\b","i").exec(text);
  if(m) return {day:+m[2],month:MONTHS[m[1].toLowerCase()],year:m[3]?+m[3]:null};
  return null;
}
function validDate(d,year) {
  if(!d) return null; const dt=new Date(Date.UTC(year,d.month-1,d.day));
  if(dt.getUTCFullYear()!==year||dt.getUTCMonth()!==d.month-1||dt.getUTCDate()!==d.day) return null;
  return year+"-"+String(d.month).padStart(2,"0")+"-"+String(d.day).padStart(2,"0");
}
function dateAfter(body,regex) { const m=regex.exec(body); return m?parseDateToken(body.slice(m.index+m[0].length,m.index+m[0].length+180)):null; }

export function parseGmailMessage(message) {
  const subject=header(message,"Subject"), sender=header(message,"From").toLowerCase(), receivedHeader=header(message,"Date");
  const body=htmlText(collectBody(message.payload)), full=subject+" "+body;
  let platform=null;
  if(/airbnb\./i.test(sender)||/airbnb/i.test(subject)) platform="airbnb";
  else if(/booking\.com/i.test(sender)||/booking\.com/i.test(subject)||/booking confirmation/i.test(body)) platform="booking";
  else if(/vrbo|homeaway/i.test(sender)||/vrbo|homeaway/i.test(subject)||/vrbo\.com/i.test(body)) platform="vrbo";
  if(!platform||/invoice|payment reminder|newsletter|offers|novedades/i.test(subject)) return null;
  const cancelled=/cancelled|canceled|cancellation|cancelación|reserva cancelada/i.test(subject+" "+body.slice(0,700));
  const modified=/reservation updated|booking modified|reservation changed|modificad[ao]|reserva modificada/i.test(subject);
  const bookingRequest=platform==="booking"&&/new booking request|booking request|accept or decline/i.test(subject+" "+body.slice(0,800));
  const confirmed=/reservation confirmed|new booking confirmed|new booking!|new reservation|booking confirmation|reservation confirmation|booking confirmed|reserva está confirmada|instant booking|booking accepted|booking is confirmed|reservation is confirmed|confirmed reservation|reserva inmediata/i.test(subject+" "+body.slice(0,600));
  if(!cancelled&&!modified&&!confirmed&&!bookingRequest) return null;
  const eventType=cancelled?"cancelled":modified?"modified":"new";
  const idMatch=full.match(/\bHA-[A-Z0-9]{5,}\b/i)||full.match(/\bHM[A-Z0-9]{8,}\b/)||
    full.match(/(?:reservation number|confirmation number|booking number|reservation ID|booking ID)\s*[:#—-]?\s*([A-Z0-9-]{6,})/i)||subject.match(/\((\d{8,12}),/);
  const externalReservationId=idMatch?(idMatch[1]||idMatch[0]):null;
  const airbnbName=platform==="airbnb"?subject.match(/reservation confirmed\s*[-–]\s*(.+?)\s+arrives\s+\d{1,2}\s+[A-Za-z]+/i):null;
  const vrboSubjectName=platform==="vrbo"?subject.match(/(?:instant booking|reserva inmediata)\s+(?:de\s+)?(.+?)\s*:/i):null;
  const vrboBodyName=platform==="vrbo"?body.match(/(?:traveller name|traveler name|nombre del viajero)\s*[:：|]?\s*(.+?)(?=\s+(?:tel[eé]fono|phone|email|correo|direcci[oó]n|property|reservation|n[uú]mero)\b|$)/i):null;
  const bookingName=platform==="booking"?body.match(/(?:guest(?:'s)?(?:\s+full)?\s+name|name\s+of\s+guest|booker(?:\s+name)?|lead guest|primary guest|main guest|customer name)\s*[:：|]\s*([\p{L}][\p{L}\p{M}'’.-]*(?:\s+[\p{L}][\p{L}\p{M}'’.-]*){0,5})(?=\s+(?:message|request|check[- ]?in|check[- ]?out|arrival|departure|number of guests|guests|adults?|children|rooms?|total|booking|reservation|phone|email|country|address|property)\b|[|;]|$)/iu):null;
  const nameMatch=airbnbName||vrboSubjectName||vrboBodyName||bookingName;
  const guestName=nameMatch?nameMatch[1].trim().replace(/\s+/g," "):null;
  const internalTimestamp=Number(message.internalDate), headerTimestamp=Date.parse(receivedHeader);
  const received=new Date(Number.isFinite(internalTimestamp)&&internalTimestamp>0?internalTimestamp:Number.isFinite(headerTimestamp)?headerTimestamp:Date.now());
  const receivedYear=received.getUTCFullYear();
  let inDate=null,outDate=null;
  if(platform==="airbnb") {
    const pair=body.match(/check[- ]?in\s+checkout\s+(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)?\s*(\d{1,2}\s+[A-Za-z]+)\s+(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)?\s*(\d{1,2}\s+[A-Za-z]+)/i);
    if(pair){inDate=parseDateToken(pair[1]);outDate=parseDateToken(pair[2]);}
  }
  if(platform==="vrbo") {
    const range=body.match(/\bfechas\s*:\s*(\d{1,2}\s+[\p{L}]+)\s*[-–]\s*(\d{1,2}\s+[\p{L}]+\s+20\d{2})/iu);
    if(range){inDate=parseDateToken(range[1]);outDate=parseDateToken(range[2]);}
  }
  if(!inDate) inDate=dateAfter(body,/\b(?:check[\s-]?in|arrival(?:\s+date)?)\b\s*(?:date)?\s*[:：-]?/i)
    ||(platform==="airbnb"?parseDateToken(subject.match(/\barrives?\s+(.+)$/i)?.[1]||""):null)
    ||(platform==="booking"&&!bookingRequest?parseDateToken(subject):null);
  if(!outDate) outDate=dateAfter(body,/\b(?:check[\s-]?out|departure(?:\s+date)?)\b\s*(?:date)?\s*[:：-]?/i);
  let inYear=inDate?.year??receivedYear;
  if(inDate&&!inDate.year&&Date.UTC(inYear,inDate.month-1,inDate.day)<Date.UTC(receivedYear,received.getUTCMonth(),received.getUTCDate())-45*86400000) inYear++;
  let outYear=outDate?.year??inYear;
  if(outDate&&!outDate.year&&inDate&&Date.UTC(outYear,outDate.month-1,outDate.day)<Date.UTC(inYear,inDate.month-1,inDate.day)) outYear++;
  if(inDate&&outDate?.year&&!inDate.year&&inDate.month>outDate.month) inYear=outDate.year-1;
  const checkIn=validDate(inDate,inYear), checkOut=validDate(outDate,outYear);
  let paidMatch=null;
  if(platform==="airbnb") {
    const section=body.match(/guest paid([\s\S]*?)(?:host payout|payout summary|you earn|$)/i)?.[1]||"";
    paidMatch=section.match(/\btotal(?:\s*\(\s*EUR\s*\))?\s*(?:€|EUR)?\s*([0-9][0-9.,]*)/i);
  } else if(platform==="booking") {
    paidMatch=body.match(/\btotal price\s*[:：]?\s*(?:EUR\s*)?€?\s*([0-9][0-9.,]*)/i);
  } else {
    const section=body.match(/total del pago del viajero([\s\S]*?)(?:importe total|solicitudes de pago|política de cancelación|$)/i)?.[1]||"";
    paidMatch=section.match(/(?:€|EUR\s*)\s*([0-9][0-9.,]*)/i)||section.match(/([0-9][0-9.,]*)\s*€/i);
  }
  const guestPaidAmount=paidMatch?parseMoney(paidMatch[1]):null;
  const adult=body.match(/(\d{1,2})\s*(?:adultos?|adults?)\b/i), child=body.match(/(\d{1,2})\s*(?:menor(?:es)?|niños?|children?|kids?)\b/i), baby=body.match(/(\d{1,2})\s*(?:beb[eé]s?|infants?)\b/i);
  const guestTotal=body.match(/(?:Guests|Guest count|Number of guests|huéspedes|n[uú]mero de viajeros)\s*[:：]?\s*(\d{1,2})/i);
  const childrenCount=child?+child[1]:0, babiesCount=baby?+baby[1]:0;
  const guestsCount=adult?+adult[1]+childrenCount+babiesCount:guestTotal?+guestTotal[1]:Math.max(1,childrenCount+babiesCount);
  const propertyId=full.match(/property\s*ID\s*[:#]?\s*([A-Z0-9_-]+)/i)?.[1]||null;
  const unitId=full.match(/unit\s*(?:ID)?\s*[:#]?\s*([A-Z0-9_-]+)/i)?.[1]||null;
  const complete=Boolean(externalReservationId)&&(cancelled||Boolean(guestName&&checkIn&&checkOut&&guestPaidAmount!==null));
  const reason=bookingRequest?"Solicitud pendiente de aceptación; no se importa como reserva.":complete?null:"Faltan datos verificables de la reserva; completa los campos antes de importarla.";
  return {messageId:message.id,subject,sender,receivedAt:new Date(Number(message.internalDate||Date.now())).toISOString(),platform,eventType,externalReservationId,guestName,checkIn,checkOut,guestPaidAmount,guestsCount,childrenCount,babiesCount,bookingRequest,propertyId,unitId,status:bookingRequest?"review":complete?"ready":"review",reason};
}
