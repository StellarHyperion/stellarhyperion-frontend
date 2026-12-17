import { parseUnits } from "@hyperion/protocol";
import { formatMessage, type TranslationCatalog } from "./messages";

export type AmountValidation =
  { valid: true; units: bigint; normalized: string } | { valid: false; message: string };

// Unicode decimal digits occur in contiguous ten-code-point runs.
const decimalDigitStarts = [
  0x0030, 0x0660, 0x06f0, 0x07c0, 0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6, 0x0c66, 0x0ce6,
  0x0d66, 0x0de6, 0x0e50, 0x0ed0, 0x0f20, 0x1040, 0x1090, 0x17e0, 0x1810, 0x1946, 0x19d0, 0x1a80,
  0x1a90, 0x1b50, 0x1bb0, 0x1c40, 0x1c50, 0xa620, 0xa8d0, 0xa900, 0xa9d0, 0xa9f0, 0xaa50, 0xabf0,
  0xff10, 0x104a0, 0x10d30, 0x11066, 0x110f0, 0x11136, 0x111d0, 0x112f0, 0x11450, 0x114d0, 0x11650,
  0x116c0, 0x11730, 0x118e0, 0x11950, 0x11c50, 0x11d50, 0x11da0, 0x11f50, 0x16a60, 0x16ac0, 0x16b50,
  0x1d7ce, 0x1d7d8, 0x1d7e2, 0x1d7ec, 0x1d7f6, 0x1e140, 0x1e2f0, 0x1e4f0, 0x1e5f1, 0x1e950,
];

function normalizeAmount(raw: string): string {
  let normalized = "";
  let hasDecimalSeparator = false;
  for (const character of raw.trim()) {
    if (character === "," && !hasDecimalSeparator) {
      normalized += ".";
      hasDecimalSeparator = true;
      continue;
    }
    if (character === ".") hasDecimalSeparator = true;
    const codePoint = character.codePointAt(0);
    if (codePoint === undefined) {
      normalized += character;
      continue;
    }
    const digitStart = decimalDigitStarts.find(
      (start) => codePoint >= start && codePoint <= start + 9,
    );
    normalized += digitStart === undefined ? character : String(codePoint - digitStart);
  }
  return normalized;
}

/** Validate without changing the user's text, so precision errors remain explainable. */
export function validateAmount(raw: string, translations?: TranslationCatalog): AmountValidation {
  const value = normalizeAmount(raw);
  if (!value) return { valid: false, message: formatMessage(translations, "amountPrompt") };
  if (!/^\d+(?:\.\d{1,7})?$/.test(value)) {
    return { valid: false, message: formatMessage(translations, "amountPrecision") };
  }
  try {
    const units = parseUnits(value, 7);
    if (units <= 0n)
      return { valid: false, message: formatMessage(translations, "amountPositive") };
    if (units > (1n << 63n) - 1n)
      return { valid: false, message: formatMessage(translations, "amountLimit") };
    return { valid: true, units, normalized: value };
  } catch {
    return { valid: false, message: formatMessage(translations, "amountInvalid") };
  }
}
