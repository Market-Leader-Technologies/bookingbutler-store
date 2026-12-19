import type { CartLine, Listing, Quote } from "@bookingbutler/store";

export const STORE = "store-1";
export const BASE = "https://api.test";

export function line(overrides: Partial<CartLine> = {}): CartLine {
  return {
    listingId: "listing-1",
    priceId: "price-1",
    quantity: 1,
    name: "Banner",
    optionLabel: "",
    unitAmountCents: 1500,
    currency: "USD",
    ...overrides,
  };
}

export const bySizeLine = (overrides: Partial<CartLine> = {}) =>
  line({
    listingId: "listing-sz",
    priceId: "price-sz",
    name: "Vinyl banner",
    rate: {
      basis: "area",
      unit: "ft",
      tiers: [{ start: 0, unitAmountCents: 900 }],
    },
    ...overrides,
  });

/** A quote shaped like the server's, for whatever lines were sent. */
export function quoteFor(
  lines: { listingId: string; priceId: string; quantity: number }[],
  extra: Partial<Quote> = {}
): Quote {
  return {
    currency: "USD",
    lines: lines.map((l, i) => ({
      ...l,
      unitAmountCents: 1000 + i,
      amountCents: (1000 + i) * l.quantity,
      dueNowCents: (1000 + i) * l.quantity,
      paymentTiming: "full_at_checkout",
    })),
    subtotalCents: 4242,
    dueNowCents: 4242,
    balanceCents: 0,
    taxCents: 0,
    totalCents: 4242,
    complete: false,
    ...extra,
  };
}

export const listing: Listing = {
  id: "listing-1",
  name: "Banner",
  currency: "USD",
  fromPriceCents: 1500,
  optionNames: ["Size"],
  options: [
    {
      id: "opt-s",
      options: { Size: "Small" },
      prices: [{ id: "price-1", unitAmountCents: 1500, currency: "USD" }],
    },
    {
      id: "opt-l",
      options: { Size: "Large" },
      prices: [{ id: "price-2", unitAmountCents: 2500, currency: "USD" }],
    },
  ],
};

export interface Call {
  method: string;
  url: string;
  path: string;
  body: unknown;
  headers: Record<string, string>;
}

type Handler = (call: Call) => Reply | Promise<Reply>;

/** A JSON answer, or a ready `Response` (a PDF, custom headers). */
type Reply = { status?: number; body?: unknown } | Response;

/**
 * A fetch stand-in routed by "METHOD /path" (the path after /api/v1),
 * recording every call with its parsed JSON body.
 */
export function stubFetch(routes: Record<string, Handler>) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const path = new URL(url).pathname.replace(/^\/api\/v1/, "");
    let body: unknown = undefined;
    if (typeof init?.body === "string") body = JSON.parse(init.body);
    else if (init?.body) body = init.body;
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(
      (init?.headers as Record<string, string> | undefined) ?? {}
    ))
      headers[k.toLowerCase()] = v;
    const call = { method, url, path, body, headers };
    calls.push(call);
    const key = Object.keys(routes).find((k) => {
      const [m, p] = k.split(" ");
      return (
        m === method &&
        new RegExp(`^${p!.replace(/\{[^}]+\}/g, "[^/]+")}$`).test(path)
      );
    });
    if (init?.signal?.aborted)
      throw Object.assign(new Error("aborted"), { name: "AbortError" });
    const res = key
      ? await routes[key]!(call)
      : { status: 404, body: { error: "no route" } };
    if (res instanceof Response) return res;
    return new Response(
      res.body === undefined ? "" : JSON.stringify(res.body),
      {
        status: res.status ?? 200,
        headers: { "Content-Type": "application/json" },
      }
    );
  }) as typeof fetch;
  return { fetch: fetchImpl, calls };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * A shirt in colours and sizes, with two prints of which one must be taken.
 * The screen print asks its artwork, place and inks (the inks answer its
 * price) and costs more on dark shirts; the embroidery asks its stitches.
 */
export const shirt: Listing = {
  id: "shirt",
  name: "Shirt",
  currency: "USD",
  optionNames: ["Shade", "Size"],
  optionDetails: [
    {
      name: "Shade",
      values: [
        { value: "White", colorHex: "#FFFFFF" },
        { value: "Heather" },
        { value: "Navy", colorHex: "#1B2A41" },
      ],
    },
    { name: "Size", values: [{ value: "S" }, { value: "L" }] },
  ],
  options: [
    ["Navy", "L"],
    ["Navy", "S"],
    ["White", "S"],
    ["Heather", "S"],
  ].map(([Shade, Size]) => ({
    id: `${Shade}-${Size}`,
    options: { Shade: Shade!, Size: Size! },
    ...(Shade === "Heather"
      ? { thumbnail: { url: "https://img.test/heather.png" } }
      : {}),
    prices: [
      {
        id: `price-${Shade}-${Size}`,
        currency: "USD" as const,
        unitAmountCents: 1000,
      },
    ],
  })),
  addons: [
    {
      productId: "screen",
      name: "Screen print",
      requiredGroup: "Print method",
      maxSize: { width: 14, height: 18, unit: "in" },
      fields: [
        {
          fieldKey: "artwork",
          name: "Artwork",
          type: "file",
          required: true,
        },
        {
          fieldKey: "placement",
          name: "Placement",
          type: "single_select",
          required: true,
          choices: [
            {
              key: "front",
              label: "Full front",
              maxSize: { width: 12, height: 15, unit: "in" },
              defaultSize: { width: 11, height: 13, unit: "in" },
            },
            {
              key: "chest",
              label: "Left chest",
              maxSize: { width: 5, height: 5, unit: "in" },
              defaultSize: { width: 4, unit: "in" },
            },
          ],
        },
        {
          fieldKey: "inks",
          name: "Inks",
          type: "multi_select",
          rateChoice: "Ink colours",
          attribute: "Ink",
          choices: [
            {
              key: "cardinal",
              label: "Cardinal",
              colorHex: "#8C1515",
              code: "PMS 186 C",
            },
            { key: "gold", label: "Gold", colorHex: "#C99700" },
          ],
        },
      ],
      prices: [
        {
          id: "price-screen",
          kind: "addon",
          currency: "USD",
          unitAmountCents: 0,
          fromCents: 200,
          ask: ["Ink colours"],
          rate: {
            basis: "quantity",
            tiers: [{ start: 1 }],
            columns: {
              axes: [
                {
                  name: "Shade",
                  groups: [{ name: "Darks", values: ["Navy", "Black"] }],
                },
                { name: "Ink colours" },
              ],
              values: [
                { at: ["Darks", "1"] },
                { at: ["Darks", "2"] },
                { at: ["*", "1"] },
                { at: ["*", "2"] },
              ],
            },
            extras: [
              {
                name: "Metallic ink",
                attribute: "Ink",
                values: ["Gold"],
                unitAmountCents: 50,
              },
            ],
          },
        },
      ],
    },
    {
      productId: "embroidery",
      name: "Embroidery",
      requiredGroup: "Print method",
      prices: [
        {
          id: "price-emb",
          kind: "addon",
          currency: "USD",
          unitAmountCents: 0,
          fromCents: 400,
          ask: ["Stitches"],
          rate: {
            basis: "quantity",
            tiers: [{ start: 1 }],
            columns: {
              axes: [{ name: "Stitches" }],
              values: [{ at: ["5000"] }, { at: ["*"] }],
            },
          },
        },
      ],
    },
  ],
};
