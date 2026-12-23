export interface RecipientFormatExample {
  readonly format: string;
  readonly example: string;
}

// One copy-safe example per supported destination address format. Every configured destination is
// an EVM testnet, so the only supported format is a nonzero 20-byte EVM address. The example uses
// lowercase hex so copying it never fails a mixed-case checksum.
export const RECIPIENT_FORMAT_EXAMPLES: readonly RecipientFormatExample[] = [
  { format: "EVM address", example: "0x1111111111111111111111111111111111111111" },
];

export function shouldShowRecipientExample(recipient: string, locked: boolean): boolean {
  return !locked && recipient.length === 0;
}
