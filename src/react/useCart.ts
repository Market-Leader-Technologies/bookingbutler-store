"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  cartCurrency,
  cartItemCount,
  cartLineKey,
  createQuoter,
  createShippingQuoter,
  EMPTY_CART,
  IDLE_QUOTE,
  IDLE_SHIPPING,
  isAddonLine,
  missingRequiredAddons,
  quoteView,
  shippingOptionsKey,
  singleLineCart,
  TAXED_QUOTE_DEBOUNCE_MS,
  type Address,
  type Cart,
  type CartAction,
  type CartLine,
  type CartResult,
  type CartStore,
  type CheckoutShipping,
  type CurrencyCode,
  type FieldDrafts,
  type LineSize,
  type LineToQuote,
  type MissingAddon,
  type RateChoices,
  type QuoteView,
  type ShippingOption,
  type ShippingOptions,
  type StoreFailure,
} from "@bookingbutler/store";
import { useStoreContext, type CheckoutFeedback } from "./context";

const serverCart = () => EMPTY_CART;
const serverQuote = () => IDLE_QUOTE;
const serverShipping = () => IDLE_SHIPPING;

export interface UseCartResult {
  cart: Cart;
  lines: CartLine[];
  itemCount: number;
  currency: CurrencyCode | undefined;
  isEmpty: boolean;
  add(line: CartLine): CartResult;
  /** An item and its add-ons: all of them go in, or none. */
  addMany(lines: CartLine[]): CartResult;
  setQuantity(index: number, quantity: number): CartResult;
  setSize(index: number, size: LineSize | undefined): CartResult;
  setAnswers(index: number, answers: FieldDrafts): CartResult;
  /** What the line's price asks, chosen again. */
  setRateChoices(index: number, rateChoices: RateChoices): CartResult;
  remove(index: number): CartResult;
  clear(): CartResult;
  dispatch(action: CartAction): CartResult;
  /** The framework-free cart underneath. */
  store: CartStore;
}

/**
 * The shopper's cart. Server-rendered and first-hydrated as empty, then the
 * saved cart, so the markup always matches during hydration.
 */
export function useCart(): UseCartResult {
  const { cart: store } = useStoreContext();
  const cart = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    serverCart
  );
  return useMemo(
    () => ({
      cart,
      lines: cart.lines,
      itemCount: cartItemCount(cart),
      currency: cartCurrency(cart),
      isEmpty: cart.lines.length === 0,
      add: store.add,
      addMany: store.addMany,
      setQuantity: store.setQuantity,
      setSize: store.setSize,
      setAnswers: store.setAnswers,
      setRateChoices: store.setRateChoices,
      remove: store.remove,
      clear: store.clear,
      dispatch: store.dispatch,
      store,
    }),
    [cart, store]
  );
}

export interface CartQuoteResult extends QuoteView {
  refetch: () => void;
}

/**
 * What the cart comes to, as the server prices it (`POST /quote`, no tax):
 * each line's amount, the subtotal, and what is due today when a line is
 * paid by deposit. One request serves every caller on the page; it is asked
 * again after a pause whenever the goods change, the newest answer winning.
 */
export function useCartQuote({
  enabled = true,
}: { enabled?: boolean } = {}): CartQuoteResult {
  const { goodsQuoter: quoter, goodsUsers } = useStoreContext();
  const { cart } = useCart();
  const state = useSyncExternalStore(
    quoter.subscribe,
    quoter.getState,
    serverQuote
  );
  useEffect(() => {
    if (enabled) quoter.update(cart);
  }, [quoter, cart, enabled]);
  useEffect(() => {
    if (!enabled) return;
    goodsUsers.count += 1;
    return () => {
      goodsUsers.count -= 1;
      if (goodsUsers.count === 0) quoter.cancel();
    };
  }, [quoter, goodsUsers, enabled]);
  return {
    ...quoteView(state, cart, undefined, enabled),
    refetch: quoter.refetch,
  };
}

