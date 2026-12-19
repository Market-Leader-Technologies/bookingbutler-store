import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  addonLine,
  createCart,
  lineFromListing,
  type CartLine,
  type QuoteRequest,
} from "@bookingbutler/store";
import { Cart, ListingDetail, StoreProvider } from "@bookingbutler/store/react";
import { BASE, shirt, STORE, stubFetch } from "../helpers";

const amounts = (body: QuoteRequest) => ({
  currency: "USD",
  lines: body.lines.map((l) => ({
    ...l,
    kind: /screen|emb/.test(l.priceId) ? "addon" : "item",
    name: l.priceId,
    amountCents: 500,
  })),
  subtotalCents: 4321,
  dueNowCents: 4321,
  balanceCents: 0,
});

function mount(
  ui: React.ReactNode,
  { quote = amounts as (body: QuoteRequest) => unknown, status = 200 } = {}
) {
  const cart = createCart({ storeId: STORE, storage: null });
  let uploads = 0;
  const stub = stubFetch({
    "POST /public/stores/{id}/quote": ({ body }) => ({
      status,
      body: quote(body as QuoteRequest),
    }),
    "POST /public/stores/{id}/uploads": () => ({
      status: 201,
      body: { uploadToken: `u-${++uploads}`, fileName: "crest.png" },
    }),
    "GET /public/stores/{id}/listings/{l}": () => ({ body: shirt }),
  });
  render(
    <StoreProvider
      storeId={STORE}
      baseUrl={BASE}
      fetch={stub.fetch}
      cart={cart}
      paths={{ listing: (l) => `/shop/${l.id}` }}
    >
      {ui}
    </StoreProvider>
  );
  const quotes = () =>
    stub.calls
      .filter((c) => c.path.endsWith("/quote"))
      .map((c) => c.body as QuoteRequest);
  return { cart, quotes, calls: stub.calls };
}

const add = () =>
  fireEvent.click(screen.getByRole("button", { name: "Add to cart" }));
const art = { uploadToken: "u-9", fileName: "crest.png" };
const item = (i: number, quantity: number) =>
  lineFromListing({
    listing: shirt,
    option: shirt.options![i]!,
    price: shirt.options![i]!.prices![0]!,
    quantity,
  })!;
const front = (over: CartLine["answers"] = {}) =>
  addonLine({
    listing: shirt,
    addon: shirt.addons![0]!,
    answers: { artwork: art, placement: "front", inks: ["gold"], ...over },
  })!;

describe("options as swatches", () => {
  it("draws colours in the listing's order, names them, and says the chosen one", () => {
    mount(<ListingDetail listing={shirt} />);
    const shades = screen.getByRole("group", { name: /^Shade/ });
    const buttons = within(shades).getAllByRole("button");
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([
      "White",
      "Heather",
      "Navy",
    ]);
    expect(
      (buttons[0]!.querySelector(".bb-swatch") as HTMLElement).style
        .backgroundColor
    ).toBe("rgb(255, 255, 255)");
    expect(buttons[1]!.querySelector("img")!.getAttribute("src")).toBe(
      "https://img.test/heather.png"
    );
    expect(within(shades).getByText(/: Navy/)).toBeTruthy();
    const sizes = screen.getByRole("group", { name: "Size" });
    expect(
      within(sizes)
        .getAllByRole("button")
        .map((b) => b.textContent)
    ).toEqual(["S", "L"]);
  });
});

describe("a print with its own questions", () => {
  it("needs one of its group, and is never picked for the shopper", () => {
    const { cart } = mount(<ListingDetail listing={shirt} />);
    const group = screen.getByRole("group", { name: /Print method/ });
    for (const box of within(group).getAllByRole("checkbox"))
      expect((box as HTMLInputElement).checked).toBe(false);
    expect(
      screen.getByText("Choose at least one Print method to see the price.")
    ).toBeTruthy();
    add();
    expect(screen.getByRole("alert").textContent).toBe(
      "Choose at least one Print method."
    );
    expect(cart.getSnapshot().lines).toEqual([]);
  });

  it("takes artwork, place, inks and size, twice, with one upload", async () => {
    const { cart, quotes, calls } = mount(<ListingDetail listing={shirt} />);
    fireEvent.click(screen.getByLabelText(/^Screen print/));
    // The inks answer the price: swatches with their code, and no picker.
    expect(screen.queryByLabelText("Ink colours")).toBeNull();
    expect(screen.getByText("PMS 186 C")).toBeTruthy();
    expect(screen.getByLabelText(/Gold.*\+\$0\.50/)).toBeTruthy();
    expect(
      screen.getByText("Choose Inks for Screen print to see the price.")
    ).toBeTruthy();
    expect(quotes()).toEqual([]);

    add();
    expect(
      screen.getByRole("group", { name: /Print method/ }).textContent
    ).toMatch(/required|Choose|Enter|Upload/i);
    expect(cart.getSnapshot().lines).toEqual([]);

    fireEvent.click(screen.getByLabelText(/Gold/));
    fireEvent.change(screen.getByLabelText(/^Placement/), {
      target: { value: "front" },
    });
    expect((screen.getByLabelText("Width") as HTMLInputElement).value).toBe(
      "11"
    );
    expect(screen.getByText(/12 × 15 in \(Full front\)/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Upload a file/), {
      target: { files: [new File(["x"], "crest.png", { type: "image/png" })] },
    });
    await screen.findByRole("button", { name: "Remove crest.png" });
    await waitFor(() => expect(quotes().length).toBeGreaterThan(0));
    expect(quotes().at(-1)!.lines[1]).toEqual({
      listingId: "shirt",
      priceId: "price-screen",
      quantity: 1,
      size: { width: 11, height: 13, unit: "in" },
      fields: { placement: "front", inks: ["gold"] },
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Add another Screen print" })
    );
    const second = within(
      screen.getByRole("group", { name: "Screen print 2" })
    );
    fireEvent.click(second.getByRole("button", { name: "Use crest.png" }));
    fireEvent.click(second.getByLabelText(/Cardinal/));
    fireEvent.change(second.getByLabelText(/^Placement/), {
      target: { value: "chest" },
    });
    // A place's start without a height is left for the shopper to fill in.
    expect((second.getByLabelText("Width") as HTMLInputElement).value).toBe(
      "4"
    );
    fireEvent.change(second.getByLabelText("Height"), {
      target: { value: "3" },
    });
    add();
    const lines = cart.getSnapshot().lines;
    expect(lines).toHaveLength(3);
    expect(lines[1]!.answers!.artwork).toEqual(lines[2]!.answers!.artwork);
    expect(lines[2]!.size).toEqual({ width: 4, height: 3, unit: "in" });
    expect(calls.filter((c) => c.path.endsWith("/uploads"))).toHaveLength(1);

    // It goes on every shirt, so the next one needs no print of its own.
    expect(
      screen.getByText(/In your cart already: Full front, Gold/)
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "White" }));
    add();
    expect(cart.getSnapshot().lines).toHaveLength(4);
  });

  it("offers any other value as text", () => {
    const { cart } = mount(<ListingDetail listing={shirt} />);
    fireEvent.click(screen.getByLabelText(/^Embroidery/));
    const picker = screen.getByLabelText("Stitches") as HTMLSelectElement;
    expect(picker.value).toBe("5000");
    const other = [...picker.options].find((o) => o.text === "Other")!;
    fireEvent.change(picker, { target: { value: other.value } });
    add();
    expect(cart.getSnapshot().lines).toEqual([]);
    fireEvent.change(screen.getByLabelText("Other: Stitches"), {
      target: { value: "7200" },
    });
    add();
    expect(cart.getSnapshot().lines[1]!.rateChoices).toEqual({
      Stitches: "7200",
    });
  });
});

