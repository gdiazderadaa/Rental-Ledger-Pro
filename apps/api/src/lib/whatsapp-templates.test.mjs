import test from "node:test";
import assert from "node:assert/strict";
import { buildReservationTemplate, getWhatsAppSenderConfig } from "./whatsapp-templates.js";

const reservation = {
  platform: "booking",
  check_in: "2026-12-05",
  check_out: "2026-12-10",
  guests_count: 3,
  guest_paid_amount: "450.00",
  gross_amount: "500.00",
};

test("new reservation maps the five approved template parameters in order", () => {
  assert.deepEqual(buildReservationTemplate("new", reservation), {
    name: "reserva_nueva",
    languageCode: "es_ES",
    parameters: ["Booking.com", "05/12/2026", "10/12/2026", "3", "450,00 EUR"],
  });
});

test("modified reservation uses its own template and the same five parameter contract", () => {
  const result = buildReservationTemplate("modified", { ...reservation, platform: "airbnb" });
  assert.equal(result.name, "reserva_modificada");
  assert.deepEqual(result.parameters, ["Airbnb", "05/12/2026", "10/12/2026", "3", "450,00 EUR"]);
});

test("cancellation uses the four placeholders in reserva_cancelada", () => {
  const result = buildReservationTemplate("cancelled", reservation);
  assert.equal(result.name, "reserva_cancelada");
  assert.deepEqual(result.parameters, ["Booking.com", "05/12/2026", "10/12/2026", "3"]);
});

test("test mode selects only Meta test credentials and never falls back to Business", () => {
  const config = getWhatsAppSenderConfig({
    META_WHATSAPP_MODE: "test",
    META_WHATSAPP_TEST_ACCESS_TOKEN: "test-token",
    META_WHATSAPP_TEST_PHONE_NUMBER_ID: "1364644363406446",
    META_WHATSAPP_ACCESS_TOKEN: "business-token",
    META_WHATSAPP_PHONE_NUMBER_ID: "business-phone-id",
    META_GRAPH_API_VERSION: "vXX.X",
  });
  assert.equal(config.mode, "test");
  assert.equal(config.token, "test-token");
  assert.equal(config.phoneNumberId, "1364644363406446");
});

test("test mode fails closed when test credentials are missing", () => {
  assert.throws(() => getWhatsAppSenderConfig({
    META_WHATSAPP_MODE: "test",
    META_WHATSAPP_ACCESS_TOKEN: "business-token",
    META_WHATSAPP_PHONE_NUMBER_ID: "business-phone-id",
    META_GRAPH_API_VERSION: "vXX.X",
  }), /Business credentials are never used as a fallback/);
});

test("unknown event types are rejected", () => {
  assert.throws(() => buildReservationTemplate("created", reservation), /Unsupported reservation notification event/);
});
