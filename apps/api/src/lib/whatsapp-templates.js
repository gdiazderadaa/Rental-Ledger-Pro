const TEMPLATE_NAMES = {
  new: "reserva_nueva",
  modified: "reserva_modificada",
  cancelled: "reserva_cancelada",
};

const PLATFORM_LABELS = {
  airbnb: "Airbnb",
  booking: "Booking.com",
  vrbo: "Vrbo",
};

function dateValue(value) {
  if (!value) return "No disponible";
  const raw = value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : raw;
}

function amountValue(value) {
  if (value === null || value === undefined || value === "") return "No disponible";
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "No disponible";
  return new Intl.NumberFormat("es-ES", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount) + " EUR";
}

export function buildReservationTemplate(eventType, reservation, languageCode = "es_ES") {
  const name = TEMPLATE_NAMES[eventType];
  if (!name) throw new Error(`Unsupported reservation notification event: ${eventType}`);

  const parameters = [
    PLATFORM_LABELS[String(reservation.platform || "").toLowerCase()] || String(reservation.platform || "No disponible"),
    dateValue(reservation.check_in),
    dateValue(reservation.check_out),
  ];

  if (eventType !== "cancelled") {
    parameters.push(String(reservation.guests_count ?? "No disponible"));
    parameters.push(amountValue(reservation.guest_paid_amount ?? reservation.gross_amount));
  } else {
    parameters.push(String(reservation.guests_count ?? "No disponible"));
  }

  return { name, languageCode, parameters };
}

export function getWhatsAppSenderConfig(env = process.env) {
  const mode = env.META_WHATSAPP_MODE === "test" ? "test" : "business";
  const isTest = mode === "test";
  const token = isTest ? env.META_WHATSAPP_TEST_ACCESS_TOKEN : env.META_WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = isTest ? env.META_WHATSAPP_TEST_PHONE_NUMBER_ID : env.META_WHATSAPP_PHONE_NUMBER_ID;
  const apiVersion = env.META_GRAPH_API_VERSION;
  if (!token || !phoneNumberId || !apiVersion) {
    throw new Error(isTest
      ? "Meta WhatsApp test mode requires META_WHATSAPP_TEST_ACCESS_TOKEN, META_WHATSAPP_TEST_PHONE_NUMBER_ID and META_GRAPH_API_VERSION. Business credentials are never used as a fallback."
      : "Meta WhatsApp Business mode requires META_WHATSAPP_ACCESS_TOKEN, META_WHATSAPP_PHONE_NUMBER_ID and META_GRAPH_API_VERSION.");
  }
  return {
    mode,
    token,
    phoneNumberId,
    apiVersion,
    languageCode: env.META_WHATSAPP_TEMPLATE_LANGUAGE || "es_ES",
  };
}
