import { describe, expect, it } from "vitest";
import {
  cartLineGroups,
  checkoutLabel,
  checkoutMode,
  createCart,
  createCheckout,
  createStoreClient,
  lineAmountOf,
  linesAddedSince,
  paysInParts,
  quoteTotalsNote,
  QUOTE_REQUEST_TERMS,
  QUOTED_TOTALS_NOTE,
  type QuoteLine,
  type QuoteView,
} from "@bookingbutler/store";
import { BASE, line, STORE, stubFetch } from "../helpers";

const contact = { name: "Sam", email: "sam@example.com" };
const waiting: QuoteLine = { amountCents: 0, quoteStatus: "pending" };
const paid: QuoteLine = {
  amountCents: 1500,
  paymentTiming: "full_at_checkout",
};

describe("linesAddedSince", () => {
  it("keeps the units added to a line that was sent, and new lines", () => {
    const sent = { lines: [line({ quantity: 1 })] };
    const now = {
      lines: [
        line({ quantity: 3 }),
        line({ listingId: "mug", priceId: "price-mug", name: "Mug" }),
      ],
    };
    expect(linesAddedSince(sent, now).map((l) => [l.name, l.quantity])).toEqual(
      [
        ["Banner", 2],
        ["Mug", 1],
      ]
    );
  });

  it("keeps an add-on only beside an item of its listing that is kept", () => {
    const tee = line({ listingId: "tee", priceId: "price-tee", name: "Tee" });
    const print = line({
      listingId: "tee",
      priceId: "price-print",
      name: "Print",
      kind: "addon",
    });
    expect(linesAddedSince({ lines: [tee] }, { lines: [tee, print] })).toEqual(
      []
    );
    expect(
      linesAddedSince({ lines: [] }, { lines: [tee, print] }).map((l) => l.name)
    ).toEqual(["Tee", "Print"]);
  });
});

describe("createCheckout", () => {
  function setup(checkout: () => Promise<{ status?: number; body?: unknown }>) {
    const stub = stubFetch({
      "POST /public/stores/{id}/carts": () => ({
        status: 201,
        body: { token: "cart-1", status: "open", lines: [] },
      }),
      "PUT /public/carts/{token}": () => ({
        body: { token: "cart-1", status: "open", lines: [] },
      }),
      "POST /public/stores/{id}/checkout": () => checkout(),
    });
    const client = createStoreClient({
      storeId: STORE,
      baseUrl: BASE,
      fetch: stub.fetch,
    });
    const cart = createCart({ storeId: STORE, client, storage: null });
    return { cart, client, calls: stub.calls };
  }

  it("a quote request keeps an identical unit added while it was out", async () => {
    let answer: (r: { status: number; body: unknown }) => void = () => {};
    const { cart, client } = setup(
      () => new Promise((resolve) => (answer = resolve))
    );
    cart.add(line({ quantity: 1 }));
    const pending = createCheckout({ client, cart }).submit(contact);
    // Wait until the checkout has been sent, then add the same item.
    await new Promise((r) => setTimeout(r, 50));
    cart.add(line({ quantity: 1 }));
    expect(cart.getSnapshot().lines[0]!.quantity).toBe(2);
    answer({ status: 202, body: { outcome: "quote_requested" } });
    await pending;
    expect(cart.getSnapshot().lines.map((l) => l.quantity)).toEqual([1]);
    expect(cart.token()).toBeUndefined();
  });

  it("CART_ORDERED forgets the cart and throws", async () => {
    const { cart, client } = setup(async () => ({
      status: 409,
      body: { error: "this cart was already ordered", code: "CART_ORDERED" },
    }));
    cart.add(line());
    await expect(
      createCheckout({ client, cart }).submit(contact)
    ).rejects.toThrow();
    expect(cart.getSnapshot().lines).toEqual([]);
  });

  it("without a stored cart, an unchanged cart gets the same order back", async () => {
    const stub = stubFetch({
      "POST /public/stores/{id}/checkout": () => ({
        status: 201,
        body: { token: "o1", checkoutUrl: "https://pay.test/o/o1" },
      }),
    });
    const client = createStoreClient({
      storeId: STORE,
      baseUrl: BASE,
      fetch: stub.fetch,
    });
    const cart = createCart({ storeId: STORE, storage: null });
    cart.add(line());
    const checkout = createCheckout({ client, cart });
    const first = await checkout.submit(contact);
    const again = await checkout.submit(contact);
    expect(again).toBe(first);
    expect(stub.calls.filter((c) => c.path.endsWith("/checkout"))).toHaveLength(
      1
    );
  });
});

