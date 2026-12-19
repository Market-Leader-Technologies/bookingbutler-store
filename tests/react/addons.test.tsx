import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  createCart,
  type Listing,
  type QuoteRequest,
} from "@bookingbutler/store";
import { Cart, ListingDetail, StoreProvider } from "@bookingbutler/store/react";
import { BASE, STORE, stubFetch } from "../helpers";

const tee: Listing = {
  id: "tee",
  name: "Tee",
  currency: "USD",
  optionNames: [],
  options: [
    {
      id: "opt",
      prices: [
        {
          id: "price-tee",
          currency: "USD",
          unitAmountCents: 0,
          fromCents: 940,
          rate: {
            basis: "quantity",
            minQuantity: 12,
            setupCents: 2500,
            tiers: [{ start: 1 }],
          },
        },
      ],
    },
  ],
  addons: [
    {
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
    },
    {
      productId: "back",
      name: "Back print",
      prices: [
        {
          id: "price-back",
          kind: "addon",
          currency: "USD",
          unitAmountCents: 300,
        },
      ],
    },
  ],
};

/** A server that prices the whole cart: the items' run, add-ons for those items, and a setup fee. */
function priceCart(body: QuoteRequest) {
  const items = body.lines
    .filter((l) => l.priceId === "price-tee")
    .reduce((n, l) => n + l.quantity, 0);
  const lines = body.lines.map((l) => {
    const addon = l.priceId !== "price-tee";
    const quantity = addon ? items : l.quantity;
    const each = addon ? 150 : items >= 24 ? 800 : 940;
    return {
      ...l,
      kind: addon ? "addon" : "item",
      name: addon ? "Front print" : "Tee",
      quantity,
      unitAmountCents: each,
      amountCents: each * quantity,
    };
  });
  return {
    currency: "USD",
    lines: [
      ...lines,
      {
        kind: "setup",
        name: "Front print setup",
        quantity: 1,
        amountCents: 2500,
      },
    ],
    subtotalCents: 99999,
    dueNowCents: 99999,
    balanceCents: 0,
  };
}

function mount(ui: React.ReactNode) {
  const cart = createCart({ storeId: STORE, storage: null });
  const stub = stubFetch({
    "POST /public/stores/{id}/quote": ({ body }) => ({
      body: priceCart(body as QuoteRequest),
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
  return { cart, calls: stub.calls };
}

describe("add-ons and matrix prices", () => {
  it("shows 'from', the minimum and the add-ons, and adds the item with its add-ons", async () => {
    const { cart } = mount(<ListingDetail listing={tee} />);
    expect(screen.getByText("from $9.40")).toBeTruthy();
    expect(screen.queryByText("$0.00")).toBeNull();
    expect(screen.getByText(/Minimum 12 pieces/)).toBeTruthy();
    const front = screen.getByLabelText(/Front print/) as HTMLInputElement;
    expect(front.checked).toBe(true);
    expect(front.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Ink colours"), {
      target: { value: "2" },
    });
    fireEvent.change(screen.getByLabelText(/^Quantity/), {
      target: { value: "12" },
    });
    // The price for the item with its print, and the setup fee.
    await waitFor(() =>
      expect(screen.getByText("Front print setup")).toBeTruthy()
    );
    fireEvent.click(screen.getByRole("button", { name: "Add to cart" }));
    expect(cart.getSnapshot().lines).toEqual([
      expect.objectContaining({ priceId: "price-tee", quantity: 12 }),
      expect.objectContaining({
        priceId: "price-print",
        kind: "addon",
        rateChoices: { "Ink colours": "2" },
        quantity: 1,
      }),
    ]);
  });

  it("in the cart: each from the quote, no quantity on an add-on, setup rows, and a reprice of the listing's lines", async () => {
    const { cart, calls } = mount(<Cart />);
    cart.addMany([
      {
        listingId: "tee",
        priceId: "price-tee",
        quantity: 12,
        name: "Tee",
        optionLabel: "S",
        unitAmountCents: 0,
        currency: "USD",
      },
      {
        listingId: "tee",
        priceId: "price-tee",
        quantity: 12,
        name: "Tee",
        optionLabel: "2XL",
        unitAmountCents: 0,
        currency: "USD",
        answers: { size: "2XL" },
      },
      {
        listingId: "tee",
        priceId: "price-print",
        quantity: 1,
        kind: "addon",
        required: true,
        ask: ["Ink colours"],
        rateChoices: { "Ink colours": "1" },
        name: "Front print",
        optionLabel: "",
        unitAmountCents: 0,
        currency: "USD",
      },
    ]);
    await waitFor(() =>
      expect(screen.getByText("Front print setup")).toBeTruthy()
    );
    // 24 together reach the lower tier on both lines.
    expect(
      screen.getAllByText("$8.00", { exact: false }).length
    ).toBeGreaterThan(0);
    expect(screen.getByText("For 24 items")).toBeTruthy();
    expect(screen.queryByText("$0.00")).toBeNull();
    // Two steppers (the items), none for the print; the required print has no Remove.
    expect(screen.getAllByRole("button", { name: /Remove/ })).toHaveLength(2);
    const quotes = () => calls.filter((c) => c.path.endsWith("/quote"));
    const before = quotes().length;
    cart.setQuantity(0, 6);
    await waitFor(() => expect(quotes().length).toBe(before + 1));
    await waitFor(() => expect(screen.getByText("For 18 items")).toBeTruthy());
    expect(
      screen.getAllByText("$9.40", { exact: false }).length
    ).toBeGreaterThan(0);
  });
});
