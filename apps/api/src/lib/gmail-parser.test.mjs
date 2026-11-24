import test from "node:test";
import assert from "node:assert/strict";
import { parseGmailMessage } from "./gmail-parser.js";
function message({id,from,subject,date,body}) {
  return {id,internalDate:String(Date.parse(date)),payload:{headers:[{name:"From",value:from},{name:"Subject",value:subject},{name:"Date",value:new Date(date).toUTCString()}],mimeType:"text/plain",body:{data:Buffer.from(body).toString("base64url")}}};
}
const airbnb=message({id:"airbnb-1",from:"automated@airbnb.com",subject:"Reservation confirmed - Ana Bellido González arrives 20 Nov",date:"2026-11-18T18:07:30Z",body:"NEW BOOKING CONFIRMED! ANA ARRIVES 20 NOV.\nCheck-in Checkout\nFri 20 Nov Sun 22 Nov\n16:00 11:00\nGUESTS\n2 adults\nCONFIRMATION CODE\nHM9ECD4FKJ\nGUEST PAID\n€67.23 x 2 nights €134.46\nCleaning fee €35.00\nGuest service fee €0.00\nTOTAL (EUR) €169.46\nHOST PAYOUT\n2-night room fee €166.00\nYOU EARN €137.94"});
const bookingRequest=message({id:"booking-request",from:"noreply@booking.com",subject:"New booking request – accept or decline by 05:14 PM on 23 Nov 2026",date:"2026-11-22T16:15:05Z",body:"You have a new booking request\nYou have received a new booking request for your apartment from (2 adults, 2 children). If you accept this request, you could earn € 275.06 for hosting them.\nMessage from the guest\npara pasar unos días en familia\nRequest details\n2 nights\n2 adults , 2 children\nCheck-in\n6 December 2026\nCheck-out\n8 December 2026\nTotal price\n€ 275.06"});
const bookingConfirmation=message({id:"booking-confirmation",from:"noreply@booking.com",subject:"Booking.com - New booking! (5652481232, Sunday, 6 December 2026)",date:"2026-11-22T16:45:00Z",body:"Booking confirmation — 5652481232\nYou just received a new booking from a Booking.com guest.\nKind regards,\nThe Booking.com Team"});
const airbnbCancellation=message({id:"airbnb-cancelled",from:"automated@airbnb.com",subject:"Cancelled: Reservation HMJ4FRAEZR for 26 Nov – 3 Dec",date:"2026-11-17T01:52:27Z",body:"Unfortunately, your guest Steph had to cancel reservation HMJ4FRAEZR for 26 Nov – 3 Dec. Your calendar has been updated to show that these dates are now available."});
const bookingCancellation=message({id:"booking-cancelled",from:"noreply@booking.com",subject:"Booking.com - Cancelled booking! (5100899398, Sunday, 6 December 2026)",date:"2026-11-19T05:46:42Z",body:"Reservation number 5100899398 for Irene García Matesanz has been cancelled. We have processed this cancellation for you on Booking.com and will refund the guest according to agreement."});
const vrbo=message({id:"vrbo-1",from:"sender@messages.homeaway.com",subject:"Reserva inmediata de Amaia Del campo: 23 dic - 28 dic 2026 - Vrbo España #12250150",date:"2026-11-22T11:11:45Z",body:"Tu reserva está confirmada\nPropiedad:\n#12250150\nUnidad:\nunit_7294667\nNúmero de reserva:\nHA-L0F0WH\nFechas:\n23 dic - 28 dic 2026, 5 noches\nHuéspedes:\n3 adultos, 1 menor\nNombre del viajero:\nAmaia Del campo\nPago del viajero\n5 noches\n375,00 €\nOferta exclusiva para miembros\n-37,50 €\nTarifa de limpieza\n35,00 €\nImporte de la reserva\n372,50 €\nTasa de servicio del huésped*\n15,62 €\nTotal del pago del viajero\n388,12 €\nImporte total\nImporte de la reserva\n372,50 €\nDeducciones\nComisión estándar\n54,08 €\nPago estimado**\n318,42 €\nSolicitudes de pago\n1º Pago Pagado 385,81 €"});
test("Airbnb: both stay dates, guest name/count and guest-paid total, not host payout",()=>{
 const p=parseGmailMessage(airbnb); assert.equal(p.platform,"airbnb"); assert.equal(p.externalReservationId,"HM9ECD4FKJ"); assert.equal(p.guestName,"Ana Bellido González"); assert.equal(p.checkIn,"2026-11-20"); assert.equal(p.checkOut,"2026-11-22"); assert.equal(p.guestsCount,2); assert.equal(p.guestPaidAmount,169.46); assert.equal(p.status,"ready");
});
test("Booking request: dates, adults, children and total; pending and no invented name",()=>{
 const p=parseGmailMessage(bookingRequest); assert.equal(p.platform,"booking"); assert.equal(p.bookingRequest,true); assert.equal(p.guestName,null); assert.equal(p.checkIn,"2026-12-06"); assert.equal(p.checkOut,"2026-12-08"); assert.equal(p.guestsCount,4); assert.equal(p.childrenCount,2); assert.equal(p.babiesCount,0); assert.equal(p.guestPaidAmount,275.06); assert.equal(p.status,"review");
});
test("Booking confirmation: ID and subject arrival date only; no invented missing details",()=>{
 const p=parseGmailMessage(bookingConfirmation); assert.equal(p.platform,"booking"); assert.equal(p.externalReservationId,"5652481232"); assert.equal(p.guestName,null); assert.equal(p.checkIn,"2026-12-06"); assert.equal(p.checkOut,null); assert.equal(p.guestPaidAmount,null); assert.equal(p.status,"review");
});
test("Vrbo: Spanish date range, name/count and actual guest-paid total",()=>{
 const p=parseGmailMessage(vrbo); assert.equal(p.platform,"vrbo"); assert.equal(p.externalReservationId,"HA-L0F0WH"); assert.equal(p.guestName,"Amaia Del campo"); assert.equal(p.checkIn,"2026-12-23"); assert.equal(p.checkOut,"2026-12-28"); assert.equal(p.guestsCount,4); assert.equal(p.childrenCount,1); assert.equal(p.guestPaidAmount,388.12); assert.equal(p.status,"ready");
});
test("unrelated email is ignored",()=>{
 const p=parseGmailMessage(message({id:"other",from:"friend@example.com",subject:"Hello",date:"2026-11-22T12:00:00Z",body:"Hello there"})); assert.equal(p,null);
});