describe("prints in the cart", () => {
  it("shows each part of a print charged apart, and fees by themselves", async () => {
    const { cart } = mount(<Cart />, {
      quote: (body) => {
        const part = (
          quantity: number,
          value: string,
          amountCents: number
        ) => ({
          ...body.lines[2],
          kind: "addon",
          name: "Screen print",
          quantity,
          amountCents,
          pricing: { choices: [{ axis: "Shade", value }] },
        });
        const base = amounts(body);
        return {
          ...base,
          lines: [
            base.lines[0],
            base.lines[1],
            part(14, "Darks", 3500),
            { ...part(10, "*", 2000), addedFor: 2 },
            {
              kind: "setup",
              name: "Screen print setup",
              amountCents: 2500,
              addedFor: 2,
            },
          ],
        };
      },
    });
    cart.addMany([item(0, 14), item(2, 10), front()]);
    expect(await screen.findByText("14 on Darks")).toBeTruthy();
    // The row's own amount is the whole print, without the fee.
    expect(screen.getByText("$55.00")).toBeTruthy();
    expect(screen.getByText("10 on the rest")).toBeTruthy();
    expect(screen.getByText("$35.00")).toBeTruthy();
    expect(screen.getByText("$20.00")).toBeTruthy();
    expect(screen.getByText("Screen print setup")).toBeTruthy();
    expect(document.body.textContent).not.toContain("*");
    expect(document.querySelectorAll(".bb-cart__line--extra")).toHaveLength(1);
  });

  it("corrects a print's place, and sends the new one to be priced", async () => {
    const { cart, quotes } = mount(<Cart />);
    cart.addMany([
      item(0, 2),
      { ...front(), size: { width: 11, height: 13, unit: "in" } },
    ]);
    await waitFor(() => expect(quotes().length).toBe(1));
    fireEvent.click(screen.getByRole("button", { name: "Change details" }));
    fireEvent.change(screen.getByLabelText(/^Placement/), {
      target: { value: "chest" },
    });
    fireEvent.change(screen.getByLabelText("Width"), {
      target: { value: "4" },
    });
    fireEvent.change(screen.getByLabelText("Height"), {
      target: { value: "4" },
    });
    await waitFor(() =>
      expect(quotes().at(-1)!.lines[1]).toMatchObject({
        size: { width: 4, height: 4, unit: "in" },
        fields: { placement: "chest" },
      })
    );
  });

  it("asks for a choice a line lost, and quotes nothing until then", async () => {
    const { cart, quotes } = mount(<Cart />);
    const emb = addonLine({
      listing: shirt,
      addon: shirt.addons![1]!,
      rateChoices: { Stitches: "5000" },
    })!;
    const { rateChoices: _lost, ...asksAgain } = emb;
    cart.addMany([item(0, 2), asksAgain]);
    expect(
      await screen.findByText("Choose Stitches to see the price.")
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Stitches"), {
      target: { value: "5000" },
    });
    await waitFor(() => expect(quotes()).toHaveLength(1));
    expect(quotes()[0]!.lines[1]!.rateChoices).toEqual({ Stitches: "5000" });
  });

  it("sends the shopper to the listing for a group with none taken", async () => {
    const { cart } = mount(<Cart />, {
      status: 400,
      quote: () => ({
        error: "validation failed",
        code: "ADDON_REQUIRED",
        details: { lines: "choose a Print method" },
      }),
    });
    cart.addMany([item(0, 2)]);
    expect(
      await screen.findByText(/Shirt needs at least one Print method/)
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Choose it" }).getAttribute("href")
    ).toBe("/shop/shirt");
    expect(cart.getSnapshot().lines).toHaveLength(1);
  });
});
