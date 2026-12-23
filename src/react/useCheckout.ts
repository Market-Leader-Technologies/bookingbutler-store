"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  addressIncomplete,
  cartLineKey,
  cartLineName,
  checkoutRequest,
  classifyError,
  EMAIL_SHAPE,
  EMPTY_ADDRESS,
  isDelivered,
  isQuoteRequested,
  lineNeedsChoice,
  lineNeedsSize,
  redirectToCheckout,
  validateAnswers,
  type Address,
  type CheckoutContact,
  type CheckoutField,
  type CheckoutResult,
  type CheckoutShipping,
  type FieldErrors,
  type Order,
  type QuoteRequested,
  type ShippingOption,
  type StoreFailure,
} from "@bookingbutler/store";
import { useStoreContext } from "./context";
import {
  useCart,
  useCartQuote,
  useCheckoutFeedback,
  useCheckoutQuote,
  useRequiredAddonRepair,
  useShippingOptions,
  type CartQuoteResult,
  type ShippingOptionsResult,
} from "./useCart";

export interface UseCheckoutOptions {
  /**
   * Called with the pay page's URL instead of redirecting (analytics first,
   * or a custom transition). Redirect yourself with `redirectToCheckout`.
   */
  onCheckout?: (checkoutUrl: string, order: Order) => void;
  /**
   * Called when the checkout asked the shop for a quote instead of making
   * an order (a 202): nothing is charged and there is no pay page. The cart
   * is cleared already; `quoteRequested` holds the request too, for a
   * confirmation (`<QuoteRequestConfirmation>`).
   */
  onQuoteRequested?: (request: QuoteRequested) => void;
  initialContact?: Partial<CheckoutContact>;
}

type ContactDraft = Required<CheckoutContact>;

export interface UseCheckoutResult {
  contact: ContactDraft;
  setContact(field: keyof CheckoutContact, value: string): void;
  address: Address;
  setAddress(field: keyof Address, value: string): void;
  shipping: ShippingOptionsResult;
  /** The options to choose from (empty at a store with no delivery). */
  options: ShippingOption[];
  /** The chosen option; a single option is chosen by itself. */
  chosen: ShippingOption | undefined;
  chooseMethod(methodId: string): void;
  /** The chosen option brings the order to an address. */
  delivered: boolean;
  /** Delivery is chosen (and addressed, for a delivery): the total can be worked out. */
  deliveryReady: boolean;
  /** The last ask for the options failed; checkout waits for a retry. */
  shippingFailed: boolean;
  /** The delivery as checkout and the taxed quote send it. */
  deliveryChoice: CheckoutShipping | undefined;
  /** The cart's goods-only quote (shared with the cart). */
  goods: CartQuoteResult;
  /** The checkout step's quote: shipping, tax, total, due today. */
  taxed: CartQuoteResult;
  /**
   * The server says a checkout of this cart asks the shop for a quote and
   * orders nothing (`quote.quoteRequest`): say "Request a quote", show no
   * payment step and no "due today". False until a quote has answered.
   */
  quoteRequest: boolean;
  /**
   * The quote request the last submit made (a 202), until the form is used
   * again: show a confirmation in place of the form. The cart is empty.
   */
  quoteRequested: QuoteRequested | null;
  /** Leave the confirmation for the form (lines kept from during the request). */
  dismissQuoteRequested(): void;
  sizesMissing: boolean;
  /** A line's price asks something not chosen yet ("Ink colours"). */
  choicesMissing: boolean;
  /** A line's question that can change its price has no answer: no total yet. */
  answersMissing: boolean;
  /** What to say beside a field, after a submit or a refusal. */
  fieldError(field: CheckoutField): string | undefined;
  /** Hand to a field's `ref`, so a refusal can focus it. */
  fieldRef(field: CheckoutField): (el: HTMLElement | null) => void;
  failure: StoreFailure | null;
  /** A refusal that names no field or line, to say near the button. */
  generalFailure: StoreFailure | null;
  /** The store has closed (from any quote or the checkout). */
  closed: StoreFailure | undefined;
  /** Answers that need fixing, by cart line key. */
  lineErrors: Record<string, FieldErrors>;
  submitting: boolean;
  canSubmit: boolean;
  /**
   * Validates, makes the order and goes to the pay page. The cart stays as
   * it is: the server empties the stored cart once the order is placed, and
   * the cart reads that back when the shopper returns. A quote request
   * (202) goes nowhere: the cart is cleared and `quoteRequested` set.
   */
  submit(): Promise<CheckoutResult | undefined>;
}

