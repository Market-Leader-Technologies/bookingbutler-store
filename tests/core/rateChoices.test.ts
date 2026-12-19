import { describe, expect, it, vi } from "vitest";
import {
  addonLine,
  applyCartAction,
  cartFromStored,
  checkoutLines,
  choiceExtraText,
  completeLine,
  createCart,
  defaultRateChoices,
  EMPTY_CART,
  lineFromListing,
  missingRequiredAddons,
  optionPickers,
  optionValues,
  pricingExtrasText,
  quotedAmounts,
  quotedPartLabel,
  quotedParts,
  quoteExtraLines,
  quoteRequest,
  rateChoicesFor,
  sameLine,
  sanitizeCart,
  sizeQuestion,
  type Cart,
  type CartLine,
  type Price,
  type QuoteLine,
} from "@bookingbutler/store";
import { line, shirt, STORE } from "../helpers";

const screenPrint = shirt.addons![0]!;
const embroidery = shirt.addons![1]!;
const art = { uploadToken: "u-1", fileName: "crest.png" };

const item = (i = 0, quantity = 6) =>
  lineFromListing({
    listing: shirt,
    option: shirt.options![i]!,
    price: shirt.options![i]!.prices![0]!,
    quantity,
  })!;
const print = (answers: CartLine["answers"], size?: CartLine["size"]) =>
  addonLine({
    listing: shirt,
    addon: screenPrint,
    ...(answers ? { answers } : {}),
    ...(size ? { size } : {}),
  })!;
const front = print({ artwork: art, placement: "front", inks: ["gold"] });
const chest = print({
  artwork: art,
  placement: "chest",
  inks: ["cardinal", "gold"],
});
const cartOf = (...lines: CartLine[]): Cart =>
  applyCartAction(EMPTY_CART, { type: "addMany", lines }).cart;

describe("what a price asks", () => {
  const price: Price = {
    ask: ["Ink colours", "Shade"],
    rate: {
      basis: "quantity",
      tiers: [],
      columns: {
        axes: [
          {
            name: "Shade",
            groups: [{ name: "Darks", values: ["Navy", "Black"] }],
          },
          { name: "Ink colours" },
        ],
        values: [
          { at: ["*", "1"] },
          { at: ["Darks", "2"] },
          { at: ["White", "2"] },
        ],
      },
    },
  } as Price;

  it("is only what `ask` names, with groups as their values and `*` as other", () => {
    expect(rateChoicesFor(price)).toEqual([
      { name: "Ink colours", values: ["1", "2"], other: false },
      { name: "Shade", values: ["Navy", "Black", "White"], other: true },
    ]);
    const { ask: _ask, ...unasked } = price;
    expect(rateChoicesFor(unasked)).toEqual([]);
  });

  it("starts at the first combination that has a price and no `*`", () => {
    expect(defaultRateChoices(price)).toEqual({
      "Ink colours": "2",
      Shade: "Navy",
    });
  });

  it("leaves a name that a question answers to the form", () => {
    const p = screenPrint.prices![0]!;
    expect(rateChoicesFor(p, screenPrint.fields)).toEqual([]);
    expect(front.form!.find((f) => f.fieldKey === "inks")!.required).toBe(true);
  });

  it("needs a picker's choice before an add-on is a line", () => {
    expect(addonLine({ listing: shirt, addon: embroidery })).toBeUndefined();
    expect(
      addonLine({
        listing: shirt,
        addon: embroidery,
        rateChoices: { Stitches: "7200", Shade: "Navy" },
      })!.rateChoices
    ).toEqual({ Stitches: "7200" });
  });

  it("tells lines apart by choices, whatever their order", () => {
    const a = line({ rateChoices: { A: "1", B: "2" } });
    expect(sameLine(a, line({ rateChoices: { B: "2", A: "1" } }))).toBe(true);
    expect(sameLine(a, line({ rateChoices: { A: "1" } }))).toBe(false);
  });

  it("shows what a choice costs extra, and what a quote charged", () => {
    const p = screenPrint.prices![0]!;
    const inks = screenPrint.fields![2]!;
    expect(choiceExtraText(p, inks, "Gold")).toBe("+$0.50");
    expect(choiceExtraText(p, inks, "Cardinal")).toBeUndefined();
    // By the question's attribute, whatever the case; none without one.
    expect(choiceExtraText(p, { ...inks, attribute: "INK" }, "gold")).toBe(
      "+$0.50"
    );
    expect(
      choiceExtraText(p, { ...inks, attribute: "Thread" }, "Gold")
    ).toBeUndefined();
    const { attribute: _none, ...own } = inks;
    expect(choiceExtraText(p, own, "Gold")).toBeUndefined();
    // An extra for a value the question doesn't offer still applies.
    const wider = {
      ...p,
      rate: {
        ...p.rate!,
        extras: [{ ...p.rate!.extras![0]!, values: ["Silver", "Gold"] }],
      },
    };
    expect(choiceExtraText(wider, inks, "Gold")).toBe("+$0.50");
    expect(
      pricingExtrasText(
        { extras: [{ name: "Metallic ink", count: 2, unitAmountCents: 50 }] },
        "USD"
      )
    ).toBe("2 × Metallic ink +$0.50");
  });
});

