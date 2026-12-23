import {
  answersForCheckout,
  draftFits,
  draftsFromFields,
  draftsKey,
  fieldChoices,
  isFileField,
  isFormField,
  isSelectField,
  isUpload,
  type CartUpload,
  type FieldDraft,
  type FieldDrafts,
} from "./fieldAnswers";
import { sizeNeeded, type SizedPrice } from "./format";
import {
  missingRateChoices,
  OTHER_VALUES,
  rateChoicesKey,
  rateChoicesText,
  type RateChoices,
} from "./rateChoices";
import { sizeLimits } from "./size";
import {
  DEPOSIT_KINDS,
  PAYMENT_TIMINGS,
  PRICING_BASES,
  PRICING_UNITS,
  type PricingBasis,
  type PricingUnit,
  type Address,
  type CheckoutLineRequest,
  type CheckoutRequest,
  type CurrencyCode,
  type Deposit,
  type FormField,
  type LineSize,
  type PaymentTiming,
  type Price,
  type PricingRate,
  type QuoteLine,
  type QuoteRequest,
  type StoredCartLine,
  type Upload,
} from "./types";

/*
 * A shopper's cart on a public store, as plain data and pure rules.
 *
 * The cart lives in the browser, one per store, and (with `createCart` given
 * a client) is saved to a stored cart on the server too. What checkout sends
 * is `{listingId, priceId, quantity}` (and `size`, `rateChoices` for what its
 * price asks, and the line's answers as `fields`);
 * the rest of a line is what the cart shows, copied from the listing when it
 * was added. The server prices the cart as a whole: the lines of one listing
 * count together for quantity breaks, an add-on is charged for the listing's
 * items, and setup fees come back as lines of their own. A stale copy can
 * only mislabel the cart, never change what is charged. Nothing here adds
 * money up.
 */

/**
 * The server's caps on a checkout: lines per order and quantity per line. The
 * lines the server adds count too (a setup fee, the second part of a print
 * charged apart on dark shirts), so a cart under the cap can still be refused
 * by the quote: a 400 keyed `lines` with no code, whose message says so.
 */
export const MAX_CART_LINES = 100;
export const MAX_LINE_QUANTITY = 999;

export interface CartLine {
  listingId: string;
  priceId: string;
  quantity: number;
  /** Shown in the cart only; checkout re-reads everything from the server. */
  name: string;
  /** "Size: 3x6 · Color: Red", or empty for a listing without options. */
  optionLabel: string;
  /**
   * The price's listed amount when the line was added. 0 for a price the
   * server works out (a pricing matrix), so never print it: "each" is the
   * quote's `lines[i].unitAmountCents`, and the line's amount its
   * `amountCents`.
   */
  unitAmountCents: number;
  /** Every line of a cart shares one currency. */
  currency: CurrencyCode;
  imageUrl?: string;
  /** The listing option's own id, since a product can be listed twice. */
  optionId?: string;
  /** The form this line answers, kept so the cart can correct the answers. */
  form?: FormField[];
  /** The answers, as typed; turned into checkout's `fields` when sent. */
  answers?: FieldDrafts;
  /**
   * The price is set by the shop after it has seen the work
   * (`price.quoted`): `unitAmountCents` is 0 and means "to be quoted", and
   * the quote answers the line with `quoteStatus: "pending"`.
   */
  quoted?: true;
  /**
   * How this line is paid for, as the option (or, for an add-on paid apart
   * from its items, the add-on) said when it was added.
   */
  paymentTiming?: PaymentTiming;
  deposit?: Deposit;
  /**
   * The price's rate, when it is by size, in tiers or has a minimum: kept to
   * draw the size input and the rate table. Never multiplied here.
   */
  rate?: PricingRate;
  /**
   * What the price needs the line measured by, and the unit to start in
   * (`price.sizeBasis`, `price.sizeUnit`). Ask with `sizeNeeded(line)`.
   */
  sizeBasis?: PricingBasis;
  sizeUnit?: PricingUnit;
  /**
   * One item's size, for a price that needs one (`sizeBasis`); or how
   * large the artwork is, where something limits it (`maxSize`).
   */
  size?: LineSize;
  /** The largest the option or add-on is made, for the size input. */
  maxSize?: LineSize;
  /**
   * `item` (the default) for something bought; `addon` for an add-on done to
   * the listing's items (a print). An add-on's quantity is not the
   * shopper's: the server charges it for the listing's items in the cart.
   */
  kind?: "item" | "addon";
  /** What the line's price asks (`price.ask`), by name. */
  ask?: string[];
  /**
   * What the shopper chose for it: `{"Ink colours": "2"}`. Only what `ask`
   * names and no question of the form answers.
   */
  rateChoices?: RateChoices;
  /** An add-on the listing requires: it goes when its listing's items go. */
  required?: boolean;
  /**
   * The answers as a stored cart saved them, sent as they are when the line
   * has no `form` to turn `answers` into them (a line restored from the
   * server that this browser never drew).
   */
  fields?: Record<string, unknown>;
  /** The stored cart says the store no longer sells this line: offer to take it out. */
  unavailable?: boolean;
  /**
   * File answers whose upload a checkout can no longer use (expired, or used
   * by another checkout), by field key: ask for the file again.
   */
  expiredUploads?: string[];
  /**
   * The line came without what its listing says about it (it was saved by
   * another browser, or by an older version of this SDK). A cart with a
   * `client` reads the listing and fills it in (`completeLine`).
   */
  incomplete?: boolean;
  /** The files an incomplete line's `fields` name, until its form is known. */
  savedUploads?: Upload[];
}