/**
 * The checkout form's state and rules, for `<Checkout>` or a page of your
 * own. The figures are the server's: the taxed quote is asked only once
 * delivery is chosen (and addressed), and `includeTax` is never sent before.
 * Submitting sends `{listingId, priceId, quantity, size?, rateChoices?,
 * fields?}` lines, never amounts, with the stored cart's `cartToken`, then
 * redirects to the returned `checkoutUrl`. The cart is not cleared: a
 * shopper back from the pay page without paying finds it as it was. Sent
 * again, it makes a new checkout: with a `cartToken` the server closes the
 * cart's earlier ones first, so only the newest can be paid. Without a token
 * it can't, so there an unchanged cart goes back to the same pay page rather
 * than risk being paid for twice.
 */
export function useCheckout({
  onCheckout,
  onQuoteRequested,
  initialContact,
}: UseCheckoutOptions = {}): UseCheckoutResult {
  const { client } = useStoreContext();
  const cart = useCart();
  const feedback = useCheckoutFeedback();
  const [contact, setContactState] = useState<ContactDraft>({
    name: "",
    email: "",
    phone: "",
    note: "",
    ...initialContact,
  });
  const [address, setAddressState] = useState<Address>(EMPTY_ADDRESS);
  const [methodId, setMethodId] = useState<string | undefined>();
  const [touched, setTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [quoteRequested, setQuoteRequested] = useState<QuoteRequested | null>(
    null
  );
  /** The cart's lines as the confirmation found them: any change ends it. */
  const linesAtRequest = useRef<unknown>(null);
  const refs = useRef<Partial<Record<CheckoutField, HTMLElement>>>({});
  /**
   * The last order made in this visit without a stored cart, and the request
   * it was made from.
   */
  const lastOrder = useRef<{ key: string; order: Order } | null>(null);
  const { lines } = cart;
  const failure = feedback.failure;
  const setFailure = useCallback(
    (f: StoreFailure | null) => feedback.set({ failure: f }),
    [feedback.set]
  );

  const shipping = useShippingOptions({ address });
  const goods = useCartQuote();
  const configured = shipping.configured === true;
  const shippingFailed =
    shipping.error != null && shipping.configured !== false;
  const options = configured ? shipping.options : [];
  const chosen =
    options.find((o) => o.methodId === methodId) ??
    (options.length === 1 ? options[0] : undefined);
  const delivered = isDelivered(chosen);
  const incomplete = addressIncomplete(address);
  const deliveryChoice: CheckoutShipping | undefined =
    configured && chosen?.methodId
      ? { methodId: chosen.methodId, ...(delivered ? { address } : {}) }
      : undefined;
  // A store with no methods is a pickup: chosen already. A delivery also
  // waits for a complete address. The server says ADDRESS_REQUIRED for a
  // missing one and FIELD_VALIDATION_ERROR for a partial one, but each such
  // refusal of a taxed quote spends the taxed quote's own rate limit (20 in
  // a burst, then 1 every 5 s), so a half-typed address is never sent.
  const deliveryReady =
    shipping.configured === false ||
    (deliveryChoice != null && !(delivered && incomplete));
  // A delivery's tax is asked only once the options have answered for the
  // address as typed now: while the shopper types, the options are asked
  // again (after a pause) and the taxed quote waits for them, then waits
  // longer still, so typing an address sends one taxed quote, not one per
  // pause. A pickup sends no address, so its quote need not wait.
  const shippingSettled =
    shipping.configured === false || !delivered || shipping.current;
  // A taxed quote is refused while a required question that can change the
  // price or the size has no answer (`rateChoice`, `attribute`).
  const answersMissing = lines.some(
    (l) =>
      Object.keys(
        validateAnswers(
          (l.form ?? []).filter((f) => f.rateChoice || f.attribute),
          l.answers ?? {}
        )
      ).length > 0
  );
  const taxed = useCheckoutQuote({
    ...(deliveryChoice ? { shipping: deliveryChoice } : {}),
    enabled:
      deliveryReady &&
      shippingSettled &&
      !shippingFailed &&
      !answersMissing &&
      lines.length > 0,
  });
  // The server's word, from the newest quote that has one: never guessed
  // from the lines (a listing can sell its items now and quote the add-on).
  // Only a quote for the cart as it is now: a held (rate-limited) answer may
  // be for an older cart that was a request when this one is not.
  const quoteRequest = (taxed.quote ?? goods.quote)?.quoteRequest === true;
  const sizesMissing = lines.some(lineNeedsSize);
  const choicesMissing = lines.some(lineNeedsChoice);
  useRequiredAddonRepair(goods.failure ?? failure);
  const nameMissing = contact.name.trim() === "";
  const emailInvalid = !EMAIL_SHAPE.test(contact.email.trim());

  // The confirmation lasts until the cart changes (the shopper adds
  // something to buy next), so the form is never hidden for good.
  useEffect(() => {
    if (quoteRequested && lines !== linesAtRequest.current)
      setQuoteRequested(null);
  }, [lines, quoteRequested]);

  const refetchShipping = shipping.refetch;
  useEffect(() => {
    // The method no longer reaches this cart or address: say so on the
    // choice and ask for the options again, as a refused checkout does.
    const refused = taxed.failure;
    if (refused?.kind === "invalid" && refused.refetchShipping) {
      setFailure(refused);
      setMethodId(undefined);
      refetchShipping();
    } else if (
      refused?.kind === "invalid" &&
      (refused.needsShipping || refused.needsAddress)
    ) {
      // DELIVERY_METHOD_REQUIRED: say so on the choice. ADDRESS_REQUIRED:
      // keep the choice and ask for the address, on the address.
      setFailure(refused);
    }
  }, [taxed.failure, refetchShipping, setFailure]);

  useEffect(() => {
    if (
      failure?.kind === "invalid" &&
      failure.field &&
      failure.field !== "lines"
    )
      refs.current[failure.field]?.focus();
  }, [failure]);

  const fieldError = (field: CheckoutField): string | undefined => {
    if (touched && field === "name" && nameMissing) return "Enter your name.";
    if (touched && field === "email" && emailInvalid)
      return contact.email.trim()
        ? "Enter an email address like you@example.com."
        : "Enter your email: the receipt goes there.";
    // The server's word stands over the local check: it says why.
    if (failure?.kind === "invalid" && failure.field === field)
      return failure.message;
    if (touched && field === "shipping" && configured && !chosen)
      return "Choose how the order gets to you.";
    if (touched && field === "address" && delivered && incomplete)
      return "Enter the street, the city, and the state or postal code.";
    return undefined;
  };

  const setContact = (field: keyof CheckoutContact, value: string) => {
    setContactState((prev) => ({ ...prev, [field]: value }));
    if (failure?.kind === "invalid" && failure.field === field)
      setFailure(null);
  };
  const setAddress = (field: keyof Address, value: string) => {
    setAddressState((prev) => ({ ...prev, [field]: value }));
    if (
      failure?.kind === "invalid" &&
      (failure.field === "address" || failure.field === "shipping")
    )
      setFailure(null);
  };
  const chooseMethod = (id: string) => {
    setMethodId(id);
    if (
      failure?.kind === "invalid" &&
      (failure.field === "shipping" || failure.field === "address")
    )
      setFailure(null);
  };

  const placed =
    ((failure?.kind === "belowMinimum" ||
      failure?.kind === "priceUnavailable") &&
      failure.lineIndex != null) ||
    (failure?.kind === "invalid" &&
      (failure.lineIndex != null ||
        (failure.field != null && failure.field !== "lines")));
  const closed = [failure, goods.failure, taxed.failure].find(
    (f): f is StoreFailure => f?.kind === "closed"
  );
  // The checkout would be refused as the taxed quote was.
  const refusedOutright = [failure, taxed.failure].some(
    (f) => f?.kind === "notTaking" || f?.kind === "nothingToPay"
  );

  const submit = async (): Promise<CheckoutResult | undefined> => {
    setTouched(true);
    setQuoteRequested(null);
    if (submitting) return undefined;
    const lineErrors: Record<string, FieldErrors> = {};
    for (const line of lines) {
      const errors = validateAnswers(line.form ?? [], line.answers ?? {});
      if (Object.keys(errors).length) lineErrors[cartLineKey(line)] = errors;
    }
    feedback.set({ lineErrors });
    const answersBad = Object.keys(lineErrors).length > 0;
    if (answersBad)
      setFailure({
        kind: "other",
        message: "Some items need their details filled in before checkout.",
      });
    else if (choicesMissing)
      setFailure({
        kind: "other",
        message: "Some items need a choice made in the cart before checkout.",
      });
    const shippingMissing = configured && !chosen;
    const addressMissing = configured && delivered && incomplete;
    if (
      answersBad ||
      sizesMissing ||
      choicesMissing ||
      nameMissing ||
      emailInvalid ||
      lines.length === 0 ||
      shippingFailed ||
      shippingMissing ||
      addressMissing
    ) {
      if (nameMissing || emailInvalid)
        refs.current[nameMissing ? "name" : "email"]?.focus();
      else if (shippingMissing) refs.current.shipping?.focus();
      else if (addressMissing) refs.current.address?.focus();
      return undefined;
    }
    setSubmitting(true);
    setFailure(null);
    const go = (url: string, order: Order) => {
      if (onCheckout) onCheckout(url, order);
      else redirectToCheckout(url);
    };
    try {
      // The stored cart has its token (and the latest lines) before the
      // order is tied to it.
      await cart.store.flush().catch(() => {});
      const cartToken = cart.store.token();
      const sent = cart.store.getSnapshot();
      const body = checkoutRequest(sent, contact, deliveryChoice, {
        cartToken,
      });
      const key = JSON.stringify(body);
      const last = lastOrder.current;
      if (!cartToken && last?.key === key && last.order.checkoutUrl) {
        // No token for the server to close the first checkout by: pay that
        // one. With a token its page may be dead (replaced in another tab).
        go(last.order.checkoutUrl, last.order);
        return last.order;
      }
      const result = await client.checkout(body);
      if (isQuoteRequested(result)) {
        // Asked for, not ordered: no pay page. The stored cart is finished,
        // as after an order; the same checkout again would be CART_ORDERED.
        lastOrder.current = null;
        // Lines added while the request was out were not in it: keep them,
        // in a new cart (the finished one's token is dropped).
        const sentKeys = new Set(sent.lines.map(cartLineKey));
        const added = cart.store
          .getSnapshot()
          .lines.filter((l) => !sentKeys.has(cartLineKey(l)));
        cart.store.discard();
        if (added.length) cart.store.addMany(added);
        linesAtRequest.current = cart.store.getSnapshot().lines;
        setTouched(false);
        setQuoteRequested(result);
        onQuoteRequested?.(result);
        return result;
      }
      const order = result;
      const url = order.checkoutUrl;
      if (!url) {
        setFailure({
          kind: "other",
          message: "The order was made but its payment page wasn't. Try again.",
        });
        return order;
      }
      lastOrder.current = cartToken ? null : { key, order };
      go(url, order);
      return order;
    } catch (err) {
      const refused = classifyError(err, {
        lineNames: lines.map(cartLineName),
      });
      setFailure(refused);
      // Already ordered from this cart (paid in another tab): it is finished.
      if (refused.kind === "cartOrdered") cart.store.discard();
      // ADDRESS_REQUIRED keeps the delivery choice: only the address is missing.
      if (refused.kind === "invalid" && refused.refetchShipping) {
        setMethodId(undefined);
        refetchShipping();
      }
      return undefined;
    } finally {
      setSubmitting(false);
    }
  };

  return {
    contact,
    setContact,
    address,
    setAddress,
    shipping,
    options,
    chosen,
    chooseMethod,
    delivered,
    deliveryReady,
    shippingFailed,
    deliveryChoice,
    goods,
    taxed,
    quoteRequest,
    quoteRequested,
    dismissQuoteRequested: () => setQuoteRequested(null),
    sizesMissing,
    choicesMissing,
    answersMissing,
    fieldError,
    fieldRef: (field) => (el) => {
      if (el) refs.current[field] = el;
    },
    failure,
    generalFailure: failure && !placed ? failure : null,
    closed,
    lineErrors: feedback.lineErrors,
    submitting,
    canSubmit:
      !submitting &&
      lines.length > 0 &&
      !refusedOutright &&
      closed == null &&
      !shippingFailed &&
      !(shipping.loading && !shipping.data),
    submit,
  };
}