/**
 * The checkout step's quote: the goods with the delivery chosen and
 * `includeTax: true`, giving shipping, tax, the total and what is due today
 * exactly as `POST /checkout` will charge them (when `quote.complete`).
 *
 * Its own request, never shared with `useCartQuote`. Pass `enabled: false`
 * until delivery is chosen — `includeTax` must not be sent before then.
 *
 * Each taxed quote is a calculation on the shop's payment account, with a
 * tighter limit (20 in a burst, then 1 every 5 seconds), so it waits longer
 * after a change (`TAXED_QUOTE_DEBOUNCE_MS`) and never asks twice for the
 * same request: going back to an earlier choice shows its answer again. A
 * 429 keeps the last figures (`held`) and asks again after a few seconds.
 */
export function useCheckoutQuote({
  shipping,
  enabled = true,
}: {
  /** The delivery choice; leave out at a store with no delivery methods. */
  shipping?: CheckoutShipping;
  enabled?: boolean;
}): CartQuoteResult {
  const { client } = useStoreContext();
  const { cart } = useCart();
  const quoter = useMemo(
    () =>
      createQuoter({
        client,
        debounceMs: TAXED_QUOTE_DEBOUNCE_MS,
        reuseAnswers: true,
      }),
    [client]
  );
  const state = useSyncExternalStore(
    quoter.subscribe,
    quoter.getState,
    serverQuote
  );
  const checkout = { shipping, includeTax: true };
  // Every render hands over the current request; the quoter only sends
  // when it differs from the last one.
  useEffect(() => {
    quoter.update(cart, { checkout, enabled });
  });
  useEffect(() => () => quoter.cancel(), [quoter]);
  return {
    ...quoteView(state, cart, checkout, enabled),
    refetch: quoter.refetch,
  };
}

/** An add-on chosen on a listing page, for its quote (a `CartLine` will do). */
export type ListingQuoteAddon = LineToQuote;

/**
 * The price of one line before it is in the cart: a listing's price at the
 * size, quantity and choices made, with the add-ons chosen, as a quote of
 * just those (no tax). `line` is the item (`unitAmountCents` each and
 * `amountCents` for all of them), `addonLines` each add-on's (`parts` those
 * of one priced apart, by line), and `extraLines` the setup fees, all worked
 * out by the server. Nothing is asked while something the price needs (a
 * size, a choice in `ask`) is missing.
 */
export function useListingQuote({
  listingId,
  priceId,
  quantity,
  addons = [],
  enabled = true,
  ...line
}: Omit<LineToQuote, "priceId"> & {
  listingId?: string;
  priceId?: string;
  quantity: number;
  addons?: ListingQuoteAddon[];
  enabled?: boolean;
}): CartQuoteResult & {
  line: QuoteView["lines"][number];
  addonLines: QuoteView["lines"];
} {
  const { client } = useStoreContext();
  const quoter = useMemo(() => createQuoter({ client }), [client]);
  const state = useSyncExternalStore(
    quoter.subscribe,
    quoter.getState,
    serverQuote
  );
  const ready = enabled && Boolean(listingId && priceId);
  const key = JSON.stringify([line, addons]);
  const cart = useMemo(
    () =>
      listingId && priceId
        ? singleLineCart({ ...line, listingId, priceId, quantity }, addons)
        : EMPTY_CART,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [listingId, priceId, quantity, key]
  );
  useEffect(() => {
    quoter.update(cart, { enabled: ready });
  }, [quoter, cart, ready]);
  useEffect(() => () => quoter.cancel(), [quoter]);
  const view = quoteView(state, cart, undefined, ready);
  return {
    ...view,
    line: view.quote ? view.lines[0] : undefined,
    addonLines: view.quote ? view.lines.slice(1) : [],
    refetch: quoter.refetch,
  };
}

