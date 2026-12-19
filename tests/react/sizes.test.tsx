import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  addonLine,
  completeLine,
  createCart,
  formatLinePricing,
  lineFromListing,
  lineNeedsSize,
  minItemMeasureText,
  minQuantityText,
  priceText,
  quoteRequest,
  sanitizeCart,
  sizeNeeded,
  type CartLine,
  type Listing,
  type Price,
  type QuoteRequest,
} from "@bookingbutler/store";
import {
  Cart,
  Checkout,
  ListingDetail,
  StoreProvider,
} from "@bookingbutler/store/react";
import {
  BASE,
  bySizeLine,
  quoteFor,
  shirt,
  STORE,
  stubFetch,
} from "../helpers";

/** A banner at a margin on its vinyl: by quantity, but cut to each size. */
const costed: Price = {
  id: "price-banner",
  currency: "USD",
  unitAmountCents: 0,
  sizeBasis: "area",
  sizeUnit: "ft",
  rate: { basis: "quantity", tiers: [{ start: 1 }] },
};
const bannerAt = (price: Price): Listing => ({
  id: "banner",
  name: "Banner",
  currency: "USD",
  optionNames: [],
  options: [{ id: "only", options: {}, prices: [price] }],
});
const banner = bannerAt(costed);
const bannerLine = (size?: CartLine["size"]) =>
  lineFromListing({
    listing: banner,
    option: banner.options![0]!,
    price: costed,
    ...(size ? { size } : {}),
  })!;
/** $0.25 per sq in, each piece charged as at least 4. */
const sticker: Price = {
  id: "price-sticker",
  currency: "USD",
  unitAmountCents: 0,
  fromCents: 100,
  sizeBasis: "area",
  sizeUnit: "in",
  rate: {
    basis: "area",
    unit: "in",
    minItemMeasure: 4,
    minQuantity: 12,
    tiers: [{ start: 0 }],
  },
};

function mount(
  ui: React.ReactNode,
  quote: (b: QuoteRequest) => { status?: number; body: unknown } = (b) => ({
    body: quoteFor(b.lines),
  })
) {
  const cart = createCart({ storeId: STORE, storage: null });
  const stub = stubFetch({
    "POST /public/stores/{id}/quote": ({ body }) => quote(body as QuoteRequest),
    "POST /public/stores/{id}/shipping-options": () => ({
      body: { configured: false, options: [] },
    }),
  });
  render(
    <StoreProvider
      storeId={STORE}
      baseUrl={BASE}
      fetch={stub.fetch}
      cart={cart}
    >
      {ui}
    </StoreProvider>
  );
  const quotes = () =>
    stub.calls
      .filter((c) => c.path.endsWith("/quote"))
      .map((c) => c.body as QuoteRequest);
  return { cart, quotes };
}

describe("a price that needs a size", () => {
  it("is told by sizeBasis, or by the rate of a line kept from before it", () => {
    expect(sizeNeeded(costed)).toEqual({ basis: "area", unit: "ft" });
    expect(sizeNeeded(bySizeLine())).toEqual({ basis: "area", unit: "ft" });
    expect(sizeNeeded({ rate: costed.rate! })).toBeUndefined();
    expect(sizeNeeded(undefined)).toBeUndefined();
  });

  it("holds a quote back until it has one, and sends it", () => {
    expect(lineNeedsSize(bannerLine())).toBe(true);
    expect(quoteRequest({ lines: [bannerLine()] })).toBeUndefined();
    const size = { width: 4, height: 8, unit: "ft" } as const;
    expect(quoteRequest({ lines: [bannerLine(size)] })!.lines[0]!.size).toEqual(
      size
    );
  });

  it("is kept in a saved cart, and read back from the listing", () => {
    const saved = sanitizeCart(
      JSON.parse(JSON.stringify({ lines: [bannerLine()] }))
    ).lines[0]!;
    expect(saved).toMatchObject({ sizeBasis: "area", sizeUnit: "ft" });
    const { sizeBasis: _b, sizeUnit: _u, ...bare } = bannerLine();
    expect(completeLine({ ...bare, incomplete: true }, banner)).toMatchObject({
      sizeBasis: "area",
      sizeUnit: "ft",
    });
    expect(
      sanitizeCart({ lines: [{ ...bannerLine(), sizeBasis: "mood" }] }).lines[0]
    ).not.toHaveProperty("sizeBasis");
  });

  it("is on an add-on's line too", () => {
    const addon = { productId: "v", name: "Vinyl", prices: [costed] };
    expect(
      addonLine({ listing: { ...banner, addons: [addon] }, addon })
    ).toMatchObject({ sizeBasis: "area", sizeUnit: "ft" });
  });

  it("asks for the size on the page, and keeps it in the cart", async () => {
    const { cart, quotes } = mount(
      <>
        <ListingDetail listing={banner} />
        <Cart />
      </>
    );
    expect(screen.getByText("Priced by size")).toBeTruthy();
    expect(screen.getByText("Enter the size to see the price.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add to cart" }));
    expect(cart.getSnapshot().lines).toEqual([]);
    fireEvent.change(screen.getByLabelText("How many sq ft?"), {
      target: { value: "32" },
    });
    await waitFor(() => expect(quotes()).toHaveLength(1));
    const size = { amount: 32, basis: "area", unit: "ft" };
    expect(quotes()[0]!.lines[0]!.size).toEqual(size);
    fireEvent.click(screen.getByRole("button", { name: "Add to cart" }));
    expect(cart.getSnapshot().lines[0]!.size).toEqual(size);
    // The cart's row asks for it too, as it was typed.
    const inputs = screen.getAllByLabelText(
      "How many sq ft?"
    ) as HTMLInputElement[];
    expect(inputs.map((i) => i.value)).toEqual(["32", "32"]);
  });
});

