import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createCart, type QuoteRequest } from "@bookingbutler/store";
import {
  Cart,
  Checkout,
  LineAmount,
  StoreProvider,
} from "@bookingbutler/store/react";
import { BASE, line, quoteFor, STORE, stubFetch } from "../helpers";

/** A store that sells for pickup only (no delivery methods). */
const PICKUP_ONLY = { configured: false, currency: "USD", options: [] };

/** The server says the cart is asked for at checkout: nothing due, no tax. */
const requestQuote = (b: QuoteRequest) => ({
  body: quoteFor(b.lines, {
    quoteRequest: true,
    subtotalCents: 3000,
    dueNowCents: 0,
    balanceCents: 3000,
    totalCents: 3000,
    taxCents: 0,
    ...(b.includeTax ? { complete: true } : {}),
    lines: b.lines.map((l) => ({
      ...l,
      amountCents: 3000,
      dueNowCents: 0,
      paymentTiming: "invoice_later" as const,
    })),
  }),
});

function mount(checkout: () => { status?: number; body?: unknown }) {
  const cart = createCart({ storeId: STORE, storage: null });
  cart.add(line({ quantity: 2 }));
  const stub = stubFetch({
    "POST /public/stores/{id}/shipping-options": () => ({ body: PICKUP_ONLY }),
    "POST /public/stores/{id}/quote": ({ body }) =>
      requestQuote(body as QuoteRequest),
    "POST /public/stores/{id}/checkout": () => checkout(),
  });
  const onCheckout = vi.fn();
  const onQuoteRequested = vi.fn();
  render(
    <StoreProvider
      storeId={STORE}
      baseUrl={BASE}
      fetch={stub.fetch}
      cart={cart}
    >
      <Checkout onCheckout={onCheckout} onQuoteRequested={onQuoteRequested} />
    </StoreProvider>
  );
  return { ...stub, cart, onCheckout, onQuoteRequested };
}

const type = (label: RegExp | string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const totals = () => screen.getByRole("region", { name: "Order total" });

describe("<Checkout> for a quote request", () => {
  it("says Request a quote, with no due-today figure and tax on the invoice", async () => {
    mount(() => ({ status: 202, body: {} }));
    expect(
      await screen.findByRole("button", { name: "Request a quote" })
    ).toBeTruthy();
    await waitFor(() =>
      expect(totals().textContent).toContain("Tax is added on your invoice")
    );
    expect(totals().textContent).toContain("$30.00");
    expect(totals().textContent).not.toContain("Due today");
    expect(totals().textContent).not.toContain("Invoiced later");
    expect(totals().textContent).toContain("Nothing is charged now.");
  });

  it("a 202 does not redirect or call onCheckout, calls onQuoteRequested and clears the cart", async () => {
    const request = {
      outcome: "quote_requested",
      customerEmail: "sam@example.com",
      shopUrl: "https://shop.test/s",
    };
    const { cart, onCheckout, onQuoteRequested } = mount(() => ({
      status: 202,
      body: request,
    }));
    const button = await screen.findByRole("button", {
      name: "Request a quote",
    });
    type("Name", "Sam");
    type(/^Email/, "sam@example.com");
    await waitFor(() =>
      expect((button as HTMLButtonElement).disabled).toBe(false)
    );
    fireEvent.click(button);
    expect(await screen.findByText("Quote requested")).toBeTruthy();
    expect(screen.getByText("The shop will send your quote.")).toBeTruthy();
    expect(screen.getByText("sam@example.com")).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Back to the shop" })
        .getAttribute("href")
    ).toBe("https://shop.test/s");
    expect(onQuoteRequested).toHaveBeenCalledWith(request);
    expect(onCheckout).not.toHaveBeenCalled();
    expect(cart.getSnapshot().lines).toHaveLength(0);
  });
});

describe("<Cart> for a quote request", () => {
  it("says nothing is charged now, with no due-today split", async () => {
    const cart = createCart({ storeId: STORE, storage: null });
    cart.add(line({ quantity: 2 }));
    const stub = stubFetch({
      "POST /public/stores/{id}/quote": ({ body }) =>
        requestQuote(body as QuoteRequest),
    });
    render(
      <StoreProvider
        storeId={STORE}
        baseUrl={BASE}
        fetch={stub.fetch}
        cart={cart}
      >
        <Cart />
      </StoreProvider>
    );
    expect(
      await screen.findByText(
        "Nothing is charged now. The shop reviews your request and sends a quote."
      )
    ).toBeTruthy();
    expect(screen.queryByText("Due today")).toBeNull();
  });
});