describe("what a quote is sent", () => {
  it("has the answers that can change a price, and not the rest", () => {
    const body = quoteRequest(cartOf(item(), front))!;
    expect(body.lines[1]!.fields).toEqual({
      placement: "front",
      inks: ["gold"],
    });
    expect(checkoutLines(cartOf(item(), front))[1]!.fields).toMatchObject({
      artwork: "u-1",
    });
  });

  it("waits for a question the price is asked by", () => {
    const blank = print({ artwork: art, placement: "front" });
    expect(quoteRequest(cartOf(item(), blank))).toBeUndefined();
  });

  it("waits for a choice", () => {
    expect(
      quoteRequest({ lines: [line({ ask: ["Ink colours"] })] })
    ).toBeUndefined();
  });
});

describe("an add-on charged apart", () => {
  const cart = cartOf(item(0, 14), item(2, 10), front, chest);
  const sent = quoteRequest(cart)!.lines;
  const q = (over: Partial<QuoteLine>): QuoteLine =>
    ({ listingId: "shirt", priceId: "price-screen", ...over }) as QuoteLine;
  const shade = (value: string) => ({
    choices: [
      { axis: "Shade", value },
      { axis: "Ink colours", value: "1" },
    ],
  });
  const part = (
    name: string,
    quantity: number,
    value: string,
    amountCents: number,
    addedFor?: number
  ) =>
    q({
      kind: "addon",
      name,
      quantity,
      amountCents,
      pricing: shade(value),
      ...(addedFor === undefined ? {} : { addedFor }),
    });
  // The second print's rest comes first: only `addedFor` says whose it is.
  const lines = [
    q({ kind: "item", quantity: 14, amountCents: 14000 }),
    q({ kind: "item", quantity: 10, amountCents: 10000 }),
    part("a", 14, "Darks", 3500),
    part("b", 14, "Darks", 4200),
    part("b2", 10, "*", 2500, 3),
    part("a2", 10, "*", 2000, 2),
    q({
      kind: "setup",
      name: "Screen print setup",
      amountCents: 2500,
      addedFor: 2,
    }),
  ];

  it("gives each print its own parts, though they share a price", () => {
    const parts = quotedParts(sent, lines, cart.lines);
    expect(parts.map((p) => p.map((l) => l.name))).toEqual([
      [],
      [],
      ["a", "a2"],
      ["b", "b2"],
    ]);
    expect(parts[2]!.map((p) => quotedPartLabel(p, parts[2]!))).toEqual([
      "Darks",
      "the rest",
    ]);
  });

  it("adds a print's parts up for its row, and no setup fee", () => {
    expect(quotedAmounts(sent, lines, cart.lines)).toEqual([
      14000, 10000, 5500, 6700,
    ]);
  });

  it("leaves a print's amount unknown when a part has none", () => {
    const { amountCents: _none, ...unpriced } = lines[5]!;
    const some = lines.map((l, i) => (i === 5 ? unpriced : l));
    expect(quotedAmounts(sent, some, cart.lines)[2]).toBeUndefined();
  });

  it("reads 0 as the first line", () => {
    const first = cartOf(front, item(0, 14), item(2, 10));
    const asked = quoteRequest(first)!.lines;
    const answer = [
      part("a", 14, "Darks", 3500),
      lines[0]!,
      lines[1]!,
      part("a2", 10, "*", 2000, 0),
    ];
    expect(quotedAmounts(asked, answer, first.lines)).toEqual([
      5500, 14000, 10000,
    ]);
  });

  it("leaves only fees in the extra rows", () => {
    expect(quoteExtraLines({ lines }, 4).map((l) => l.name)).toEqual([
      "Screen print setup",
    ]);
  });

  it("has no parts for a cart that changed since", () => {
    const changed = applyCartAction(cart, {
      type: "setQuantity",
      index: 0,
      quantity: 3,
    }).cart;
    expect(quotedParts(sent, lines, changed.lines)).toEqual([[], [], [], []]);
    expect(quotedAmounts(sent, lines, changed.lines)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });
});

describe("a listing's options", () => {
  it("come in the order the listing gives, with what it leaves out after", () => {
    expect(
      optionValues(shirt.optionNames!, shirt.options!, shirt.optionDetails)
    ).toEqual({ Shade: ["White", "Heather", "Navy"], Size: ["S", "L"] });
    expect(optionValues(shirt.optionNames!, shirt.options!).Size).toEqual([
      "L",
      "S",
    ]);
  });

  it("are swatches by their colours, not by their name", () => {
    const [shade, size] = optionPickers(shirt);
    expect(shade).toMatchObject({
      name: "Shade",
      swatches: true,
      values: [
        { value: "White", colorHex: "#FFFFFF" },
        { value: "Heather", imageUrl: "https://img.test/heather.png" },
        { value: "Navy", colorHex: "#1B2A41" },
      ],
    });
    expect(size!.swatches).toBe(false);
  });
});

describe("a size that has to fit", () => {
  const ask = (
    placement: string,
    draft?: Parameters<typeof sizeQuestion>[0]["draft"]
  ) =>
    sizeQuestion({
      name: "Screen print",
      maxSize: screenPrint.maxSize!,
      form: screenPrint.fields!,
      answers: { placement },
      ...(draft ? { draft } : {}),
    });

  it("asks width and height and starts at the place's size", () => {
    const q = ask("front");
    expect(q).toMatchObject({
      offered: true,
      required: false,
      sides: ["width", "height"],
      check: { ok: true, size: { width: 11, height: 13, unit: "in" } },
    });
    expect(q.roomText).toBe(
      "Up to 14 × 18 in (Screen print), 12 × 15 in (Full front)"
    );
  });

  it("doesn't send a start that leaves a side out, until it is filled in", () => {
    const q = ask("chest");
    expect(q.draft.width).toBe("4");
    expect(q.check).toEqual({ ok: true, size: undefined });
    expect(ask("chest", q.draft).check).toMatchObject({
      ok: false,
      field: "height",
    });
  });

  it("is dropped from a line whose new place has no limit", () => {
    const { maxSize: _max, ...noLimit } = front;
    const cart = cartOf(item(), {
      ...noLimit,
      size: { width: 3, height: 3, unit: "in" },
    });
    const next = applyCartAction(cart, {
      type: "setAnswers",
      index: 1,
      answers: { inks: ["gold"] },
    }).cart;
    expect(next.lines[1]!.size).toBeUndefined();
  });
});

describe("missing required add-ons", () => {
  it("reports a group without picking one", () => {
    const missing = missingRequiredAddons([item()], [shirt]);
    expect(missing.lines).toEqual([]);
    expect(missing.toChoose).toEqual([
      { listing: shirt, group: "Print method", addons: shirt.addons },
    ]);
    expect(missingRequiredAddons([item(), front], [shirt]).toChoose).toEqual(
      []
    );
  });

  it("sends the shopper to a required print's questions", () => {
    const { requiredGroup: _g, ...alone } = screenPrint;
    const listing = { ...shirt, addons: [{ ...alone, required: true }] };
    const missing = missingRequiredAddons([item()], [listing]);
    expect(missing.lines).toEqual([]);
    expect(missing.toChoose).toEqual([
      { listing, addons: [listing.addons[0]] },
    ]);
  });
});

describe("two prints", () => {
  it("are two lines, and merge with quantity 1 when made alike", () => {
    const cart = cartOf(item(), front, chest);
    expect(cart.lines).toHaveLength(3);
    const merged = applyCartAction(cart, {
      type: "setAnswers",
      index: 2,
      answers: front.answers!,
    }).cart;
    expect(merged.lines).toHaveLength(2);
    expect(merged.lines[1]!.quantity).toBe(1);
  });

  it("are matched to a stored cart by their answers", () => {
    const local = cartOf(item(), front, chest);
    const uploads = [{ uploadToken: "u-1", fileName: "crest.png" }];
    const sent = checkoutLines(local);
    const next = cartFromStored(
      local,
      // The server's order is the other way about.
      [sent[0]!, sent[2]!, sent[1]!].map((l) => ({
        ...l,
        name: "x",
        available: true,
        uploads: l.fields ? uploads : [],
      }))
    );
    expect(next.lines[1]!.answers!.placement).toBe("chest");
    expect(next.lines[2]!.answers!.placement).toBe("front");
  });
});

describe("a saved cart in the old shape", () => {
  const old = {
    ...line({ listingId: "shirt", priceId: "price-emb", kind: "addon" }),
    rateColumn: "5000",
    rate: {
      basis: "quantity",
      tiers: [{ start: 1 }],
      columns: { by: "Stitches", values: [{ value: "5000" }] },
    },
  };

  it("loses its column and asks again", () => {
    const cart = sanitizeCart({ lines: [item(), old] });
    expect(cart.lines[1]).not.toHaveProperty("rateColumn");
    expect(cart.lines[1]!.rate).not.toHaveProperty("columns");
    expect(cart.lines[1]!.incomplete).toBe(true);
    const whole = completeLine(cart.lines[1]!, shirt);
    expect(whole).toMatchObject({ kind: "addon", ask: ["Stitches"] });
    expect(whole.incomplete).toBeUndefined();
    expect(quoteRequest({ lines: [item(), whole] })).toBeUndefined();
  });

  it("is filled in from its listing, once", async () => {
    const getListing = vi.fn(async () => shirt);
    const data = JSON.stringify({ lines: [item(), old] });
    const never = () => new Promise<never>(() => {});
    const cart = createCart({
      storeId: STORE,
      storage: {
        getItem: () => data,
        setItem: () => {},
        removeItem: () => {},
      },
      client: {
        getListing,
        createCart: never,
        getCart: never,
        saveCart: never,
      },
    });
    cart.subscribe(() => {});
    await vi.waitFor(() =>
      expect(cart.getSnapshot().lines[1]!.ask).toEqual(["Stitches"])
    );
    expect(getListing).toHaveBeenCalledTimes(1);
  });
});
