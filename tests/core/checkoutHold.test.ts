import { describe, expect, it } from "vitest";
import {
  createCart,
  createCheckout,
  createStoreClient,
  linesAddedSince,
  type CartLine,
  type CartStorage,
} from "@bookingbutler/store";
import { BASE, line, STORE, stubFetch } from "../helpers";

// Release review of 0.5: a quote request finishes the cart on the server, so
// a save sent while the request is out can be refused (409 CART_ORDERED) and
// must not forget what the shopper added meanwhile.

const contact = { name: "Sam", email: "sam@example.com" };
const memoryStorage = (): CartStorage => {
  const data = new Map<string, string>();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
};
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

describe("a cart held during checkout", () => {
  function setup() {
    let answer: (r: { status: number; body: unknown }) => void = () => {};
    let ordered = false;
    const stub = stubFetch({
      "POST /public/stores/{id}/carts": () => ({
        status: 201,
        body: {
          token: ordered ? "cart-2" : "cart-1",
          status: "open",
          lines: [],
        },
      }),
      // Once the checkout has finished the cart, the server refuses a save.
      "PUT /public/carts/{token}": () =>
        ordered
          ? {
              status: 409,
              body: { error: "this cart was ordered", code: "CART_ORDERED" },
            }
          : { body: { token: "cart-1", status: "open", lines: [] } },
      "POST /public/stores/{id}/checkout": () => {
        ordered = true;
        return new Promise((resolve) => (answer = resolve));
      },
    });
    const client = createStoreClient({
      storeId: STORE,
      baseUrl: BASE,
      fetch: stub.fetch,
    });
    const cart = createCart({
      storeId: STORE,
      client,
      storage: memoryStorage(),
      saveDebounceMs: 0,
    });
    return { cart, client, calls: stub.calls, answer: () => answer };
  }

  it("keeps a line added while a quote request is out, and saves it as the next cart", async () => {
    const { cart, client, calls, answer } = setup();
    cart.add(line());
    await cart.flush();
    expect(cart.token()).toBe("cart-1");
    const pending = createCheckout({ client, cart }).submit(contact);
    await tick();
    cart.add(line({ listingId: "mug", priceId: "price-mug", name: "Mug" }));
    await tick();
    // Nothing went to the finished cart while the request was out.
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(0);
    answer()({ status: 202, body: { outcome: "quote_requested" } });
    await pending;
    expect(cart.getSnapshot().lines.map((l) => l.name)).toEqual(["Mug"]);
    // Released: the mug starts the next stored cart.
    await tick();
    expect(cart.token()).toBe("cart-2");
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(0);
  });

  it("saves what changed meanwhile once an order to pay comes back", async () => {
    const { cart, client, calls, answer } = setup();
    cart.add(line());
    await cart.flush();
    const pending = createCheckout({ client, cart }).submit(contact);
    await tick();
    cart.setQuantity(0, 2);
    await tick();
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(0);
    answer()({
      status: 201,
      body: { token: "o1", checkoutUrl: "https://pay.test/o/o1" },
    });
    await pending;
    await tick();
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(1);
  });

  it("releases on a refused checkout too", async () => {
    const stub = stubFetch({
      "POST /public/stores/{id}/carts": () => ({
        status: 201,
        body: { token: "cart-1", status: "open", lines: [] },
      }),
      "PUT /public/carts/{token}": () => ({
        body: { token: "cart-1", status: "open", lines: [] },
      }),
      "POST /public/stores/{id}/checkout": () => ({
        status: 400,
        body: { error: "nope" },
      }),
    });
    const client = createStoreClient({
      storeId: STORE,
      baseUrl: BASE,
      fetch: stub.fetch,
    });
    const cart = createCart({
      storeId: STORE,
      client,
      storage: memoryStorage(),
      saveDebounceMs: 0,
    });
    cart.add(line());
    await cart.flush();
    await expect(
      createCheckout({ client, cart }).submit(contact)
    ).rejects.toThrow();
    cart.setQuantity(0, 3);
    await tick();
    expect(stub.calls.filter((c) => c.method === "PUT")).toHaveLength(1);
  });

  it("a release given twice does nothing more", async () => {
    const { cart } = setup();
    const a = cart.hold();
    const b = cart.hold();
    a();
    a();
    cart.add(line());
    await tick();
    expect(cart.token()).toBeUndefined();
    b();
    await tick();
    expect(cart.token()).toBe("cart-1");
  });
});

describe("linesAddedSince and uploads", () => {
  const withFile = (quantity: number): CartLine =>
    line({
      quantity,
      form: [
        { fieldKey: "art", type: "file" },
        { fieldKey: "note", type: "string" },
      ],
      answers: {
        art: { uploadToken: "up-1", fileName: "logo.png" },
        note: "Left chest",
      },
    });

  it("asks for the file again on units added to a sent line: the checkout used it", () => {
    const [added] = linesAddedSince(
      { lines: [withFile(1)] },
      { lines: [withFile(3)] }
    );
    expect(added!.quantity).toBe(2);
    expect(added!.answers).toEqual({ note: "Left chest" });
    expect(added!.expiredUploads).toEqual(["art"]);
  });

  it("leaves a line that was never sent as it is", () => {
    const fresh = { ...withFile(1), listingId: "other" };
    expect(linesAddedSince({ lines: [] }, { lines: [fresh] })).toEqual([fresh]);
  });
});