describe("<LineAmount> for a declined order line", () => {
  it("says Declined, struck through, not $0.00", () => {
    const { container } = render(
      <LineAmount
        line={{ amountCents: 0, quoteStatus: "declined" }}
        currency="USD"
      />
    );
    expect(container.textContent).toBe("Declined");
    expect(container.querySelector(".bb-declined")).toBeTruthy();
  });
});

describe("no checkout wording on a quote request", () => {
  it("the cart's button and the form's heading say Request a quote", async () => {
    const cart = createCart({ storeId: STORE, storage: null });
    cart.add(line({ quantity: 2 }));
    const stub = stubFetch({
      "POST /public/stores/{id}/shipping-options": () => ({
        body: { configured: false, currency: "USD", options: [] },
      }),
      "POST /public/stores/{id}/quote": ({ body }) =>
        requestQuote(body as QuoteRequest),
    });
    render(
      <StoreProvider
        storeId={STORE}
        baseUrl={BASE}
        fetch={stub.fetch}
        cart={cart}
        paths={{ checkout: "/checkout" }}
      >
        <Cart />
        <Checkout />
      </StoreProvider>
    );
    expect(
      await screen.findByRole("link", { name: "Request a quote" })
    ).toBeTruthy();
    expect(
      await screen.findByRole("heading", { name: "Request a quote" })
    ).toBeTruthy();
    expect(screen.queryByText("Check out")).toBeNull();
  });
});

describe("after a quote request (regressions)", () => {
  /** A cart is a request when it has the quoted price; else it is ordered. */
  const mixedQuote =
    (taxedStatus?: number) =>
    ({ body }: { body: unknown }) => {
      const b = body as QuoteRequest;
      const asked = b.lines.some((l) => l.priceId === "price-q");
      if (!asked && b.includeTax && taxedStatus)
        return {
          status: taxedStatus,
          body: { error: "rate limit exceeded", message: "Too many" },
        };
      return asked
        ? requestQuote(b)
        : {
            body: quoteFor(b.lines, {
              ...(b.includeTax ? { complete: true } : {}),
            }),
          };
    };

  function mountMixed(
    checkout: () => Promise<{ status?: number; body?: unknown }>,
    taxedStatus?: number
  ) {
    const cart = createCart({ storeId: STORE, storage: null });
    cart.add(line({ priceId: "price-q", name: "Sign" }));
    const stub = stubFetch({
      "POST /public/stores/{id}/shipping-options": () => ({
        body: PICKUP_ONLY,
      }),
      "POST /public/stores/{id}/quote": mixedQuote(taxedStatus),
      "POST /public/stores/{id}/checkout": () => checkout(),
    });
    render(
      <StoreProvider
        storeId={STORE}
        baseUrl={BASE}
        fetch={stub.fetch}
        cart={cart}
      >
        <Checkout onCheckout={vi.fn()} />
      </StoreProvider>
    );
    return { cart };
  }

  const fillAndSubmit = async () => {
    const button = await screen.findByRole("button", {
      name: "Request a quote",
    });
    type("Name", "Sam");
    type(/^Email/, "sam@example.com");
    await waitFor(() =>
      expect((button as HTMLButtonElement).disabled).toBe(false)
    );
    fireEvent.click(button);
  };

  it("adding to the cart after the confirmation brings the form back", async () => {
    const { cart } = mountMixed(async () => ({
      status: 202,
      body: { outcome: "quote_requested" },
    }));
    await fillAndSubmit();
    expect(await screen.findByText("Quote requested")).toBeTruthy();
    act(() => {
      cart.add(line({ name: "Mug" }));
    });
    expect(
      await screen.findByRole("button", { name: "Continue to payment" })
    ).toBeTruthy();
    expect(screen.queryByText("Quote requested")).toBeNull();
  });

  it("a held answer for an older cart never says Request a quote", async () => {
    const { cart } = mountMixed(async () => ({ status: 202, body: {} }), 429);
    await screen.findByRole("button", { name: "Request a quote" });
    await waitFor(() =>
      expect(totals().textContent).toContain("Tax is added on your invoice")
    );
    act(() => {
      cart.clear();
      cart.add(line({ name: "Mug" }));
    });
    // The new cart's taxed quote is rate-limited: the old figures are held.
    await waitFor(() => expect(totals().dataset.state).toBe("updating"), {
      timeout: 3000,
    });
    expect(
      screen.getByRole("button", { name: "Continue to payment" })
    ).toBeTruthy();
  });

  it("a line added while the request is out is kept, in a new cart", async () => {
    let answer: (r: { status: number; body: unknown }) => void = () => {};
    const { cart } = mountMixed(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        })
    );
    await fillAndSubmit();
    await waitFor(() => expect(screen.getByText("Sending your request…")));
    act(() => {
      cart.add(line({ name: "Mug" }));
    });
    await act(async () => {
      answer({ status: 202, body: { outcome: "quote_requested" } });
    });
    expect(await screen.findByText("Quote requested")).toBeTruthy();
    expect(cart.getSnapshot().lines.map((l) => l.name)).toEqual(["Mug"]);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Continue with the rest of your cart",
      })
    );
    expect(
      await screen.findByRole("button", { name: "Continue to payment" })
    ).toBeTruthy();
  });
});

