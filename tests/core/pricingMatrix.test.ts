import { describe, expect, it } from "vitest";
import {
  addonLine,
  applyCartAction,
  cartItemCount,
  checkoutLines,
  checkoutRequest,
  classifyError,
  EMPTY_CART,
  lineFromListing,
  missingRequiredAddons,
  priceText,
  rateHasAmounts,
  sanitizeCart,
  StoreApiError,
  type Cart,
  type Listing,
  type Price,
} from "@bookingbutler/store";
import { line } from "../helpers";

const print = {
  productId: "print",
  name: "Front print",
  required: true,
  prices: [
    {
      id: "price-print",
      kind: "addon",
      currency: "USD",
      unitAmountCents: 0,
      fromCents: 150,
      ask: ["Ink colours"],
      rate: {
        basis: "quantity",
        tiers: [{ start: 1 }],
        columns: {
          axes: [{ name: "Ink colours" }],
          values: [{ at: ["1"] }, { at: ["2"], setups: 2 }],
        },
      },
    },
  ],
} satisfies NonNullable<Listing["addons"]>[number];

const tee: Listing = {
  id: "tee",
  name: "Tee",
  currency: "USD",
  optionNames: ["Size"],
  options: [
    {
      id: "opt-s",
      options: { Size: "S" },
      prices: [
        {
          id: "price-tee",
          currency: "USD",
          unitAmountCents: 0,
          fromCents: 940,
          rate: {
            basis: "quantity",
            tierBy: "quantity",
            minQuantity: 12,
            setupCents: 2500,
            tiers: [{ start: 1 }, { start: 24 }],
          },
        },
      ],
    },
  ],
  addons: [print],
};

const add = (cart: Cart, l: ReturnType<typeof line>) =>
  applyCartAction(cart, { type: "add", line: l }).cart;

describe("prices from a matrix", () => {
  it("says 'from' for a price whose unit amount is 0, and never '$0.00'", () => {
    const p = tee.options![0]!.prices![0]! as Price;
    expect(rateHasAmounts(p.rate)).toBe(false);
    expect(priceText(p)).toBe("from $9.40");
    expect(priceText({ ...p, fromCents: undefined })).toBe("Price on quote");
    // As the API sends a markup rate: its tiers say 0, which is no amount.
    const markup = {
      ...p,
      rate: {
        ...p.rate!,
        cell: "markup" as const,
        tiers: [
          { start: 0, unitAmountCents: 0, markupBps: 4000 },
          { start: 25, unitAmountCents: 0, markupBps: 3500 },
        ],
      },
    };
    expect(rateHasAmounts(markup.rate)).toBe(false);
    expect(priceText(markup)).toBe("from $9.40");
    expect(
      priceText({ ...markup, rate: { ...markup.rate, cell: "margin" } })
    ).toBe("from $9.40");
    // A rate with amounts still draws as before.
    expect(
      priceText({
        currency: "USD",
        unitAmountCents: 1200,
        rate: {
          basis: "quantity",
          tiers: [
            { start: 1, unitAmountCents: 1200 },
            { start: 10, unitAmountCents: 1000 },
          ],
        },
      })
    ).toBe("from $12.00 each");
  });
});