export interface Cart {
  lines: CartLine[];
}

export const EMPTY_CART: Cart = Object.freeze({
  lines: Object.freeze([]) as unknown as CartLine[],
});

/** The cart's currency: its first line's, since every line shares it. */
export const cartCurrency = (cart: Cart): CurrencyCode | undefined =>
  cart.lines[0]?.currency;

/** An add-on line: charged for its listing's items, with no quantity of its own. */
export const isAddonLine = (line: Pick<CartLine, "kind">): boolean =>
  line.kind === "addon";

/** How many items are in the cart (a count, for a badge). Add-ons aren't items. */
export const cartItemCount = (cart: Cart): number =>
  cart.lines.reduce(
    (sum, line) => sum + (isAddonLine(line) ? 0 : line.quantity),
    0
  );

/** A price that needs a size whose line has none yet: nothing can price it. */
export const lineNeedsSize = (line: SizedPrice & Pick<CartLine, "size">) =>
  sizeNeeded(line) !== undefined && !line.size;

/**
 * A line whose price asks something nothing answers yet ("Ink colours"):
 * nothing can price it.
 */
export const lineNeedsChoice = (
  line: Pick<CartLine, "ask" | "rateChoices" | "form" | "answers">
): boolean => missingRateChoices(line).length > 0;

/** What a line is, beside its name: "Size: 3x6 · Ink colours: 2". */
export const cartLineDetail = (
  l: Pick<CartLine, "optionLabel" | "rateChoices">
): string =>
  [l.optionLabel, rateChoicesText(l.rateChoices)].filter(Boolean).join(" · ");

/** How a refusal names a line: "Banner (Size: 3x6)". */
export const cartLineName = (
  l: Pick<CartLine, "name" | "optionLabel" | "rateChoices">
) => {
  const detail = cartLineDetail(l);
  return detail ? `${l.name} (${detail})` : l.name;
};

/** A size as one comparable string; empty for none. */
export const sizeKey = (size?: LineSize): string =>
  size
    ? [
        size.unit,
        size.basis,
        size.amount,
        size.length,
        size.width,
        size.height,
        size.depth,
      ]
        .map((v) => (v == null ? "" : String(v)))
        .join("|")
    : "";

/** A price a shopper can buy at checkout: a one-time price, no cadence. */
export const isBuyablePrice = (price: Price): boolean =>
  !price.cadence && Boolean(price.id);

/**
 * The price an option sells at in the cart: a one-time price, in the cart's
 * currency when the option has one in it. Undefined when every price is a
 * subscription, which checkout refuses.
 */
export function buyablePrice(
  prices: Price[] | undefined,
  currency?: CurrencyCode
): Price | undefined {
  const buyable = (prices ?? []).filter(isBuyablePrice);
  if (currency) {
    const same = buyable.find((p) => p.currency === currency);
    if (same) return same;
  }
  return buyable[0];
}

/** "Size: 3x6 · Color: Red", in the listing's option-name order. */
export function optionLabel(
  optionNames: string[],
  options: Record<string, string> | undefined
): string {
  return optionNames
    .filter((name) => options?.[name])
    .map((name) => `${name}: ${options?.[name]}`)
    .join(" · ");
}

export type CartRefusal =
  | { reason: "currency"; cartCurrency: CurrencyCode; currency: CurrencyCode }
  | { reason: "lines" }
  | { reason: "quantity" };

export type CartAction =
  | { type: "add"; line: CartLine }
  /** Several lines at once (an item and its add-ons): all of them, or none. */
  | { type: "addMany"; lines: CartLine[] }
  | { type: "setQuantity"; index: number; quantity: number }
  | { type: "setAnswers"; index: number; answers: FieldDrafts }
  /** What the line's price asks, chosen again. */
  | { type: "setRateChoices"; index: number; rateChoices: RateChoices }
  /** A new size for a line by size; undefined while it is half typed. */
  | { type: "setSize"; index: number; size?: LineSize }
  | { type: "remove"; index: number }
  | { type: "clear" }
  /** Replace the whole cart (another tab changed it). Checked like a stored cart. */
  | { type: "replace"; cart: Cart };

export type CartResult =
  { ok: true; cart: Cart } | { ok: false; cart: Cart; refusal: CartRefusal };

/**
 * Two adds are one line when they buy the same price, at the same size and
 * choices, with the same answers. Different answers, sizes or choices are
 * different lines: two shirts, two logos; a 3 × 6 ft banner and a 4 × 8 ft
 * one; a one-colour print and a two-colour one; a print on the front and one
 * on the sleeve.
 */
export const sameLine = (
  a: CartLine,
  b: Pick<
    CartLine,
    "listingId" | "priceId" | "answers" | "size" | "rateChoices"
  >
) =>
  a.listingId === b.listingId &&
  a.priceId === b.priceId &&
  rateChoicesKey(a.rateChoices) === rateChoicesKey(b.rateChoices) &&
  sizeKey(a.size) === sizeKey(b.size) &&
  draftsKey(a.answers) === draftsKey(b.answers);

