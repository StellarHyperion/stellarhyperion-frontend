/**
 * Accept one decimal amount from the clipboard. Outer whitespace and trailing
 * line endings are harmless, but an embedded line break or a second value is
 * rejected instead of being concatenated into a different amount.
 */
export function normalizePastedAmount(raw: string): string | null {
  const value = raw.replace(/[\\t ]*[\\r\\n]+[\\t ]*$/g, "").trim();
  if (!/^\\d+(?:\\.\\d{1,7})?$/.test(value)) return null;
  return value;
}
