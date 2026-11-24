export type ReservationNotificationEvent = "new" | "modified" | "cancelled";
export interface ReservationTemplate {
  name: string;
  languageCode: string;
  parameters: string[];
}
export function buildReservationTemplate(
  eventType: ReservationNotificationEvent,
  reservation: Record<string, unknown>,
  languageCode?: string,
): ReservationTemplate;
export interface WhatsAppSenderConfig {
  mode: "test" | "business";
  token: string;
  phoneNumberId: string;
  apiVersion: string;
  languageCode: string;
}
export function getWhatsAppSenderConfig(env?: Record<string, string | undefined>): WhatsAppSenderConfig;