/** A line's identity in the cart (it changes as its size, choices or answers do). */
export const cartLineKey = (line: CartLine) =>
  `${line.listingId}:${line.priceId}:${rateChoicesKey(line.rateChoices)}:${sizeKey(line.size)}:${draftsKey(line.answers)}`;

/**
 * The cart without add-on lines whose listing has no item left in it: the
 * server refuses an add-on with none of its listing's items.
 */
function withoutOrphanAddons(lines: CartLine[]): CartLine[] {
  const listings = new Set(
    lines.filter((l) => !isAddonLine(l)).map((l) => l.listingId)
  );
  return lines.filter((l) => !isAddonLine(l) || listings.has(l.listingId));
}

/** Whether the line can carry a size: its price needs one, or something limits it. */
const takesSize = (
  line: SizedPrice & Pick<CartLine, "maxSize" | "form" | "answers">
): boolean => sizeNeeded(line) !== undefined || sizeLimits(line).length > 0;

const validQuantity = (n: number) =>
  Number.isInteger(n) && n >= 1 && n <= MAX_LINE_QUANTITY;

/**
 * Puts an edited line back where it was. Edited into a twin of another line
 * (the same answers, the same size), the two are one line at the summed
 * quantity, as an add would make, kept where it is edited.
 */
function replaceLine(cart: Cart, index: number, next: CartLine): CartResult {
  const edited = cart.lines[index]!;
  const twin = cart.lines.findIndex((l, i) => i !== index && sameLine(l, next));
  if (twin >= 0) {
    const quantity = isAddonLine(next)
      ? 1
      : edited.quantity + cart.lines[twin]!.quantity;
    if (!validQuantity(quantity))
      return { ok: false, cart, refusal: { reason: "quantity" } };
    next = { ...next, quantity };
  }
  const lines = cart.lines.slice();
  lines[index] = next;
  return {
    ok: true,
    cart: { lines: twin >= 0 ? lines.filter((_, i) => i !== twin) : lines },
  };
}

/**
 * Applies one change to a cart, or says why it can't. A cart that breaks a
 * rule checkout enforces is never produced: one currency, at most 100 lines,
 * 1 to 999 of each. Adding what is already in the cart adds to its quantity.
 * An unchanged cart comes back as the same object.
 */
export function applyCartAction(cart: Cart, action: CartAction): CartResult {
  switch (action.type) {
    case "addMany": {
      let next = cart;
      for (const line of action.lines) {
        const r = applyCartAction(next, { type: "add", line });
        if (!r.ok) return { ok: false, cart, refusal: r.refusal };
        next = r.cart;
      }
      return { ok: true, cart: next };
    }
    case "add": {
      // An add-on's quantity is the server's to say: it is always sent as 1.
      const line = isAddonLine(action.line)
        ? { ...action.line, quantity: 1 }
        : action.line;
      if (!validQuantity(line.quantity))
        return { ok: false, cart, refusal: { reason: "quantity" } };
      const current = cartCurrency(cart);
      if (current && current !== line.currency)
        return {
          ok: false,
          cart,
          refusal: {
            reason: "currency",
            cartCurrency: current,
            currency: line.currency,
          },
        };
      const index = cart.lines.findIndex((l) => sameLine(l, line));
      if (index >= 0) {
        const quantity = isAddonLine(line)
          ? 1
          : cart.lines[index]!.quantity + line.quantity;
        if (!validQuantity(quantity))
          return { ok: false, cart, refusal: { reason: "quantity" } };
        const lines = cart.lines.slice();
        // The newest copy of what the listing says, at the summed quantity.
        lines[index] = { ...line, quantity };
        return { ok: true, cart: { lines } };
      }
      if (cart.lines.length >= MAX_CART_LINES)
        return { ok: false, cart, refusal: { reason: "lines" } };
      return { ok: true, cart: { lines: [...cart.lines, line] } };
    }
    case "setQuantity": {
      const line = cart.lines[action.index];
      if (!line || isAddonLine(line)) return { ok: true, cart };
      if (!validQuantity(action.quantity))
        return { ok: false, cart, refusal: { reason: "quantity" } };
      if (line.quantity === action.quantity) return { ok: true, cart };
      const lines = cart.lines.slice();
      lines[action.index] = { ...line, quantity: action.quantity };
      return { ok: true, cart: { lines } };
    }
    case "setAnswers": {
      const edited = cart.lines[action.index];
      if (!edited) return { ok: true, cart };
      // A file sent again is no longer missing.
      const { expiredUploads, size, ...rest } = edited;
      const stillExpired = (expiredUploads ?? []).filter(
        (key) => action.answers[key] === undefined
      );
      const next = { ...rest, answers: action.answers };
      return replaceLine(cart, action.index, {
        ...next,
        // A size only for a place that had one is refused anywhere else.
        ...(size && takesSize(next) ? { size } : {}),
        ...(stillExpired.length ? { expiredUploads: stillExpired } : {}),
      });
    }
    case "setRateChoices": {
      const edited = cart.lines[action.index];
      if (!edited) return { ok: true, cart };
      if (
        rateChoicesKey(edited.rateChoices) ===
        rateChoicesKey(action.rateChoices)
      )
        return { ok: true, cart };
      return replaceLine(cart, action.index, {
        ...edited,
        rateChoices: action.rateChoices,
      });
    }
    case "setSize": {
      const edited = cart.lines[action.index];
      if (!edited) return { ok: true, cart };
      if (sizeKey(edited.size) === sizeKey(action.size))
        return { ok: true, cart };
      const { size: _old, ...rest } = edited;
      return replaceLine(
        cart,
        action.index,
        action.size ? { ...rest, size: action.size } : rest
      );
    }
    case "remove":
      // The last item of a listing takes its add-ons with it.
      if (!cart.lines[action.index]) return { ok: true, cart };
      return {
        ok: true,
        cart: {
          lines: withoutOrphanAddons(
            cart.lines.filter((_, i) => i !== action.index)
          ),
        },
      };
    case "clear":
      return { ok: true, cart: cart.lines.length ? EMPTY_CART : cart };
    case "replace":
      return { ok: true, cart: sanitizeCart(action.cart) };
  }
}