test("Airbnb cancellation: detect cancelled event and exact reservation ID",()=>{
 const p=parseGmailMessage(airbnbCancellation); assert.equal(p.platform,"airbnb"); assert.equal(p.eventType,"cancelled"); assert.equal(p.externalReservationId,"HMJ4FRAEZR"); assert.equal(p.status,"ready");
});
test("Vrbo cancellation: detect cancelled event and exact reservation ID",()=>{
 const p=parseGmailMessage(message({id:"vrbo-cancelled",from:"sender@messages.homeaway.com",subject:"Reserva cancelada: Amaia Del campo - Vrbo España",date:"2026-11-23T09:00:00Z",body:"La reserva HA-L0F0WH ha sido cancelada. Las fechas vuelven a estar disponibles."}));
 assert.equal(p.platform,"vrbo"); assert.equal(p.eventType,"cancelled"); assert.equal(p.externalReservationId,"HA-L0F0WH"); assert.equal(p.status,"ready");
});
test("Booking.com cancellation: detect cancelled event and exact reservation ID",()=>{
 const p=parseGmailMessage(bookingCancellation); assert.equal(p.platform,"booking"); assert.equal(p.eventType,"cancelled"); assert.equal(p.externalReservationId,"5100899398"); assert.equal(p.status,"ready");
});
