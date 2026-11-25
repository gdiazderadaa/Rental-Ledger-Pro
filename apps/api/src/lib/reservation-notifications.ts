import { sendReservationPush } from "../routes/pushRoutes";
export type ReservationNotificationEvent = "new" | "modified" | "cancelled";
export async function enqueueReservationNotification(reservationId:number,eventType:ReservationNotificationEvent) {
  try { await sendReservationPush(reservationId,eventType); }
  catch(error) { console.error("[push] notification dispatch failed",error); }
}
