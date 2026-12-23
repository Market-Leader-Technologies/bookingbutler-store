import {
  checkoutRequest,
  linesAddedSince,
  type CheckoutContact,
  type CheckoutShipping,
} from "./cart";
import {
  isQuoteRequested,
  type RequestOptions,
  type StoreClient,
} from "./client";
import type { CartStore } from "./createCart";
import { CART_ORDERED, HTTP, isStoreApiError } from "./errors";
import type { Address, CheckoutResult, Order } from "./types";

/** The shape of an email checkout accepts; the server checks it again. */
export const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const EMPTY_ADDRESS: Address = Object.freeze({
  street1: "",
  street2: "",
  city: "",
  state: "",
  postalCode: "",
  country: "",
});

/** A delivery needs the street, the city, and a state or postal code. */
export const addressIncomplete = (address: Address): boolean =>
  !address.street1?.trim() ||
  !address.city?.trim() ||
  !(address.state?.trim() || address.postalCode?.trim());

export interface CreateCheckoutOptions {
  client: Pick<StoreClient, "checkout">;
  cart: Pick<
    CartStore,
    "flush" | "token" | "getSnapshot" | "discard" | "addMany"
  > &
    // Optional so a cart written before 0.5 still fits; `createCart`'s has it.
    Partial<Pick<CartStore, "hold">>;
}

export interface CheckoutController {
  /**
   * Sends the cart to checkout and settles the cart with the answer. Returns
   * an order to pay (go to its `checkoutUrl`) or a quote request (show a
   * confirmation): narrow with `isQuoteRequested`. Throws what the checkout
   * refused (`classifyError` it); a 409 `CART_ORDERED` has forgotten the
   * cart already.
   */
  submit(
    contact: CheckoutContact,
    shipping?: CheckoutShipping,
    options?: RequestOptions
  ): Promise<CheckoutResult>;
}

/**
 * The checkout's submission, for any page (`useCheckout` uses it): the
 * validation and the form are yours, the rules are here.
 *
 * - The stored cart is saved first, and the order tied to it (`cartToken`).
 * - The lines sent are ids and quantities, never amounts.
 * - An order leaves the cart as it is: the server empties the stored cart
 *   once it is paid. Without a stored cart the server can't close an earlier
 *   checkout, so an unchanged cart sent again gets the same order back
 *   rather than risk being paid for twice.
 * - A quote request finishes the cart: it is forgotten, and anything the
 *   shopper added while it was out (`linesAddedSince`) starts the next cart.
 * - 409 `CART_ORDERED`: the cart was ordered elsewhere; it is forgotten.
 */
export function createCheckout({
  client,
  cart,
}: CreateCheckoutOptions): CheckoutController {
  let last: { key: string; order: Order } | null = null;
  return {
    async submit(contact, shipping, options) {
      await cart.flush().catch(() => {});
      const cartToken = cart.token();
      const sent = cart.getSnapshot();
      const body = checkoutRequest(sent, contact, shipping, { cartToken });
      const key = JSON.stringify(body);
      if (!cartToken && last?.key === key && last.order.checkoutUrl)
        return last.order;
      // No save while the request is out: one could reach the cart the
      // checkout finishes, be refused and forget what was added meanwhile.
      const release = cart.hold?.();
      try {
        let result: CheckoutResult;
        try {
          result = await client.checkout(body, options);
        } catch (err) {
          if (
            isStoreApiError(err) &&
            err.status === HTTP.CONFLICT &&
            err.code === CART_ORDERED
          )
            cart.discard();
          throw err;
        }
        if (isQuoteRequested(result)) {
          last = null;
          const added = linesAddedSince(sent, cart.getSnapshot());
          cart.discard();
          if (added.length) cart.addMany(added);
          return result;
        }
        last = !cartToken && result.checkoutUrl ? { key, order: result } : null;
        return result;
      } finally {
        // Saves what changed meanwhile: on a quote request, the next cart.
        release?.();
      }
    },
  };
}
