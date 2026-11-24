import { pool } from "@workspace/db";
import { buildReservationTemplate } from "./whatsapp-templates.js";

export type ReservationNotificationEvent = "new" | "modified" | "cancelled";

export async function enqueueReservationNotification(reservationId: number, eventType: ReservationNotificationEvent) {
  const result = await pool.query("SELECT * FROM reservations WHERE id=$1", [reservationId]);
  const reservation = result.rows[0];
  if (!reservation) return;
  const recipients = await pool.query("SELECT * FROM whatsapp_notification_recipients WHERE enabled=true AND consent_confirmed=true");
  const version = String(reservation.last_synced_at || reservation.created_at || new Date().toISOString());
  const template = buildReservationTemplate(eventType, reservation);
  for (const recipient of recipients.rows) {
    if (!recipient[`notify_${eventType}`] || !recipient.platforms?.includes(reservation.platform)) continue;
    await pool.query(
      "INSERT INTO whatsapp_notification_outbox(recipient_id,reservation_id,event_type,event_version,template_name,template_parameters) VALUES($1,$2,$3,$4,$5,$6::jsonb) ON CONFLICT DO NOTHING",
      [recipient.id, reservationId, eventType, version, template.name, JSON.stringify(template.parameters)],
    );
  }
}
