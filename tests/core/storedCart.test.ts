import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cartFromStored,
  createCart,
  createStoreClient,
  EMPTY_CART,
  type CartStorage,
  type StoredCart,
} from "@bookingbutler/store";
import { BASE, line, STORE, stubFetch, type Call } from "../helpers";

const memoryStorage = () => {
  const data = new Map<string, string>();
  const storage: CartStorage & { data: Map<string, string> } = {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
  return storage;
};

const stored = (
  lines: StoredCart["lines"] = [],
  extra: Partial<StoredCart> = {}
): StoredCart => ({
  token: "tok-1",
  storeId: STORE,
  status: "open",
  updatedAt: "2026-12-14T00:00:00Z",
  lines,
  ...extra,
});

type Reply = { status?: number; body?: unknown };

function setup(
  routes: Partial<Record<"create" | "get" | "save", (c: Call) => Reply>> = {},
  storage: CartStorage | null = memoryStorage()
) {
  const stub = stubFetch({
    "POST /public/stores/{id}/carts": (c) =>
      routes.create?.(c) ?? {
        status: 201,
        body: stored((c.body as { lines: [] }).lines),
      },
    "GET /public/carts/{token}": (c) => routes.get?.(c) ?? { body: stored() },
    "PUT /public/carts/{token}": (c) =>
      routes.save?.(c) ?? { body: stored((c.body as { lines: [] }).lines) },
  });
  const client = createStoreClient({
    storeId: STORE,
    baseUrl: BASE,
    fetch: stub.fetch,
  });
  const cart = createCart({ storeId: STORE, storage, client });
  const of = (method: string) =>
    stub.calls.filter((c) => c.method === method && c.path.includes("/carts"));
  return { cart, calls: stub.calls, of, storage };
}

describe("stored cart", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("starts the server cart on the first add, then saves every line after each change", async () => {
    const { cart, of, storage } = setup();
    cart.add(line({ quantity: 2 }));
    expect(of("POST")).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(500);
    expect(of("POST")).toHaveLength(1);
    expect(of("POST")[0]!.body).toEqual({
      lines: [{ listingId: "listing-1", priceId: "price-1", quantity: 2 }],
    });
    expect(cart.token()).toBe("tok-1");
    expect(
      JSON.parse(
        (storage as ReturnType<typeof memoryStorage>).data.get(cart.storageKey)!
      )
    ).toMatchObject({ token: "tok-1", lines: [{ quantity: 2 }] });

    cart.setQuantity(0, 3);
    cart.add(line({ listingId: "listing-2", priceId: "p2" }));
    await vi.advanceTimersByTimeAsync(500);
    expect(of("PUT")).toHaveLength(1);
    expect(of("PUT")[0]!.path).toBe("/public/carts/tok-1");
    expect((of("PUT")[0]!.body as { lines: unknown[] }).lines).toHaveLength(2);
  });

  it("sends one save at a time, then the latest state", async () => {
    let release: () => void = () => {};
    const sent: number[] = [];
    const cart = createCart({
      storeId: STORE,
      storage: memoryStorage(),
      client: {
        createCart: async () => stored([], { token: "t" }),
        getCart: async () => stored(),
        saveCart: async (_token, body) => {
          sent.push(body.lines![0]!.quantity);
          if (sent.length === 1) await new Promise<void>((r) => (release = r));
          return stored();
        },
      },
    });
    cart.add(line());
    await cart.flush();
    cart.setQuantity(0, 2);
    await vi.advanceTimersByTimeAsync(500);
    // The first save is open; two more changes wait behind it.
    cart.setQuantity(0, 3);
    await vi.advanceTimersByTimeAsync(500);
    cart.setQuantity(0, 4);
    await vi.advanceTimersByTimeAsync(500);
    expect(sent).toEqual([2]);
    release();
    await vi.advanceTimersByTimeAsync(0);
    await cart.flush();
    expect(sent).toEqual([2, 4]);
  });

  it("does not clear the cart at checkout: reload shows it open, or forgets it once ordered", async () => {
    let status: "open" | "ordered" = "open";
    const { cart } = setup({
      get: () => ({
        body: stored(
          status === "ordered"
            ? []
            : [
                {
                  listingId: "listing-1",
                  priceId: "price-1",
                  quantity: 2,
                  name: "Banner (new name)",
                  options: { Size: "Small" },
                  available: true,
                  uploads: [],
                },
              ],
          { status }
        ),
      }),
    });
    cart.add(line({ quantity: 2 }));
    await cart.flush();
    await cart.reload();
    expect(cart.getSnapshot().lines[0]).toMatchObject({
      name: "Banner (new name)",
      optionLabel: "Size: Small",
      quantity: 2,
    });

    status = "ordered";
    await cart.reload();
    expect(cart.getSnapshot()).toEqual(EMPTY_CART);
    expect(cart.token()).toBeUndefined();
  });

  it("the server's lines win, and a line it no longer sells is marked", async () => {
    const { cart } = setup({
      get: () => ({
        body: stored([
          {
            listingId: "listing-1",
            priceId: "price-1",
            quantity: 7,
            name: "Banner",
            available: false,
            uploads: [],
          },
        ]),
      }),
    });
    cart.add(line({ quantity: 2 }));
    cart.add(line({ listingId: "gone", priceId: "x" }));
    await cart.flush();
    await cart.reload();
    expect(cart.getSnapshot().lines).toHaveLength(1);
    expect(cart.getSnapshot().lines[0]).toMatchObject({
      quantity: 7,
      unavailable: true,
    });
  });

  it("a 404 forgets the token, keeps the lines, and starts a new cart on the next change", async () => {
    let saves = 0;
    const { cart, of } = setup({
      save: () =>
        ++saves === 1
          ? { status: 404, body: { error: "not found" } }
          : { body: stored() },
      create: (c) => ({
        status: 201,
        body: stored((c.body as { lines: [] }).lines, {
          token: of("POST").length > 1 ? "tok-2" : "tok-1",
        }),
      }),
    });
    cart.add(line());
    await cart.flush();
    cart.setQuantity(0, 2);
    await cart.flush();
    expect(cart.token()).toBeUndefined();
    expect(cart.getSnapshot().lines).toHaveLength(1);
    cart.setQuantity(0, 3);
    await cart.flush();
    expect(of("POST")).toHaveLength(2);
    expect(cart.token()).toBe("tok-2");
  });

  it("a 409 CART_ORDERED forgets the token and the lines", async () => {
    const { cart } = setup({
      save: () => ({
        status: 409,
        body: { error: "cart was ordered", code: "CART_ORDERED" },
      }),
    });
    cart.add(line());
    await cart.flush();
    cart.setQuantity(0, 2);
    await cart.flush();
    expect(cart.token()).toBeUndefined();
    expect(cart.getSnapshot().lines).toHaveLength(0);
  });

  it("a 429 waits a few seconds, then sends the latest state once, and keeps the cart", async () => {
    let saves = 0;
    const { cart, of } = setup({
      save: (c) =>
        ++saves === 1
          ? {
              status: 429,
              body: { error: "rate limit exceeded", message: "Too many" },
            }
          : { body: stored((c.body as { lines: [] }).lines) },
    });
    cart.add(line());
    await vi.advanceTimersByTimeAsync(500);
    cart.setQuantity(0, 2);
    await vi.advanceTimersByTimeAsync(500);
    expect(of("PUT")).toHaveLength(1);
    cart.setQuantity(0, 3);
    await vi.advanceTimersByTimeAsync(1000);
    // Held back by the 429.
    expect(of("PUT")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(4500);
    expect(of("PUT")).toHaveLength(2);
    expect(of("PUT")[1]!.body).toEqual({
      lines: [{ listingId: "listing-1", priceId: "price-1", quantity: 3 }],
    });
    expect(cart.getSnapshot().lines[0]!.quantity).toBe(3);
  });

  it("clear() saves an empty cart", async () => {
    const { cart, of } = setup();
    cart.add(line());
    await cart.flush();
    cart.clear();
    await cart.flush();
    expect(of("PUT").at(-1)!.body).toEqual({ lines: [] });
    expect(cart.token()).toBe("tok-1");
  });

  it("a change not saved yet survives a reload: the browser's lines win, and are sent", async () => {
    const storage = memoryStorage();
    const two = [
      { listingId: "listing-1", priceId: "price-1", quantity: 1 },
      { listingId: "listing-2", priceId: "p2", quantity: 1 },
    ];
    // The server holds the cart as it was before the last change.
    const { cart: first } = setup(
      {
        get: () => ({
          body: stored([
            {
              listingId: "listing-1",
              priceId: "price-1",
              quantity: 1,
              name: "Banner",
              available: true,
              uploads: [],
            },
          ]),
        }),
      },
      storage
    );
    first.add(line());
    await first.flush();
    first.add(line({ listingId: "listing-2", priceId: "p2" }));
    // The page reloads before the save goes out.
    const { cart, of } = setup(
      {
        get: () => ({
          body: stored([
            {
              listingId: "listing-1",
              priceId: "price-1",
              quantity: 1,
              name: "Banner",
              available: true,
              uploads: [],
            },
          ]),
        }),
      },
      storage
    );
    await cart.reload();
    expect(cart.getSnapshot().lines).toHaveLength(2);
    await cart.flush();
    expect(of("PUT").at(-1)!.body).toEqual({ lines: two });

    // Once saved, the server's lines win again.
    const { cart: later } = setup(
      {
        get: () => ({
          body: stored([
            {
              listingId: "listing-1",
              priceId: "price-1",
              quantity: 5,
              name: "Banner",
              available: true,
              uploads: [],
            },
          ]),
        }),
      },
      storage
    );
    await later.reload();
    expect(later.getSnapshot().lines).toEqual([
      expect.objectContaining({ quantity: 5 }),
    ]);
  });

  it("a first add the server never got is started on the next load", async () => {
    const storage = memoryStorage();
    const { cart: first, of: firstCalls } = setup({}, storage);
    first.add(line({ quantity: 2 }));
    expect(firstCalls("POST")).toHaveLength(0);
    // The page reloads before the cart is started.
    const { cart, of } = setup({}, storage);
    await cart.reload();
    await cart.flush();
    expect(of("POST")).toHaveLength(1);
    expect(of("POST")[0]!.body).toEqual({
      lines: [{ listingId: "listing-1", priceId: "price-1", quantity: 2 }],
    });
    expect(cart.token()).toBe("tok-1");
  });

  it("a cart ordered meanwhile is still forgotten, even with a change not saved", async () => {
    const storage = memoryStorage();
    const { cart: first } = setup({}, storage);
    first.add(line());
    await first.flush();
    first.setQuantity(0, 2);
    const { cart, of } = setup(
      { get: () => ({ body: stored([], { status: "ordered" }) }) },
      storage
    );
    await cart.reload();
    expect(cart.getSnapshot()).toEqual(EMPTY_CART);
    expect(cart.token()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1000);
    expect(of("PUT")).toHaveLength(0);
  });

  it("without storage the cart stays in memory and the server is never asked", async () => {
    const { cart, calls } = setup({}, null);
    cart.add(line());
    await vi.advanceTimersByTimeAsync(2000);
    await cart.reload();
    expect(calls).toHaveLength(0);
    expect(cart.getSnapshot().lines).toHaveLength(1);
    expect(cart.token()).toBeUndefined();
  });
});

describe("cartFromStored", () => {
  const form = [
    { fieldKey: "logo", name: "Logo", type: "file" as const },
    { fieldKey: "note", name: "Note", type: "string" as const },
  ];

  it("names uploads by the server's file name and asks again for one it no longer lists", () => {
    const local = {
      lines: [
        line({
          form,
          answers: {
            logo: { uploadToken: "u-1", fileName: "logo.png" },
            note: "Hi",
          },
        }),
        line({
          priceId: "price-2",
          form,
          answers: { logo: { uploadToken: "u-old", fileName: "old.png" } },
        }),
      ],
    };
    const next = cartFromStored(local, [
      {
        listingId: "listing-1",
        priceId: "price-1",
        quantity: 1,
        name: "Banner",
        available: true,
        fields: { logo: "u-1", note: "Hi" },
        uploads: [
          {
            uploadToken: "u-1",
            fileName: "logo-final.png",
            expiresAt: "2026-12-15T00:00:00Z",
          },
        ],
      },
      {
        listingId: "listing-1",
        priceId: "price-2",
        quantity: 1,
        name: "Banner",
        available: true,
        fields: { logo: "u-old" },
        uploads: [],
      },
    ]);
    expect(next.lines[0]!.answers).toEqual({
      logo: {
        uploadToken: "u-1",
        fileName: "logo-final.png",
        expiresAt: "2026-12-15T00:00:00Z",
      },
      note: "Hi",
    });
    expect(next.lines[0]!.expiredUploads).toBeUndefined();
    expect(next.lines[1]!.answers).toBeUndefined();
    expect(next.lines[1]!.expiredUploads).toEqual(["logo"]);
  });

  it("keeps a line this browser never drew with its saved answers", () => {
    const next = cartFromStored(EMPTY_CART, [
      {
        listingId: "listing-9",
        priceId: "p9",
        quantity: 3,
        rateChoices: { "Ink colours": "2" },
        name: "Tee",
        options: { Colour: "Red" },
        available: true,
        fields: { note: "hello" },
        uploads: [],
      },
    ]);
    expect(next.lines[0]).toMatchObject({
      listingId: "listing-9",
      quantity: 3,
      rateChoices: { "Ink colours": "2" },
      name: "Tee",
      optionLabel: "Colour: Red",
      fields: { note: "hello" },
    });
  });
});
