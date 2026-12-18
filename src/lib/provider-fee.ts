export type ProviderFeeEstimate =
  | { status: "available"; amount: bigint }
  | { status: "incomplete" }
  | { status: "zero" }
  | { status: "unavailable" };

export function parseProviderFeeAmount(value: unknown): ProviderFeeEstimate {
  if (typeof value !== "string" || !/^(?:\d+|0x[0-9a-f]+)$/i.test(value))
    return { status: "incomplete" };
  const exactAmount = BigInt(value);
  return exactAmount === 0n
    ? { status: "zero" }
    : { status: "available", amount: exactAmount };
}

export function parseAxelarFeeEstimate(value: string): ProviderFeeEstimate {
  const response = value.trim();
  if (/^(?:\d+|0x[0-9a-f]+)$/i.test(response)) return parseProviderFeeAmount(response);
  if (response === "null") return { status: "incomplete" };
  try {
    const parsed: unknown = JSON.parse(response);
    if (
      parsed !== null &&
      typeof parsed === "object" &&
      Object.prototype.hasOwnProperty.call(parsed, "timestamp")
    )
      return { status: "unavailable" };
    if (typeof parsed === "number") return { status: "incomplete" };
    return parseProviderFeeAmount(parsed);
  } catch {
    return { status: "incomplete" };
  }
}
