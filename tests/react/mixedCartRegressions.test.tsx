import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  createCart,
  type Listing,
  type QuoteRequest,
} from "@bookingbutler/store";
import { Cart, ListingDetail, StoreProvider } from "@bookingbutler/store/react";
import { BASE, line, sleep, STORE, stubFetch } from "../helpers";

/** A mug paid now; a shirt held with its listing. Answers slowly. */
const slowMixedQuote = async (b: QuoteRequest) => {
  await sleep(300);
  return {
    body: {
      currency: "USD",
      quoteRequest: false,
      lines: b.lines.map((l) =>
        l.priceId === "price-mug"
          ? { ...l, amountCents: 1500, paymentTiming: "full_at_checkout" }
          : {
              ...l,
              amountCents: 0,
              quoteStatus: "pending",
              listedAmountCents: 1200 * l.quantity,
              paymentTiming: "invoice_later",
            }
      ),
      subtotalCents: 1500,
      dueNowCents: 1500,
      balanceCents: 0,
      totalCents: 1500,
    },
  };
};

const rowOf = (name: string) =>
  [...document.querySelectorAll("li")].find((li) =>
    li.querySelector(".bb-cart__name")?.textContent?.startsWith(name)
  ) as HTMLElement;

describe("a mixed cart being priced again", () => {
  it("never moves or remounts a waiting row while its quantity changes", async () => {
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
    const stub = stubFetch({
      "POST /public/stores/{id}/quote": ({ body }) =>
        slowMixedQuote(body as QuoteRequest),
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
    await screen.findByText("Waiting for a quote", undefined, {
      timeout: 3000,
    });
    const row = rowOf("Shirt");
    const input = screen.getByRole("spinbutton", {
      name: "Quantity of Shirt",
    });
    input.focus();
    fireEvent.change(input, { target: { value: "12" } });
    // Repricing: no current quote. The row stays put, in its group.
    await sleep(100);
    expect(rowOf("Shirt")).toBe(row);
    expect(row.isConnected).toBe(true);
    expect(row.dataset.group).toBe("waiting");
    expect(document.activeElement).toBe(input);
    await waitFor(
      () =>
        expect(row.textContent).toContain(
          "$144.00, once the quote is accepted"
        ),
      { timeout: 3000 }
    );
    expect(rowOf("Shirt")).toBe(row);
  });
});

const banner: Listing = {
  id: "banner",
  name: "Banner",
  currency: "USD",
  optionNames: [],
  options: [
    {
      id: "opt",
      prices: [{ id: "price-banner", currency: "USD", unitAmountCents: 4000 }],
    },
  ],
  addons: [
    {
      productId: "art",
      name: "Custom artwork",
      prices: [
        {
          id: "price-art",
          kind: "addon",
          currency: "USD",
          unitAmountCents: 0,
          quoted: true,
        },
      ],
    },
  ],
};

describe("the listing's price preview, the whole listing waiting", () => {
  it("keeps a setup fee's catalog price and says the request's terms", async () => {
    const stub = stubFetch({
      "POST /public/stores/{id}/quote": ({ body }) => {
        const b = body as QuoteRequest;
        return {
          body: {
            currency: "USD",
            quoteRequest: true,
            lines: [
              ...b.lines.map((l) =>
                l.priceId === "price-banner"
                  ? {
                      ...l,
                      kind: "item",
                      name: "Banner",
                      amountCents: 0,
                      quoteStatus: "pending",
                      listedAmountCents: 4000,
                    }
                  : {
                      ...l,
                      kind: "addon",
                      name: "Custom artwork",
                      amountCents: 0,
                      quoteStatus: "pending",
                    }
              ),
              {
                kind: "setup",
                name: "Banner setup",
                quantity: 1,
                amountCents: 0,
                quoteStatus: "pending",
                listedAmountCents: 2500,
              },
            ],
            subtotalCents: 0,
            dueNowCents: 0,
            balanceCents: 0,
          },
        };
      },
    });
    render(
      <StoreProvider
        storeId={STORE}
        baseUrl={BASE}
        fetch={stub.fetch}
        cart={createCart({ storeId: STORE, storage: null })}
      >
        <ListingDetail listing={banner} />
      </StoreProvider>
    );
    fireEvent.click(screen.getByLabelText(/Custom artwork/));
    const setup = await screen.findByText("Banner setup", undefined, {
      timeout: 3000,
    });
    expect(setup.closest("div")!.textContent).toContain(
      "$25.00, once the quote is accepted"
    );
    expect(
      screen.getByText(
        "Nothing is charged now. The shop reviews your request and sends a quote."
      )
    ).toBeTruthy();
    expect(screen.queryByText(/for the rest/)).toBeNull();
  });
});