describe("checkout mode and wording", () => {
  it("is read from the quote, never the cart", () => {
    expect(checkoutMode(undefined)).toBe("standard");
    expect(checkoutMode({ lines: [paid] })).toBe("standard");
    expect(checkoutMode({ quoteRequest: false, lines: [paid, waiting] })).toBe(
      "mixed"
    );
    expect(checkoutMode({ quoteRequest: true, lines: [waiting] })).toBe(
      "quoteRequest"
    );
    expect(checkoutLabel("mixed")).toBe("Continue to payment");
    expect(checkoutLabel("quoteRequest")).toBe("Request a quote");
  });

  it("says the rest waits only on a mixed order; a request says its terms", () => {
    expect(quoteTotalsNote({ quoteRequest: true, lines: [waiting] })).toBe(
      QUOTE_REQUEST_TERMS
    );
    expect(quoteTotalsNote({ lines: [paid, waiting] })).toBe(
      QUOTED_TOTALS_NOTE
    );
    expect(quoteTotalsNote({ lines: [paid] })).toBeUndefined();
  });

  it("splits due today from invoiced later on what is paid now only", () => {
    const later: QuoteLine = { ...waiting, paymentTiming: "invoice_later" };
    expect(paysInParts({ lines: [paid, later] })).toBe(false);
    expect(paysInParts({ quoteRequest: true, lines: [later] })).toBe(false);
    expect(
      paysInParts({ lines: [{ ...paid, paymentTiming: "invoice_later" }] })
    ).toBe(true);
  });

  it("an add-on in parts waits when any part does", () => {
    expect(lineAmountOf(paid, { parts: [paid, waiting] })).toEqual({
      kind: "pending",
    });
    expect(lineAmountOf(paid, { parts: [paid], cents: 3000 })).toEqual({
      kind: "priced",
      cents: 3000,
    });
    expect(lineAmountOf(undefined)).toEqual({ kind: "unavailable" });
  });
});

describe("cartLineGroups while the cart is priced again", () => {
  it("keeps each line where the last answer put it", () => {
    const lines = [
      line({ listingId: "mug", priceId: "price-mug" }),
      line({ listingId: "shirt", priceId: "price-shirt", quantity: 12 }),
    ];
    // The shirt's quantity changed: no current quote, no current lines.
    const view: Pick<
      QuoteView,
      "quote" | "answer" | "lines" | "parts" | "extraLines"
    > = {
      quote: undefined,
      answer: {
        key: "old",
        sent: [
          { listingId: "mug", priceId: "price-mug", quantity: 1 },
          { listingId: "shirt", priceId: "price-shirt", quantity: 10 },
        ],
        data: {
          quoteRequest: false,
          lines: [
            { ...paid, listingId: "mug", priceId: "price-mug" },
            { ...waiting, listingId: "shirt", priceId: "price-shirt" },
          ],
        },
      },
      lines: [undefined, undefined],
      parts: [[], []],
      extraLines: [],
    };
    expect(cartLineGroups(view, lines).map((g) => [g.kind, g.indexes])).toEqual(
      [
        ["payNow", [0]],
        ["waiting", [1]],
      ]
    );
  });
});