/** What a refusal says to the shopper. */
export function refusalMessage(refusal: CartRefusal): string {
  switch (refusal.reason) {
    case "currency":
      return `Your cart is in ${refusal.cartCurrency} and this is priced in ${refusal.currency}. One order is paid in one currency: check out or empty the cart first.`;
    case "lines":
      return `A cart holds at most ${MAX_CART_LINES} different items. Check out these first.`;
    case "quantity":
      return `You can order 1 to ${MAX_LINE_QUANTITY} of an item.`;
  }
}

// ─── Stored carts ────────────────────────────────────────────────────────────

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
const optionalNumber = (v: unknown) => v === undefined || typeof v === "number";
const includes = (list: readonly string[], v: unknown) =>
  typeof v === "string" && list.includes(v);

/** A stored rate that can still draw its table: a known basis and tiers. */
const isRate = (value: unknown): value is PricingRate =>
  isRecord(value) &&
  includes(PRICING_BASES, value.basis) &&
  (value.unit === undefined || includes(PRICING_UNITS, value.unit)) &&
  Array.isArray(value.tiers) &&
  value.tiers.every(isRecord);

/** A stored rate's columns in today's shape (`axes`, and `at` per column). */
const isColumns = (value: unknown): boolean =>
  isRecord(value) &&
  Array.isArray(value.axes) &&
  value.axes.every(
    (a) =>
      isRecord(a) &&
      typeof a.name === "string" &&
      (a.groups === undefined ||
        (Array.isArray(a.groups) &&
          a.groups.every(
            (g) =>
              isRecord(g) &&
              typeof g.name === "string" &&
              Array.isArray(g.values)
          )))
  ) &&
  Array.isArray(value.values) &&
  value.values.every((c) => isRecord(c) && Array.isArray(c.at));

const isExtras = (value: unknown): boolean =>
  Array.isArray(value) &&
  value.every((e) => isRecord(e) && Array.isArray(e.values));

/** A stored rate without the parts that no longer read. */
function storedRate(rate: PricingRate): PricingRate {
  const { columns, extras, ...rest } = rate;
  return {
    ...rest,
    ...(isColumns(columns) ? { columns } : {}),
    ...(isExtras(extras) ? { extras } : {}),
  };
}

const isStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((v) => typeof v === "string");
const isChoices = (value: unknown): value is RateChoices =>
  isRecord(value) &&
  Object.keys(value).length > 0 &&
  Object.values(value).every((v) => typeof v === "string");

/** A stored size with a known unit and only numbers for its measures. */
const isSize = (value: unknown): value is LineSize =>
  isRecord(value) &&
  includes(PRICING_UNITS, value.unit) &&
  (value.basis === undefined || includes(PRICING_BASES, value.basis)) &&
  ["amount", "length", "width", "height", "depth"].every((k) =>
    optionalNumber(value[k])
  );

const isDeposit = (value: unknown): value is Deposit =>
  isRecord(value) && includes(DEPOSIT_KINDS, value.kind);

/**
 * The stored form and answers, kept only where they still fit together: a
 * form field that can't be drawn is dropped with its answer, and an answer
 * its field's input can't hold is dropped alone (the line asks again).
 */
function storedForm(v: Record<string, unknown>): Partial<CartLine> {
  if (!Array.isArray(v.form)) return {};
  const form = v.form.filter(isFormField);
  if (form.length === 0) return {};
  const raw = isRecord(v.answers) ? v.answers : {};
  const answers: FieldDrafts = {};
  for (const field of form) {
    const key = field.fieldKey!;
    if (key in raw && draftFits(field, raw[key]))
      answers[key] = raw[key] as FieldDrafts[string];
  }
  return { form, ...(Object.keys(answers).length ? { answers } : {}) };
}

function isCartLine(value: unknown): value is CartLine {
  if (!isRecord(value)) return false;
  const v = value;
  return (
    typeof v.listingId === "string" &&
    v.listingId !== "" &&
    typeof v.priceId === "string" &&
    v.priceId !== "" &&
    typeof v.quantity === "number" &&
    validQuantity(v.quantity) &&
    typeof v.name === "string" &&
    typeof v.optionLabel === "string" &&
    typeof v.unitAmountCents === "number" &&
    // Any ISO 4217 code: the server is the judge of which it sells in.
    typeof v.currency === "string" &&
    /^[A-Z]{3}$/.test(v.currency) &&
    (v.imageUrl === undefined || typeof v.imageUrl === "string") &&
    (v.optionId === undefined || typeof v.optionId === "string") &&
    (v.kind === undefined || v.kind === "item" || v.kind === "addon")
  );
}

