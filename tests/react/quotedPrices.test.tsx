import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createCart } from "@bookingbutler/store";
import { Cart, StoreProvider } from "@bookingbutler/store/react";
import { BASE, line, STORE, stubFetch } from "../helpers";

describe("a line quoted after review", () => {
  it("shows in the cart as quoted, not $0.00, with a note under the totals", async () => {
    const cart = createCart({ storeId: STORE, storage: null });
    cart.add(line({ quantity: 2, unitAmountCents: 1200 }));
    cart.add(
      line({
        priceId: "price-print",
        name: "Custom print",
        kind: "addon",
        unitAmountCents: 0,
        quoted: true,
        paymentTiming: "invoice_later",
      })
    );
    const stub = stubFetch({
      "POST /public/stores/{id}/quote": () => ({
        body: {
          currency: "USD",
          lines: [
            {
              listingId: "listing-1",
              priceId: "price-1",
              quantity: 2,
              unitAmountCents: 1200,
              amountCents: 2400,
              dueNowCents: 2400,
              paymentTiming: "full_at_checkout",
            },
            {
              listingId: "listing-1",
              priceId: "price-print",
              kind: "addon",
              quantity: 2,
              amountCents: 0,
              dueNowCents: 0,
              paymentTiming: "invoice_later",
              quoteStatus: "pending",
            },
          ],
          subtotalCents: 2400,
          dueNowCents: 2400,
          balanceCents: 0,
          complete: false,
        },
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
      </StoreProvider>
    );
    await waitFor(() =>
      expect(screen.getByText("Quoted after review")).toBeTruthy()
    );
    const row = screen.getByText("Custom print").closest("li")!;
    expect(row.getAttribute("data-state")).toBe("quoted");
    expect(row.textContent).not.toContain("$0.00");
    expect(
      screen.getByText(/quoted after review aren't in these totals/i)
    ).toBeTruthy();
  });
});
