export type ProviderFeeEstimate =
  | { status: "available"; amount: bigint }
  | { status: "incomplete" }
  | { status: "zero" };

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
    return parseProviderFeeAmount(JSON.parse(response));
  } catch {
    return { status: "incomplete" };
  }
}