export interface ShippingOptionsResult {
  /** The newest answer, kept while a newer one is asked for. */
  data: ShippingOptions | null;
  options: ShippingOption[];
  /** The store has delivery methods (`false`: pickup only, nothing to choose). */
  configured: boolean | undefined;
  loading: boolean;
  /**
   * The options answer the cart and address as they are now (not still
   * being asked for a change). Anything that depends on the delivery
   * choice, like the taxed quote, waits for this.
   */
  current: boolean;
  /** A 429: asked again in a few seconds, the last options kept. */
  retrying: boolean;
  error: string | null;
  failure: StoreFailure | null;
  refetch: () => void;
}

/**
 * The store's delivery options for the cart and an address, asked again as
 * the address is typed (debounced, newest wins). The address goes once it
 * has a postal code; until then only pickup can be offered.
 */
export function useShippingOptions({
  address = {},
  enabled = true,
}: { address?: Address; enabled?: boolean } = {}): ShippingOptionsResult {
  const { client } = useStoreContext();
  const { cart } = useCart();
  const quoter = useMemo(() => createShippingQuoter({ client }), [client]);
  const state = useSyncExternalStore(
    quoter.subscribe,
    quoter.getState,
    serverShipping
  );
  useEffect(() => {
    quoter.update(cart, address, { enabled });
  });
  useEffect(() => () => quoter.cancel(), [quoter]);
  return {
    data: state.options,
    options: state.options?.options ?? [],
    configured: state.options?.configured,
    loading: state.loading,
    current:
      enabled &&
      !state.loading &&
      state.options != null &&
      state.answeredFor === shippingOptionsKey(cart, address),
    retrying: state.retrying,
    error: state.error,
    failure: state.failure,
    refetch: quoter.refetch,
  };
}

/** The refusal the cart and checkout share (set by `useCheckout`). */
export function useCheckoutFeedback(): CheckoutFeedback & {
  set: (patch: Partial<CheckoutFeedback>) => void;
} {
  const { feedback } = useStoreContext();
  const value = useSyncExternalStore(
    feedback.subscribe,
    feedback.get,
    feedback.get
  );
  const set = useCallback(
    (patch: Partial<CheckoutFeedback>) => feedback.set(patch),
    [feedback]
  );
  return { ...value, set };
}

const NOTHING_TO_CHOOSE: MissingAddon[] = [];

/**
 * An `ADDON_REQUIRED` refusal: read the listings in the cart and add each
 * required add-on missing that asks nothing, and so quote again. Returns
 * those only the shopper can choose (one of a group, or a print that asks
 * for its artwork), to send them to the listing's page for. Once per cart,
 * so a listing that changed under it can't loop.
 */
export function useRequiredAddonRepair(
  failure: StoreFailure | null
): MissingAddon[] {
  const { client } = useStoreContext();
  const cart = useCart();
  const tried = useRef<string | null>(null);
  const [toChoose, setToChoose] = useState<MissingAddon[]>(NOTHING_TO_CHOOSE);
  const refused = failure?.kind === "addonRequired";
  useEffect(() => {
    if (!refused) return;
    const key = JSON.stringify(cart.lines.map(cartLineKey));
    if (tried.current === key) return;
    tried.current = key;
    const ids = [
      ...new Set(
        cart.lines.filter((l) => !isAddonLine(l)).map((l) => l.listingId)
      ),
    ];
    void Promise.all(ids.map((id) => client.getListing(id).catch(() => null)))
      .then((listings) => {
        // The cart changed meanwhile: the next refusal is for that one.
        if (tried.current !== key) return;
        const missing = missingRequiredAddons(
          cart.store.getSnapshot().lines,
          listings.filter((l) => l != null)
        );
        setToChoose(missing.toChoose);
        if (missing.lines.length) cart.addMany(missing.lines);
      })
      .catch(() => {});
  }, [refused, cart, client]);
  return refused ? toChoose : NOTHING_TO_CHOOSE;
}

/** Money and numbers in the provider's locale. */
export function useLocale(): string {
  return useStoreContext().locale;
}
