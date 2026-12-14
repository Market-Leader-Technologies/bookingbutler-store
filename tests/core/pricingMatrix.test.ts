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
      rate: {
        basis: "quantity",
        tiers: [{ start: 1 }],
        columns: {
          by: "Ink colours",
          values: [{ value: "1" }, { value: "2", setups: 2 }],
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
  const ink = (column: string) =>
    addonLine({ listing: tee, addon: print, rateColumn: column })!;

  it("is a line of its own, sent with quantity 1 and its column", () => {
    expect(ink("2")).toMatchObject({
      listingId: "tee",
      priceId: "price-print",
      kind: "addon",
      rateColumn: "2",
      required: true,
      optionLabel: "Ink colours: 2",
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
        rateColumn: "2",
      },
    ]);
    expect(cartItemCount(cart)).toBe(6);
  });

  it("tells two columns apart, and adds the same column once", () => {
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
    expect(missingRequiredAddons(cart.lines, [tee])).toEqual([
      expect.objectContaining({ priceId: "price-print", rateColumn: "1" }),
    ]);
    expect(missingRequiredAddons(add(cart, ink("2")).lines, [tee])).toEqual([]);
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

  it("BELOW_MINIMUM_QUANTITY names the line and keeps the server's words", () => {
    expect(
      refused(400, {
        error: "validation failed",
        code: "BELOW_MINIMUM_QUANTITY",
        details: { "lines[0].quantity": "the minimum is 12; the cart has 6" },
      })
    ).toEqual({
      kind: "belowMinimum",
      code: "BELOW_MINIMUM_QUANTITY",
      lineIndex: 0,
      message: "Tee (Size: S): The minimum is 12; the cart has 6",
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