describe("<Checkout> before the cart's quote answers", () => {
  it("promises neither payment nor a request, and sends nothing", async () => {
    const cart = createCart({ storeId: STORE, storage: null });
    cart.add(line({ quantity: 2 }));
    const stub = stubFetch({
      "POST /public/stores/{id}/shipping-options": () => ({
        body: PICKUP_ONLY,
      }),
      // The quote is still out.
      "POST /public/stores/{id}/quote": () => new Promise(() => {}),
      "POST /public/stores/{id}/checkout": () => ({ status: 202, body: {} }),
    });
    render(
      <StoreProvider
        storeId={STORE}
        baseUrl={BASE}
        fetch={stub.fetch}
        cart={cart}
      >
        <Checkout onCheckout={vi.fn()} />
      </StoreProvider>
    );
    const button = await screen.findByRole("button", { name: "Check out" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(
      screen.queryByRole("button", { name: "Continue to payment" })
    ).toBeNull();
    type(/name/i, "Sam");
    type(/email/i, "sam@example.com");
    await act(async () => {
      fireEvent.submit(button.closest("form")!);
    });
    expect(stub.calls.some((c) => c.path.endsWith("/checkout"))).toBe(false);
  });
});

describe("a quote request with nothing priced yet", () => {
  it("draws no $0.00 subtotal or total in the cart or the checkout", async () => {
    const cart = createCart({ storeId: STORE, storage: null });
    cart.add(line({ quantity: 1, name: "Custom sign" }));
    const stub = stubFetch({
      "POST /public/stores/{id}/shipping-options": () => ({
        body: PICKUP_ONLY,
      }),
      // As the live backend answers a cart of one quoted sign.
      "POST /public/stores/{id}/quote": ({ body }) => ({
        body: quoteFor((body as QuoteRequest).lines, {
          quoteRequest: true,
          subtotalCents: 0,
          totalCents: 0,
          dueNowCents: 0,
          balanceCents: 0,
          taxCents: 0,
          ...((body as QuoteRequest).includeTax ? { complete: true } : {}),
          lines: (body as QuoteRequest).lines.map((l) => ({
            ...l,
            amountCents: 0,
            dueNowCents: 0,
            quoteStatus: "pending" as const,
            paymentTiming: "invoice_later" as const,
          })),
        }),
      }),
    });
    render(
      <StoreProvider
        storeId={STORE}
        baseUrl={BASE}
        fetch={stub.fetch}
        cart={cart}
      >
        <Cart />
        <Checkout onCheckout={vi.fn()} />
      </StoreProvider>
    );
    await screen.findByRole("button", { name: "Request a quote" });
    await waitFor(() =>
      expect(totals().textContent).toContain("Tax is added on your invoice")
    );
    expect(document.body.textContent).not.toContain("$0.00");
    expect(totals().textContent).not.toContain("Estimated total");
  });
});
