export type ProviderFeeEstimate =
  | { status: "available"; amount: bigint }
  | { status: "incomplete" }
  | { status: "zero" }
  | { status: "unavailable" };

export function parseProviderFeeAmount(value: unknown): ProviderFeeEstimate {
  const amount =
    typeof value === "string"
      ? value
      : typeof value === "number" && Number.isSafeInteger(value) && value >= 0
        ? String(value)
        : null;
  if (amount === null || !/^\d+$/.test(amount)) return { status: "incomplete" };
  const exactAmount = BigInt(amount);
  return exactAmount === 0n
    ? { status: "zero" }
    : { status: "available", amount: exactAmount };
}

export function parseAxelarFeeEstimate(value: string): ProviderFeeEstimate {
  const response = value.trim();
  if (/^\d+$/.test(response)) return parseProviderFeeAmount(response);
  if (response === "null") return { status: "incomplete" };
  try {
    const parsed: unknown = JSON.parse(response);
    if (
      parsed !== null &&
      typeof parsed === "object" &&
      Object.prototype.hasOwnProperty.call(parsed, "timestamp")
    )
      return { status: "unavailable" };
    return parseProviderFeeAmount(parsed);
  } catch {
    return { status: "incomplete" };
  }
}
