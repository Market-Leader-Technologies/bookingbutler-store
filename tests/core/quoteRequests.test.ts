import { describe, expect, it } from "vitest";
import {
  createStoreClient,
  DECLINED_LINE_TEXT,
  hasQuotedLines,
  isDeclinedLine,
  isQuotedLine,
  isQuoteRequested,
  LINE_QUOTE_STATUSES,
  lineAmountText,
  type CheckoutRequest,
} from "@bookingbutler/store";
import { BASE, STORE, stubFetch } from "../helpers";

const body: CheckoutRequest = {
  name: "Sam",
  email: "sam@example.com",
  lines: [{ listingId: "listing-1", priceId: "price-1", quantity: 1 }],
};

describe("checkout: an order or a quote request", () => {
  it("a 201 is an order to pay", async () => {
    const { fetch } = stubFetch({
      "POST /public/stores/{id}/checkout": () => ({
        status: 201,
        body: { token: "tok", checkoutUrl: "https://pay.test/o/tok" },
      }),
    });
    const client = createStoreClient({ storeId: STORE, baseUrl: BASE, fetch });
    const result = await client.checkout(body);
    expect(isQuoteRequested(result)).toBe(false);
    if (!isQuoteRequested(result))
      expect(result.checkoutUrl).toBe("https://pay.test/o/tok");
  });

  it("a 202 is a quote request: no order, no checkoutUrl", async () => {
    const { fetch } = stubFetch({
      "POST /public/stores/{id}/checkout": () => ({
        status: 202,
        body: {
          outcome: "quote_requested",
          customerEmail: "sam@example.com",
          shopUrl: "https://shop.test/s",
        },
      }),
    });
    const client = createStoreClient({ storeId: STORE, baseUrl: BASE, fetch });
    const result = await client.checkout(body);
    expect(isQuoteRequested(result)).toBe(true);
    expect(result).toEqual({
      outcome: "quote_requested",
      customerEmail: "sam@example.com",
      shopUrl: "https://shop.test/s",
    });
  });

  it("a 202 without its outcome is still a quote request", async () => {
    const { fetch } = stubFetch({
      "POST /public/stores/{id}/checkout": () => ({
        status: 202,
        body: { customerEmail: "sam@example.com" },
      }),
    });
    const client = createStoreClient({ storeId: STORE, baseUrl: BASE, fetch });
    expect(isQuoteRequested(await client.checkout(body))).toBe(true);
  });

  it("isQuoteRequested reads the body's outcome, for a caller with its own fetch", () => {
    expect(isQuoteRequested({ outcome: "quote_requested" })).toBe(true);
    expect(isQuoteRequested({ token: "t" })).toBe(false);
    expect(isQuoteRequested(undefined)).toBe(false);
  });
});

describe("a declined order line", () => {
  const declined = { amountCents: 0, quoteStatus: "declined" as const };

  it("says Declined, never $0.00 and never quoted after review", () => {
    expect(LINE_QUOTE_STATUSES).toContain("declined");
    expect(isDeclinedLine(declined)).toBe(true);
    expect(isQuotedLine(declined)).toBe(false);
    expect(hasQuotedLines([declined])).toBe(false);
    expect(lineAmountText(declined, "USD")).toBe(DECLINED_LINE_TEXT);
    expect(
      lineAmountText({ amountCents: 2500, quoteStatus: "set" }, "USD")
    ).toBe("$25.00");
  });
});