describe("the least size a piece is charged as", () => {
  it("is said by the size, and in the from price", () => {
    expect(minItemMeasureText(sticker.rate)).toBe(
      "Charged as at least 4 sq in"
    );
    expect(minItemMeasureText(costed.rate)).toBeUndefined();
    expect(priceText(sticker)).toBe("from $1.00");
    const { minItemMeasure: _none, ...rate } = sticker.rate!;
    expect(priceText({ ...sticker, fromCents: 25, rate })).toBe(
      "from $0.25 / sq in"
    );
    expect(minQuantityText(sticker.rate)).toBe("Minimum 12 pieces");
  });

  it("is said on a quoted line it applied to", () => {
    const pricing = {
      basis: "area",
      unit: "in",
      units: 40,
      tier: { unitAmountCents: 25 },
      minItemMeasureApplied: true,
    } as const;
    expect(formatLinePricing(pricing, "USD")).toBe(
      "40 sq in at $0.25, minimum size"
    );
    expect(formatLinePricing({ ...pricing, minimumApplied: true }, "USD")).toBe(
      "Minimum charge"
    );
  });

  it("never blocks a smaller piece", async () => {
    const { cart, quotes } = mount(
      <ListingDetail listing={bannerAt(sticker)} />
    );
    expect(screen.getByText("Charged as at least 4 sq in")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("How many sq in?"), {
      target: { value: "1" },
    });
    await waitFor(() => expect(quotes()).toHaveLength(1));
    expect(quotes()[0]!.lines[0]!.size!.amount).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Add to cart" }));
    expect(cart.getSnapshot().lines[0]!.size!.amount).toBe(1);
  });
});

describe("a minimum quantity refused on the listing's page", () => {
  const refusedOn = (line: number, what: string) => () => ({
    status: 400,
    body: {
      error: "validation failed",
      code: "BELOW_MINIMUM_QUANTITY",
      details: {
        [`lines[${line}].quantity`]: `${what} needs at least 4 pieces, and the cart has 1`,
      },
    },
  });
  const tee: Listing = {
    ...bannerAt({
      id: "p",
      currency: "USD",
      unitAmountCents: 0,
      fromCents: 900,
      rate: { basis: "quantity", minQuantity: 12, tiers: [{ start: 1 }] },
    }),
    addons: [
      {
        productId: "print",
        name: "Screen print",
        required: true,
        prices: [{ id: "a", currency: "USD", unitAmountCents: 100 }],
      },
    ],
  };

  it("says the server's words for an add-on's minimum", async () => {
    mount(<ListingDetail listing={tee} />, refusedOn(1, "Screen print"));
    expect(
      await screen.findByText(
        "Screen print needs at least 4 pieces, and the cart has 1"
      )
    ).toBeTruthy();
  });

  it("says the item's own minimum as the page does", async () => {
    mount(<ListingDetail listing={tee} />, refusedOn(0, "Tee"));
    expect(await screen.findByText("Minimum 12 pieces")).toBeTruthy();
  });
});

describe("a taxed quote", () => {
  it("waits for a required question about an attribute, then sends it", async () => {
    const form = [
      {
        fieldKey: "finish",
        name: "Finish",
        type: "single_select" as const,
        required: true,
        attribute: "Finish",
        choices: [{ key: "matte", label: "Matte" }],
      },
    ];
    const { cart, quotes } = mount(<Checkout />);
    const item = lineFromListing({
      listing: shirt,
      option: shirt.options![0]!,
      price: shirt.options![0]!.prices![0]!,
    })!;
    cart.add({ ...item, form });
    expect(
      await screen.findByText(
        "Fill in the missing details in your cart to see the total."
      )
    ).toBeTruthy();
    await waitFor(() => expect(quotes().length).toBeGreaterThan(0));
    expect(quotes().some((q) => q.includeTax)).toBe(false);
    cart.setAnswers(0, { finish: "matte" });
    await waitFor(
      () => {
        const taxed = quotes().find((q) => q.includeTax);
        expect(taxed?.lines[0]!.fields).toEqual({ finish: "matte" });
      },
      { timeout: 3000 }
    );
  });
});