/**
 * A stored line with only what still reads back cleanly. One saved before
 * prices could depend on several things (a `rateColumn`) loses that choice
 * and is marked `incomplete`, so it is described again and asks again.
 */
function storedLine(line: CartLine): CartLine {
  const v = line as unknown as Record<string, unknown>;
  const {
    form: _form,
    answers: _answers,
    paymentTiming,
    deposit,
    quoted,
    rate,
    sizeBasis,
    sizeUnit,
    size,
    fields,
    required,
    unavailable,
    expiredUploads,
    ask,
    rateChoices,
    maxSize,
    incomplete,
    savedUploads,
    rateColumn: oldColumn,
    ...rest
  } = line as CartLine & { rateColumn?: unknown };
  const outdated =
    oldColumn !== undefined ||
    (isRecord(rate?.columns) && !isColumns(rate.columns));
  return {
    ...rest,
    ...(isStrings(ask) && ask.length > 0 ? { ask } : {}),
    ...(isChoices(rateChoices) ? { rateChoices } : {}),
    ...(isSize(maxSize) ? { maxSize } : {}),
    ...(incomplete === true || outdated ? { incomplete: true } : {}),
    ...(Array.isArray(savedUploads) && savedUploads.every(isRecord)
      ? { savedUploads }
      : {}),
    ...(isRecord(fields) ? { fields } : {}),
    ...(required === true ? { required } : {}),
    ...(quoted === true ? { quoted } : {}),
    ...(unavailable === true ? { unavailable } : {}),
    ...(isStrings(expiredUploads) ? { expiredUploads } : {}),
    ...storedForm(v),
    ...(includes(PAYMENT_TIMINGS, paymentTiming) ? { paymentTiming } : {}),
    ...(isDeposit(deposit) ? { deposit } : {}),
    ...(isRate(rate) ? { rate: storedRate(rate) } : {}),
    ...(includes(PRICING_BASES, sizeBasis) ? { sizeBasis } : {}),
    ...(includes(PRICING_UNITS, sizeUnit) ? { sizeUnit } : {}),
    ...(isSize(size) ? { size } : {}),
  };
}

/**
 * A cart from untrusted data (storage, another tab), checked line by line
 * and replayed through the same rules, so a hand-edited or outdated entry
 * can't produce a cart checkout would refuse.
 */
export function sanitizeCart(value: unknown): Cart {
  const stored = isRecord(value) ? value.lines : undefined;
  if (!Array.isArray(stored)) return EMPTY_CART;
  let cart: Cart = EMPTY_CART;
  for (const line of stored) {
    if (!isCartLine(line)) continue;
    cart = applyCartAction(cart, { type: "add", line: storedLine(line) }).cart;
  }
  const lines = withoutOrphanAddons(cart.lines);
  return lines.length === cart.lines.length ? cart : { lines };
}

/** The cart saved as JSON, or an empty one. */
export function parseStoredCart(raw: string | null | undefined): Cart {
  if (!raw) return EMPTY_CART;
  try {
    return sanitizeCart(JSON.parse(raw));
  } catch {
    return EMPTY_CART;
  }
}

// ─── Requests ────────────────────────────────────────────────────────────────

/** The shopper's details for checkout. */
export interface CheckoutContact {
  name: string;
  email: string;
  phone?: string;
  note?: string;
}

/** How the order gets there: a method the shipping options offered. */
export interface CheckoutShipping {
  methodId: string;
  /** Only for a delivered method; a pickup sends none (a 400 otherwise). */
  address?: Address;
}

/** What the checkout step adds to a quote: the delivery choice, and tax. */
export interface QuoteCheckout {
  shipping?: CheckoutShipping;
  includeTax?: boolean;
}

/**
 * Whether a question's answer can change what a line comes to, or whether it
 * is refused: it answers what the price asks, its choices are an attribute's
 * (which a price may charge extra for, and a taxed quote wants answered), or
 * it picks a place with only so much room.
 */
const pricesLine = (line: CartLine) => (field: FormField) =>
  field.rateChoice != null ||
  field.attribute != null ||
  (isSelectField(field) &&
    ((line.rate?.extras?.length ?? 0) > 0 ||
      fieldChoices(field).some((c) => c.maxSize)));

/**
 * The lines as checkout and the quotes want them. `withAnswers: false` is for
 * a quote: only the answers that can change a price go with it, so typing a
 * name or sending a file asks for no new quote. Every one carries the same
 * `size` and `rateChoices`: the server charges at checkout what it quoted.
 */
export function checkoutLines(
  cart: Cart,
  { withAnswers = true } = {}
): CheckoutLineRequest[] {
  return cart.lines.map((line) => {
    const { form, size, rateChoices, fields: saved } = line;
    const fields = form
      ? answersForCheckout(
          withAnswers ? form : form.filter(pricesLine(line)),
          line.answers
        )
      : // With no form to tell them apart, all of them go.
        saved && Object.keys(saved).length > 0
        ? saved
        : undefined;
    return {
      listingId: line.listingId,
      priceId: line.priceId,
      // The server charges an add-on for the listing's items, whatever is sent.
      quantity: isAddonLine(line) ? 1 : line.quantity,
      ...(size ? { size } : {}),
      ...(rateChoicesKey(rateChoices) ? { rateChoices } : {}),
      ...(fields ? { fields } : {}),
    };
  });
}

