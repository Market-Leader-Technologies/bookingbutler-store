import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createCart, type QuoteRequest } from "@bookingbutler/store";
import { Cart, Checkout, StoreProvider } from "@bookingbutler/store/react";
import { BASE, line, STORE, stubFetch } from "../helpers";

/**
 * A mug paid now, and a shirt whose listing waits for its print's quote:
 * ordered, with the shirt and the print held. The totals cover the mug.
 */
const mixedQuote = (b: QuoteRequest) => ({
  body: {
    currency: "USD",
    quoteRequest: false,
    lines: b.lines.map((l) =>
      l.priceId === "price-mug"
        ? {
            ...l,
            amountCents: 1500,
            dueNowCents: 1500,
            paymentTiming: "full_at_checkout",
          }
        : l.priceId === "price-shirt"
          ? {
              ...l,
              amountCents: 0,
              dueNowCents: 0,
              quoteStatus: "pending",
              listedAmountCents: 12000,
              paymentTiming: "invoice_later",
            }
          : {
              ...l,
              amountCents: 0,
              dueNowCents: 0,
              quoteStatus: "pending",
              paymentTiming: "invoice_later",
            }
    ),
    subtotalCents: 1500,
    dueNowCents: b.includeTax ? 1620 : 1500,
    balanceCents: 0,
    taxCents: b.includeTax ? 120 : 0,
    totalCents: b.includeTax ? 1620 : 1500,
    complete: Boolean(b.includeTax),
  },
});

/** The row a cart line's name is drawn in. */
const rowOf = (name: string) => {
  const row = [...document.querySelectorAll("li")].find((li) =>
    li
      .querySelector(".bb-cart__name, .bb-summary__name")
      ?.textContent?.startsWith(name)
  );
  if (!row) throw new Error(`no row for ${name}`);
  return row as HTMLElement;
};

function mixedCart() {
  const cart = createCart({ storeId: STORE, storage: null });
  cart.add(line({ priceId: "price-mug", listingId: "mug", name: "Mug" }));
  cart.add(
    line({
      priceId: "price-shirt",
      listingId: "shirt",
      name: "Shirt",
      quantity: 10,
    })
  );
  cart.add(
    line({
      priceId: "price-print",
      listingId: "shirt",
      name: "Custom print",
      kind: "addon",
      unitAmountCents: 0,
      quoted: true,
      paymentTiming: "invoice_later",
    })
  );
  return cart;
}

describe("a mixed cart: pay for what has a price, wait for the rest", () => {
  it("<Cart> draws two groups, with the shirt's catalog price and no $0.00", async () => {
    const stub = stubFetch({
      "POST /public/stores/{id}/quote": ({ body }) =>
        mixedQuote(body as QuoteRequest),
    });
    render(
      <StoreProvider
        storeId={STORE}
        baseUrl={BASE}
        fetch={stub.fetch}
        cart={mixedCart()}
      >
        <Cart />
      </StoreProvider>
    );
    await screen.findByText("Waiting for a quote");
    // One list, headings as rows, each row tagged with its group.
    expect(screen.getAllByRole("list")).toHaveLength(1);
    expect(rowOf("Mug").dataset.group).toBe("payNow");
    expect(rowOf("Shirt").dataset.group).toBe("waiting");
    expect(rowOf("Custom print").dataset.group).toBe("waiting");
    expect(rowOf("Shirt").textContent).toContain(
      "$120.00, once the quote is accepted"
    );
    expect(rowOf("Custom print").textContent).toContain("Quoted after review");
    expect(rowOf("Shirt").textContent).not.toContain("$0.00");
    expect(
      screen.getByText(
        "The shop will send a quote for the rest. Nothing of it is charged until you accept."
      )
    ).toBeTruthy();
  });

  it("<Checkout> takes payment for the mug: the order's pay page, not a quote request", async () => {
    const stub = stubFetch({
      "POST /public/stores/{id}/shipping-options": () => ({
        body: { configured: false, currency: "USD", options: [] },
      }),
      "POST /public/stores/{id}/quote": ({ body }) =>
        mixedQuote(body as QuoteRequest),
      "POST /public/stores/{id}/checkout": () => ({
        status: 201,
        body: { token: "tok", checkoutUrl: "https://pay.test/o/tok" },
      }),
    });
    const onCheckout = vi.fn();
    const onQuoteRequested = vi.fn();
    render(
      <StoreProvider
        storeId={STORE}
        baseUrl={BASE}
        fetch={stub.fetch}
        cart={mixedCart()}
      >
        <Checkout onCheckout={onCheckout} onQuoteRequested={onQuoteRequested} />
      </StoreProvider>
    );
    const totals = () => screen.getByRole("region", { name: "Order total" });
    await waitFor(() => expect(totals().textContent).toContain("$16.20"), {
      timeout: 3000,
    });
    expect(totals().textContent).toContain("Due today");
    expect(rowOf("Shirt").dataset.group).toBe("waiting");
    expect(rowOf("Shirt").textContent).toContain(
      "$120.00, once the quote is accepted"
    );
    expect(
      screen.queryByRole("button", { name: "Request a quote" })
    ).toBeNull();
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Sam" },
    });
    fireEvent.change(screen.getByLabelText(/^Email/), {
      target: { value: "sam@example.com" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Continue to payment" })
    );
    await waitFor(() => expect(onCheckout).toHaveBeenCalled());
    expect(onCheckout.mock.calls[0]![0]).toBe("https://pay.test/o/tok");
    expect(onQuoteRequested).not.toHaveBeenCalled();
  });
});
