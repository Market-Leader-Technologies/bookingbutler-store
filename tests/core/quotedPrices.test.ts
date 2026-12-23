import { describe, expect, it } from "vitest";
import {
  addonLine,
  addonTermsText,
  hasQuotedLines,
  isQuotedLine,
  lineAmountText,
  lineFromListing,
  priceText,
  QUOTED_PRICE_TEXT,
  sanitizeCart,
  type Listing,
  type QuoteLine,
} from "@bookingbutler/store";
import { line } from "../helpers";

/** A shirt paid at checkout, with a print the shop quotes after seeing the art. */
const shirt: Listing = {
  id: "shirt",
  name: "Shirt",
  currency: "USD",
  options: [
    {
      id: "opt",
      prices: [{ id: "price-shirt", unitAmountCents: 1200, currency: "USD" }],
    },
  ],
  addons: [
    {
      productId: "custom-print",
      name: "Custom print",
      paymentTiming: "invoice_later",
      prices: [
        {
          id: "price-print",
          kind: "addon",
          quoted: true,
          unitAmountCents: 0,
          currency: "USD",
        },
      ],
    },
  ],
};

describe("quoted after review", () => {
  it("never shows a quoted price as $0.00", () => {
    expect(priceText({ quoted: true, unitAmountCents: 0 })).toBe(
      QUOTED_PRICE_TEXT
    );
    expect(priceText({ unitAmountCents: 0, currency: "USD" })).toBe("$0.00");
  });

  it("tells a pending line from a priced one", () => {
    expect(isQuotedLine({ quoteStatus: "pending", amountCents: 0 })).toBe(true);
    expect(isQuotedLine({ quoteStatus: "set", amountCents: 4500 })).toBe(false);
    const free: QuoteLine = { amountCents: 0 };
    expect(isQuotedLine(free)).toBe(false);
    expect(isQuotedLine(undefined)).toBe(false);
    expect(hasQuotedLines([{}, { quoteStatus: "pending" }])).toBe(true);
    expect(hasQuotedLines([{ quoteStatus: "set" }])).toBe(false);
  });

  it("says a pending line's amount in words, and a set one's in money", () => {
    expect(lineAmountText({ quoteStatus: "pending", amountCents: 0 })).toBe(
      "Quoted after review"
    );
    expect(
      lineAmountText({ quoteStatus: "set", amountCents: 4500 }, "USD")
    ).toBe("$45.00");
  });

  it("says when an add-on is paid apart from its item", () => {
    expect(addonTermsText({ paymentTiming: "invoice_later" })).toBe(
      "Invoiced when ready: nothing to pay today"
    );
    expect(addonTermsText({ paymentTiming: "full_at_checkout" })).toBe(
      "Paid in full today"
    );
    expect(
      addonTermsText(
        {
          paymentTiming: "deposit_at_checkout",
          deposit: { kind: "amount", amountCents: 500 },
        },
        "USD"
      )
    ).toBe("Pay a $5.00 deposit per item today, the rest invoiced later");
    expect(addonTermsText({})).toBeUndefined();
  });

  it("marks cart lines at a quoted price, with the add-on's own terms", () => {
    const item = lineFromListing({
      listing: shirt,
      option: shirt.options![0]!,
      price: shirt.options![0]!.prices![0]!,
    })!;
    expect(item.quoted).toBeUndefined();
    const print = addonLine({ listing: shirt, addon: shirt.addons![0]! })!;
    expect(print).toMatchObject({
      kind: "addon",
      quoted: true,
      paymentTiming: "invoice_later",
    });
  });

  it("keeps `quoted` through storage, and only as true", () => {
    const kept = sanitizeCart({ lines: [line({ quoted: true })] });
    expect(kept.lines[0]!.quoted).toBe(true);
    const odd = sanitizeCart({
      lines: [{ ...line(), quoted: "yes" }],
    });
    expect(odd.lines[0]!.quoted).toBeUndefined();
  });
});
