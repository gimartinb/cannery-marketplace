import { describe, expect, it } from "vitest";
import { DEFAULT_MARKETPLACE_SOCIALS, marketplaceSocialSchema, parseMarketplaceSocials } from "../shared/marketplaceSocial";

describe("marketplace social links", () => {
  it("turns handles into links and allows blanks", () => {
    expect(marketplaceSocialSchema.parse({ instagram: "@the_cannery", facebook: "", tiktok: "@cannery" })).toEqual({ instagram: "https://instagram.com/the_cannery", facebook: "", tiktok: "https://tiktok.com/@cannery" });
  });
  it("rejects a link to the wrong site", () => {
    expect(marketplaceSocialSchema.safeParse({ instagram: "https://evil.example/x", facebook: "", tiktok: "" }).success).toBe(false);
  });
  it("falls back to the defaults when nothing is saved", () => {
    expect(parseMarketplaceSocials("")).toEqual(DEFAULT_MARKETPLACE_SOCIALS);
    expect(parseMarketplaceSocials("not json")).toEqual(DEFAULT_MARKETPLACE_SOCIALS);
  });
});

import { giftCardUrlSchema, parseGiftAmounts } from "../shared/giftCards";
describe("gift cards", () => {
  it("reads the amounts list owners type", () => {
    expect(parseGiftAmounts("10, 15, 25, 50, 100")).toEqual([10, 15, 25, 50, 100]);
    expect(parseGiftAmounts("$10 $25 and 2,000")).toEqual([10, 25, 2000]);
    expect(parseGiftAmounts("10,15,25")).toEqual([10, 15, 25]);
    expect(parseGiftAmounts("")).toEqual([]);
  });
  it("accepts a blank or https online link only", () => {
    expect(giftCardUrlSchema.parse({ url: "" }).url).toBe("");
    expect(giftCardUrlSchema.safeParse({ url: "https://squareup.com/gift/ABC" }).success).toBe(true);
    expect(giftCardUrlSchema.safeParse({ url: "javascript:alert(1)" }).success).toBe(false);
  });
});
