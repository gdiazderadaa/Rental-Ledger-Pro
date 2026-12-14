import { pool } from "@workspace/db";
import { sendNukiAccessCodeReminderPush } from "../routes/pushRoutes";

export async function runNukiAccessCodeReminders() {
  // Reservation dates are date-only. The app treats local midnight in Madrid
  // as the start of check-in day, so the reminder is due 24 hours beforehand.
  await pool.query(`
    INSERT INTO nuki_access_code_reminders(reservation_id,check_in_date)
    SELECT r.id,r.check_in::date
    FROM reservations r
    WHERE r.status='active'
      AND r.check_in::date > (now() AT TIME ZONE 'Europe/Madrid')::date
      AND ((r.check_in::date::timestamp AT TIME ZONE 'Europe/Madrid') - interval '24 hours') <= now()
    ON CONFLICT(reservation_id,check_in_date) DO NOTHING
  `);

  // A changed check-in date or cancellation invalidates any unsent reminder.
  await pool.query(`
    UPDATE nuki_access_code_reminders n
    SET status='cancelled',locked_at=NULL
    WHERE n.status IN ('pending','sending')
      AND NOT EXISTS (
        SELECT 1 FROM reservations r
        WHERE r.id=n.reservation_id AND r.status='active'
          AND r.check_in::date=n.check_in_date
      )
  `);

  // Recover work abandoned by a crashed serverless invocation.
  await pool.query(`
    UPDATE nuki_access_code_reminders
    SET status='pending',locked_at=NULL
    WHERE status='sending' AND locked_at < now() - interval '10 minutes'
  `);

  const activeDevices=await pool.query("SELECT count(*)::int AS count FROM push_notification_devices WHERE enabled=true");
  if(Number(activeDevices.rows[0]?.count||0)===0) {
    const pending=await pool.query("SELECT count(*)::int AS count FROM nuki_access_code_reminders WHERE status='pending'");
    return {sent:0,pending:Number(pending.rows[0]?.count||0)};
  }

  let sent=0;
  for(let i=0;i<50;i++) {
    const claimed=await pool.query(`
      UPDATE nuki_access_code_reminders
      SET status='sending',locked_at=now(),attempts=attempts+1
      WHERE id=(
        SELECT n.id FROM nuki_access_code_reminders n
        JOIN reservations r ON r.id=n.reservation_id
        WHERE n.status='pending' AND r.status='active'
          AND r.check_in::date=n.check_in_date
        ORDER BY n.check_in_date,n.id
        FOR UPDATE OF n SKIP LOCKED LIMIT 1
      )
      RETURNING id,reservation_id,check_in_date
    `);
    if(!claimed.rows[0]) break;
    const reminder=claimed.rows[0];
    try {
      const delivery=await sendNukiAccessCodeReminderPush(Number(reminder.reservation_id),String(reminder.check_in_date).slice(0,10));
      if(delivery.devices===0) {
        await pool.query("UPDATE nuki_access_code_reminders SET status='pending',locked_at=NULL WHERE id=$1",[reminder.id]);
        break;
      }
      if(delivery.failed>0) {
        await pool.query("UPDATE nuki_access_code_reminders SET status='pending',locked_at=NULL,last_error=$2 WHERE id=$1",[reminder.id,delivery.failed+" push delivery(ies) failed"]);
      } else {
        await pool.query("UPDATE nuki_access_code_reminders SET status='sent',sent_at=now(),locked_at=NULL,last_error=NULL WHERE id=$1",[reminder.id]);
        sent++;
      }
    } catch(error) {
      const message=error instanceof Error?error.message:String(error);
      await pool.query("UPDATE nuki_access_code_reminders SET status='pending',locked_at=NULL,last_error=$2 WHERE id=$1",[reminder.id,message]);
      console.error("[push] Nuki reminder failed",reminder.id,message);
    }
  }
  const pending=await pool.query("SELECT count(*)::int AS count FROM nuki_access_code_reminders WHERE status='pending'");
  return {sent,pending:Number(pending.rows[0]?.count||0)};
}
