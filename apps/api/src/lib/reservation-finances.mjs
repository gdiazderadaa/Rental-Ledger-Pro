function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Calculates the amount received after platform deductions.
 * Vrbo's guest service fee is deducted from the guest payment before
 * calculating commission; Vrbo commission VAT is truncated to cents,
 * matching the reservation form's accounting calculation.
 */
export function calculateReceivedAmountFromConfig(
  platform,
  guestPaidAmount,
  config,
  guestServiceFee = 0,
) {
  if (platform === "own") return 0;
  if (platform === "private") return guestPaidAmount;

  const serviceFee = platform === "vrbo"
    ? Math.max(0, Number(guestServiceFee) || 0)
    : 0;
  const commissionBase = Math.max(0, guestPaidAmount - serviceFee);
  const commission = commissionBase * Number(config.commissionPercentage || 0) / 100;
  const paymentFee = commissionBase * Number(config.paymentFeePercentage || 0) / 100;
  const rawCommissionVat = (commission + paymentFee) * Number(config.commissionVatPercentage || 0) / 100;
  const commissionVat = platform === "vrbo"
    ? Math.floor(rawCommissionVat * 100 + 1e-8) / 100
    : roundMoney(rawCommissionVat);

  const deductions = roundMoney(commission)
    + roundMoney(paymentFee)
    + roundMoney(commissionVat);
  return roundMoney(guestPaidAmount - serviceFee - deductions);
}
