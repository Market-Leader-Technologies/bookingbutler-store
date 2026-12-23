import { describe, expect, it } from "vitest";
import {
  holdsLines,
  lineAmountText,
  payNowLines,
  QUOTED_PRICE_TEXT,
  cartLineGroups,
  waitingLines,
  type LineQuoteStatus,
} from "@bookingbutler/store";

const mug: { amountCents: number; quoteStatus?: LineQuoteStatus } = {
  amountCents: 1500,
};
const shirt = {
  amountCents: 0,
  quoteStatus: "pending" as const,
  listedAmountCents: 12000,
};
const print = { amountCents: 0, quoteStatus: "pending" as const };
const priced = { amountCents: 900, quoteStatus: "set" as const };

describe("a cart that is paid now with some lines waiting", () => {
  it("splits its lines: paid now, and waiting for a quote", () => {
    const lines = [mug, shirt, print, priced];
    expect(payNowLines(lines)).toEqual([mug]);
    expect(waitingLines(lines)).toEqual([shirt, print]);
  });

  it("holds lines only when it is ordered, never on a quote request", () => {
    expect(holdsLines({ quoteRequest: false, lines: [mug, shirt] })).toBe(true);
    expect(holdsLines({ quoteRequest: true, lines: [shirt, print] })).toBe(
      false
    );
    expect(holdsLines({ lines: [mug] })).toBe(false);
    expect(holdsLines(undefined)).toBe(false);
  });

  it("groups the cart's lines by index, an add-on waiting when any part does", () => {
    const view = {
      quote: { quoteRequest: false, lines: [mug, shirt] },
      answer: null,
      lines: [mug, shirt, undefined, mug],
      parts: [[], [], [], [mug, print]],
      extraLines: [],
    };
    const ids = [
      { listingId: "mug", priceId: "m" },
      { listingId: "shirt", priceId: "s" },
      { listingId: "mug", priceId: "m2" },
      { listingId: "shirt", priceId: "p" },
    ];
    expect(
      cartLineGroups(view as never, ids).map((g) => [g.kind, g.indexes])
    ).toEqual([
      ["payNow", [0, 2]],
      ["waiting", [1, 3]],
    ]);
  });

  it("says a waiting line's catalog price, else quoted after review", () => {
    expect(lineAmountText(shirt, "USD")).toBe(
      "$120.00, once the quote is accepted"
    );
    expect(lineAmountText(print, "USD")).toBe(QUOTED_PRICE_TEXT);
    expect(lineAmountText(mug, "USD")).toBe("$15.00");
  });
});
