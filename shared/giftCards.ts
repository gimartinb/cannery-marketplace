import { z } from "zod";

// Gift cards are sold in store. When the owners start selling them online (for example
// through Square), they paste that page's link in Edit pages, Gift cards, and the site
// shows a "Buy online" button. Blank means in store only.
export const giftCardUrlSchema = z.object({
  url: z.string().trim().max(500).refine((value) => !value || /^https:\/\/[^\s]+$/i.test(value), "Paste the full https:// link to the online gift card page, or leave it blank.").default(""),
});

/** "10, 15, $25, 2,000" -> [10, 15, 25, 2000]; anything that is not a positive amount is skipped. */
export function parseGiftAmounts(text: string): number[] {
  // "2,000" is one amount; "10,15" (no space) is two.
  const found = text.match(/\d{1,3}(?:,\d{3})+(?!\d)|\d+(?:\.\d+)?/g) ?? [];
  return found.map((part) => Number(part.replace(/,/g, ""))).filter((value) => Number.isFinite(value) && value > 0).slice(0, 10);
}
