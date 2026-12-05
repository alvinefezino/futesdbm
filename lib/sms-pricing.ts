export type SmsEncoding = "GSM-7" | "UCS-2";
export type SmsSegmentEstimate = {
  encoding: SmsEncoding;
  characters: number;
  segments: number;
};
export const SMARTSMS_MAX_CHARACTERS = 918;

export function withinSmartSmsLimit(text: string): boolean {
  return Array.from(text).length <= SMARTSMS_MAX_CHARACTERS;
}

const GSM_BASIC = "@£$¥èéùìòÇ\nØø\r ÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
const GSM_EXTENSIONS = "^{}\\[~]|€";

export function gsm7Length(text: string): number {
  let length = 0;
  for (const char of text) {
    if (GSM_BASIC.includes(char)) length++;
    else if (GSM_EXTENSIONS.includes(char)) length += 2;
    else return -1;
  }
  return length;
}

export function estimateSmsSegments(text: string): SmsSegmentEstimate {
  const characters = Array.from(text).length;
  const gsmLength = gsm7Length(text);
  if (gsmLength >= 0) {
    if (gsmLength <= 160) return { encoding: "GSM-7", characters: gsmLength, segments: 1 };
    return { encoding: "GSM-7", characters: gsmLength, segments: Math.ceil(gsmLength / 153) };
  }

  const bytes = Array.from(text).reduce((n, char) => n + (char.codePointAt(0)! > 0xffff ? 2 : 1), 0);
  if (bytes <= 70) return { encoding: "UCS-2", characters, segments: 1 };
  return { encoding: "UCS-2", characters, segments: Math.ceil(bytes / 67) };
}

export function estimateSmsCost(segmentCount: number, unitPrice: number): number {
  if (!Number.isFinite(unitPrice) || unitPrice < 0) return 0;
  return Math.round(segmentCount * unitPrice * 100) / 100;
}