describe("add-ons", () => {
  const item = lineFromListing({
    listing: tee,
    option: tee.options![0]!,
    price: tee.options![0]!.prices![0]!,
    quantity: 6,
  })!;
  const ink = (n: string) =>
    addonLine({
      listing: tee,
      addon: print,
      rateChoices: { "Ink colours": n },
    })!;

  it("is a line of its own, sent with quantity 1 and its choices", () => {
    expect(ink("2")).toMatchObject({
      listingId: "tee",
      priceId: "price-print",
      kind: "addon",
      rateChoices: { "Ink colours": "2" },
      required: true,
      ask: ["Ink colours"],
    });
    expect(addonLine({ listing: tee, addon: print })).toBeUndefined();
    const cart = applyCartAction(EMPTY_CART, {
      type: "addMany",
      lines: [item, { ...ink("2"), quantity: 40 }],
    }).cart;
    expect(checkoutLines(cart)).toEqual([
      { listingId: "tee", priceId: "price-tee", quantity: 6 },
      {
        listingId: "tee",
        priceId: "price-print",
        quantity: 1,
        rateChoices: { "Ink colours": "2" },
      },
    ]);
    expect(cartItemCount(cart)).toBe(6);
  });

  it("tells two choices apart, and adds the same one once", () => {
    let cart = add(EMPTY_CART, item);
    cart = add(cart, ink("1"));
    cart = add(cart, ink("2"));
    cart = add(cart, ink("2"));
    expect(cart.lines).toHaveLength(3);
    expect(cart.lines[2]!.quantity).toBe(1);
  });

  it("has no quantity of its own", () => {
    const cart = add(add(EMPTY_CART, item), ink("1"));
    expect(
      applyCartAction(cart, { type: "setQuantity", index: 1, quantity: 5 }).cart
    ).toBe(cart);
  });

  it("goes when its listing's last item goes", () => {
    let cart = add(EMPTY_CART, item);
    cart = add(cart, { ...item, answers: { name: "B" } });
    cart = add(cart, ink("1"));
    cart = add(cart, line());
    cart = applyCartAction(cart, { type: "remove", index: 0 }).cart;
    expect(cart.lines.map((l) => l.priceId)).toEqual([
      "price-tee",
      "price-print",
      "price-1",
    ]);
    cart = applyCartAction(cart, { type: "remove", index: 0 }).cart;
    expect(cart.lines.map((l) => l.priceId)).toEqual(["price-1"]);
  });

  it("is dropped from a stored cart without its listing's items", () => {
    expect(sanitizeCart({ lines: [ink("1"), line()] }).lines).toHaveLength(1);
  });

  it("finds the required add-ons a cart is missing", () => {
    const cart = add(EMPTY_CART, item);
    expect(missingRequiredAddons(cart.lines, [tee])).toEqual({
      lines: [
        expect.objectContaining({
          priceId: "price-print",
          rateChoices: { "Ink colours": "1" },
        }),
      ],
      toChoose: [],
    });
    expect(missingRequiredAddons(add(cart, ink("2")).lines, [tee])).toEqual({
      lines: [],
      toChoose: [],
    });
  });
});

describe("checkout with a stored cart", () => {
  it("adds cartToken beside the lines", () => {
    const cart = add(EMPTY_CART, line());
    const body = checkoutRequest(
      cart,
      { name: "A", email: "a@b.co" },
      undefined,
      { cartToken: "tok-1" }
    );
    expect(body.cartToken).toBe("tok-1");
    expect(body.lines).toHaveLength(1);
    expect(
      checkoutRequest(cart, { name: "A", email: "a@b.co" })
    ).not.toHaveProperty("cartToken");
  });
});

describe("new refusals", () => {
  const refused = (status: number, body: unknown) =>
    classifyError(new StoreApiError({ status, body }), {
      lineNames: ["Tee (Size: S)", "Front print"],
    });

  it("BELOW_MINIMUM_QUANTITY says what the server says, which names the item", () => {
    expect(
      refused(400, {
        error: "validation failed",
        code: "BELOW_MINIMUM_QUANTITY",
        details: {
          "lines[0].quantity":
            "Tee needs at least 12 pieces, and the cart has 6",
        },
      })
    ).toEqual({
      kind: "belowMinimum",
      code: "BELOW_MINIMUM_QUANTITY",
      lineIndex: 0,
      message: "Tee needs at least 12 pieces, and the cart has 6",
    });
  });

  it("PRICE_UNAVAILABLE names the line", () => {
    expect(
      refused(400, {
        error: "price unavailable",
        code: "PRICE_UNAVAILABLE",
        details: { "lines[1].priceId": "no cost entered" },
      })
    ).toMatchObject({ kind: "priceUnavailable", lineIndex: 1 });
  });

  it("ADDON_REQUIRED is about the cart", () => {
    expect(
      refused(400, {
        error: "validation failed",
        code: "ADDON_REQUIRED",
        details: { lines: "Tee needs Front print" },
      })
    ).toMatchObject({
      kind: "addonRequired",
      message: "Tee needs Front print",
    });
  });

  it("409 CART_ORDERED", () => {
    expect(
      refused(409, { error: "cart was ordered", code: "CART_ORDERED" }).kind
    ).toBe("cartOrdered");
  });
});