/** An address with its blanks left out; undefined when nothing is filled. */
export function trimmedAddress(address: Address): Address | undefined {
  const out: Address = {};
  for (const [key, value] of Object.entries(address) as [
    keyof Address,
    string | undefined,
  ][]) {
    const trimmed = value?.trim();
    if (trimmed) out[key] = key === "country" ? trimmed.toUpperCase() : trimmed;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * The body for `POST /public/stores/{storeId}/quote`, or undefined when there
 * is nothing it could price: an empty cart (a 400), or a line still waiting
 * for its size or for what its price asks (a 400 on that line; it says so).
 *
 * At the checkout step it also carries the delivery choice, exactly as
 * `checkoutRequest` sends it, and `includeTax`. While the shopper is still
 * choosing, neither is sent: a tax quote is a calculation on the shop's
 * payment account, so `includeTax` waits until delivery is chosen.
 */
export function quoteRequest(
  cart: Cart,
  checkout?: QuoteCheckout
): QuoteRequest | undefined {
  if (cart.lines.length === 0) return undefined;
  if (cart.lines.some((l) => lineNeedsSize(l) || lineNeedsChoice(l)))
    return undefined;
  const shipping = checkout?.shipping;
  const address = shipping?.address && trimmedAddress(shipping.address);
  return {
    lines: checkoutLines(cart, { withAnswers: false }),
    ...(shipping ? { shippingMethodId: shipping.methodId } : {}),
    ...(shipping && address ? { shippingAddress: address } : {}),
    ...(checkout?.includeTax ? { includeTax: true } : {}),
  };
}

/** A saved answer map as one comparable string, whatever its order. */
const fieldsKey = (fields: Record<string, unknown> | undefined): string => {
  const entries = Object.entries(fields ?? {}).sort(([a], [b]) =>
    a < b ? -1 : 1
  );
  return entries.length > 0 ? JSON.stringify(entries) : "";
};

/** What prices a line: its price, quantity, size, choices and the answers that count. */
const pricedKey = (l: CheckoutLineRequest) =>
  [
    l.listingId,
    l.priceId,
    l.quantity,
    sizeKey(l.size),
    rateChoicesKey(l.rateChoices),
    fieldsKey(l.fields),
  ].join("|");

/**
 * Which cart lines a quote made for `sent` still answers, by position. Not
 * one whose price, quantity, size or choices have changed since, nor one of
 * a listing another line of which changed: the lines of a listing are priced
 * together, so six S and six 2XL are priced as 12.
 */
function stillQuoted(
  sent: CheckoutLineRequest[],
  lines: CartLine[]
): boolean[] {
  const now = checkoutLines({ lines }, { withAnswers: false });
  const listingKey = (all: CheckoutLineRequest[], listingId: string) =>
    all
      .filter((l) => l.listingId === listingId)
      .map(pricedKey)
      .join(";");
  const unchanged = new Map<string, boolean>();
  return now.map((line, i) => {
    const id = line.listingId;
    if (!unchanged.has(id))
      unchanged.set(id, listingKey(sent, id) === listingKey(now, id));
    return (
      sent[i] != null &&
      pricedKey(sent[i]!) === pricedKey(line) &&
      unchanged.get(id)!
    );
  });
}

/**
 * Each cart line's quoted figures, by position, from a quote made for
 * `sent`. A line the quote was not made for gets undefined: a newer quote is
 * on its way, and an old figure must not stand beside a new quantity.
 */
export function quotedLines(
  sent: CheckoutLineRequest[],
  quoted: QuoteLine[] | undefined,
  lines: CartLine[]
): (QuoteLine | undefined)[] {
  return stillQuoted(sent, lines).map((still, i) =>
    still ? quoted?.[i] : undefined
  );
}

/**
 * Each cart line's parts, by position: for an add-on priced apart on some of
 * the items (a print that costs more on dark shirts), its own quote line and
 * the rest of it, which the quote puts after the cart's lines with
 * `addedFor`, the index of the line sent. Empty for a line charged in one.
 * Draw them all in the add-on's row ("14 on Darks", "10 on the rest"), under
 * its whole amount (`quotedAmounts`).
 */
export function quotedParts(
  sent: CheckoutLineRequest[],
  quoted: QuoteLine[] | undefined,
  lines: CartLine[]
): QuoteLine[][] {
  const added = (quoted ?? [])
    .slice(sent.length)
    .filter((l) => l.kind === "addon");
  // The cart sends every line it has, so a line's index is the same in both.
  return stillQuoted(sent, lines).map((still, i) => {
    const own = quoted?.[i];
    const rest = added.filter((l) => l.addedFor === i);
    return still && own && rest.length > 0 ? [own, ...rest] : [];
  });
}

/**
 * What each cart line comes to, by position: its quoted amount, with the
 * rest of an add-on charged apart added in. Undefined where the quote
 * doesn't answer the line as it is now.
 *
 * The one sum the SDK makes: amounts the server worked out, in whole cents
 * of one currency, exactly as its own subtotal adds them. Setup fees are not
 * in it: they are rows of their own (`quoteExtraLines`).
 */
export function quotedAmounts(
  sent: CheckoutLineRequest[],
  quoted: QuoteLine[] | undefined,
  lines: CartLine[]
): (number | undefined)[] {
  const parts = quotedParts(sent, quoted, lines);
  return quotedLines(sent, quoted, lines).map((own, i) => {
    let total = own?.amountCents;
    for (const part of parts[i]!.slice(1)) {
      // A part with no amount leaves the whole unknown, not smaller.
      if (total === undefined || part.amountCents === undefined)
        return undefined;
      total += part.amountCents;
    }
    return total;
  });
}

/** Where one part of an add-on goes, told apart from the others: "Darks", "the rest". */
export function quotedPartLabel(part: QuoteLine, parts: QuoteLine[]): string {
  const apart = (part.pricing?.choices ?? []).filter((c) =>
    parts.some((p) =>
      p.pricing?.choices?.some((o) => o.axis === c.axis && o.value !== c.value)
    )
  );
  return apart
    .map((c) =>
      c.value !== OTHER_VALUES
        ? c.value
        : apart.length === 1
          ? "the rest"
          : `other ${c.axis}`
    )
    .filter(Boolean)
    .join(", ");
}

/**
 * The quote's rows the cart doesn't have: the setup fees the prices charge
 * once (`kind: "setup"`, named "<name> setup"). Draw them as rows of their
 * own: the options of one listing share a fee, so though its `addedFor` names
 * the line that calls for it, it is not that line's alone. The other lines after the cart's are the rest of its add-ons
 * (`quotedParts`), which belong in those add-ons' rows.
 */
export const quoteExtraLines = (
  quote: { lines?: QuoteLine[] } | undefined,
  cartLineCount: number
): QuoteLine[] =>
  (quote?.lines ?? []).slice(cartLineCount).filter((l) => l.kind !== "addon");

/**
 * The checkout request: the lines as checkout wants them, blanks left out.
 * `cartToken` ties the order to the stored cart (`CartStore.token()`), so
 * the server empties it once the order is placed; the lines are sent too.
 */
export function checkoutRequest(
  cart: Cart,
  contact: CheckoutContact,
  shipping?: CheckoutShipping,
  { cartToken }: { cartToken?: string | null } = {}
): CheckoutRequest {
  const phone = contact.phone?.trim();
  const note = contact.note?.trim();
  const address = shipping?.address && trimmedAddress(shipping.address);
  return {
    lines: checkoutLines(cart),
    name: contact.name.trim(),
    email: contact.email.trim(),
    ...(phone ? { phone } : {}),
    ...(note ? { note } : {}),
    ...(shipping ? { shippingMethodId: shipping.methodId } : {}),
    ...(shipping && address ? { shippingAddress: address } : {}),
    ...(cartToken ? { cartToken } : {}),
  };
}

/** The address the shipping options can use: none until a postal code is typed. */
export function shippingQuoteAddress(address: Address): Address | undefined {
  const trimmed = trimmedAddress(address);
  return trimmed?.postalCode ? trimmed : undefined;
}

// ─── Lines from a stored cart ────────────────────────────────────────────────

/**
 * A file answer kept only where the stored cart still names its upload (a
 * checkout can use it), with the server's file name. Undefined when none is
 * left, so the field asks for the file again.
 */
function keepUploads(
  draft: FieldDraft | undefined,
  uploads: Map<string, Upload>
): FieldDraft | undefined {
  const fresh = (u: CartUpload): CartUpload | undefined => {
    const known = uploads.get(u.uploadToken);
    if (!known) return undefined;
    return {
      ...u,
      fileName: known.fileName || u.fileName,
      ...(known.expiresAt ? { expiresAt: known.expiresAt } : {}),
    };
  };
  if (isUpload(draft)) return fresh(draft);
  if (Array.isArray(draft) && draft.every(isUpload)) {
    const kept = (draft as CartUpload[])
      .map(fresh)
      .filter((u): u is CartUpload => u != null);
    return kept.length > 0 ? kept : undefined;
  }
  return draft;
}

/**
 * The cart a stored cart's lines make, for `createCart` to show after `GET`.
 * The server's lines win: their order, quantities, choices and answers;
 * `name` and `options` are the listing's as they are now, so they are shown.
 * Each is matched to the local line that buys the same price (at the same
 * size and choices, and with the same answers when several do: two prints)
 * for what only the browser kept: the form, the answers as typed, the rate,
 * the image. A line no local one matches keeps its answers as the server
 * saved them (`fields`), is sent back as they are, and is `incomplete`.
 *
 * A file answer whose upload the server no longer lists (expired, or used by
 * another checkout) is dropped and named in `expiredUploads`, so the line
 * asks for the file again. `available: false` becomes `unavailable`.
 */
export function cartFromStored(local: Cart, stored: StoredCartLine[]): Cart {
  const currency = cartCurrency(local) ?? "USD";
  const used = new Set<number>();
  const lines: CartLine[] = [];
  const sentFields = checkoutLines(local).map((l) => l.fields);
  for (const s of stored) {
    if (!s.listingId || !s.priceId) continue;
    const size = isSize(s.size) ? s.size : undefined;
    const candidates = local.lines.flatMap((l, i) =>
      !used.has(i) &&
      l.listingId === s.listingId &&
      l.priceId === s.priceId &&
      rateChoicesKey(l.rateChoices) === rateChoicesKey(s.rateChoices) &&
      sizeKey(l.size) === sizeKey(size)
        ? [i]
        : []
    );
    const sameAnswers = (i: number) =>
      fieldsKey(sentFields[i]) === fieldsKey(s.fields);
    const matchIndex = candidates.find(sameAnswers) ?? candidates[0] ?? -1;
    if (matchIndex >= 0) used.add(matchIndex);
    const match = matchIndex >= 0 ? local.lines[matchIndex] : undefined;
    const uploads = new Map(
      (s.uploads ?? [])
        .filter((u) => u.uploadToken)
        .map((u) => [u.uploadToken!, u] as const)
    );
    const options = s.options as Record<string, string> | undefined;
    const base: CartLine = match ?? {
      listingId: s.listingId,
      priceId: s.priceId,
      quantity: 1,
      name: "",
      optionLabel: "",
      unitAmountCents: 0,
      currency,
      ...(size ? { size } : {}),
      ...(isChoices(s.rateChoices) ? { rateChoices: s.rateChoices } : {}),
      ...(isRecord(s.fields) && Object.keys(s.fields).length > 0
        ? { fields: s.fields }
        : {}),
      ...(s.uploads?.length ? { savedUploads: s.uploads } : {}),
      incomplete: true,
    };
    const {
      unavailable: _u,
      expiredUploads: _e,
      answers: localAnswers,
      ...rest
    } = base;
    let answers = localAnswers;
    const expired: string[] = [];
    if (match?.form && s.fields && !sameAnswers(matchIndex)) {
      // Answered otherwise since (in another tab): the server's win.
      const read = draftsFromFields(match.form, s.fields, s.uploads);
      answers = read.answers;
      expired.push(...read.expired);
    } else if (answers && base.form) {
      const next: FieldDrafts = {};
      for (const [key, draft] of Object.entries(answers)) {
        const field = base.form.find((f) => f.fieldKey === key);
        const kept =
          field && isFileField(field) ? keepUploads(draft, uploads) : draft;
        if (kept === undefined) expired.push(key);
        else next[key] = kept;
      }
      answers = next;
    }
    // A line this browser never drew keeps the server's `fields` as they
    // are: with no form it can't tell a file answer from text, and a stale
    // token is refused at checkout on `lines[i].fields.<key>`, as any is.
    const quantity =
      typeof s.quantity === "number" && validQuantity(s.quantity)
        ? s.quantity
        : base.quantity;
    lines.push({
      ...rest,
      quantity,
      name: s.name || base.name || "Item",
      optionLabel: options
        ? optionLabel(Object.keys(options), options)
        : base.optionLabel,
      ...(answers && Object.keys(answers).length > 0 ? { answers } : {}),
      ...(s.available === false ? { unavailable: true } : {}),
      ...(expired.length > 0 ? { expiredUploads: expired } : {}),
    });
  }
  return sanitizeCart({ lines });
}

/** The line without its file answers, which a checkout has used. */
function withoutSentUploads(line: CartLine): CartLine {
  const { answers, form } = line;
  if (!answers || !form) return line;
  const kept: FieldDrafts = {};
  const expired: string[] = [];
  for (const [key, draft] of Object.entries(answers)) {
    const field = form.find((f) => f.fieldKey === key);
    if (field && isFileField(field)) expired.push(key);
    else kept[key] = draft;
  }
  if (expired.length === 0) return line;
  const { answers: _a, expiredUploads, ...rest } = line;
  return {
    ...rest,
    ...(Object.keys(kept).length > 0 ? { answers: kept } : {}),
    expiredUploads: [...new Set([...(expiredUploads ?? []), ...expired])],
  };
}

/**
 * What the shopper added to `current` after `sent` went to checkout: lines
 * that weren't sent, and, for a line that was, the units added since (an
 * identical item merges into its line, so its quantity is what grew). An
 * add-on is kept only beside an item of its listing that is kept too: it is
 * charged for those items, and the ones it was added for were sent.
 * Use it when a checkout finished the cart (a quote request) to start the
 * next cart with what wasn't in it.
 *
 * The units added to a sent line keep its answers but not its files: the
 * checkout used those uploads, and another order can't. They are named in
 * `expiredUploads`, so the line asks for the file again.
 */
export function linesAddedSince(sent: Cart, current: Cart): CartLine[] {
  const sentQuantity = new Map<string, number>();
  for (const line of sent.lines)
    sentQuantity.set(
      cartLineKey(line),
      (sentQuantity.get(cartLineKey(line)) ?? 0) + line.quantity
    );
  const kept: CartLine[] = [];
  for (const line of current.lines) {
    const before = sentQuantity.get(cartLineKey(line));
    if (before == null) kept.push(line);
    else if (!isAddonLine(line) && line.quantity > before)
      kept.push(
        withoutSentUploads({ ...line, quantity: line.quantity - before })
      );
  }
  const itemListings = new Set(
    kept.filter((l) => !isAddonLine(l)).map((l) => l.listingId)
  );
  return kept.filter((l) => !isAddonLine(l) || itemListings.has(l.listingId));
}
