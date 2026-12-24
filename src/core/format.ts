import type {
  BillingCadence,
  CurrencyCode,
  Deposit,
  LinePricing,
  LineQuoteStatus,
  LineSize,
  Listing,
  ListingAddon,
  Price,
  PricingBasis,
  PricingRate,
  PricingTier,
  PricingUnit,
  PaymentTiming,
  QuoteLine,
  ShippingOption,
} from "./types";

/*
 * Display helpers. Everything here *formats* what the server sent. Nothing
 * here prices anything: every amount a shopper sees for a line, a cart or an
 * order comes from POST /quote (or the order), and no function in this SDK
 * multiplies a rate, adds lines up or works out a deposit, tax or total.
 */

export interface FormatOptions {
  /** BCP 47 locale. Defaults to "en-US" so server and browser render alike. */
  locale?: string;
}

const DEFAULT_LOCALE = "en-US";
const moneyFormats = new Map<string, Intl.NumberFormat>();

function moneyFormat(currency: string, locale: string): Intl.NumberFormat {
  const key = `${locale}|${currency}`;
  let nf = moneyFormats.get(key);
  if (!nf) {
    nf = new Intl.NumberFormat(locale, { style: "currency", currency });
    moneyFormats.set(key, nf);
  }
  return nf;
}

/**
 * "$25.00" from an amount in the currency's minor units (cents), as every
 * `…Cents` field of the API is. The placeholder "—" when there is no amount.
 * The minor-unit exponent is the currency's own (2 for USD, CAD and GBP).
 */
export function formatMoney(
  cents: number | null | undefined,
  currency: CurrencyCode | string = "USD",
  { locale = DEFAULT_LOCALE }: FormatOptions = {}
): string {
  if (cents == null || !Number.isFinite(cents)) return "—";
  const nf = moneyFormat((currency || "USD").toUpperCase(), locale);
  const digits = nf.resolvedOptions().maximumFractionDigits ?? 2;
  // Moving the decimal point for display, not arithmetic on a price.
  return nf.format(cents / 10 ** digits);
}

// ─── Quoted after review ─────────────────────────────────────────────────────

/**
 * What a price the shop sets after seeing the work (`price.quoted`) says in
 * place of an amount, and what a line at it says while it waits for one.
 */
export const QUOTED_PRICE_TEXT = "Quoted after review";

/**
 * Under the totals of a cart, quote or order that is paid now with some
 * lines waiting for a quote: those lines are in none of the figures, and
 * nothing of them is charged until the customer accepts the shop's quote.
 */
export const QUOTED_TOTALS_NOTE =
  "The shop will send a quote for the rest. Nothing of it is charged until you accept.";

/** After a waiting line's catalog price (`listedAmountCents`). */
export const LISTED_AMOUNT_SUFFIX = ", once the quote is accepted";

/**
 * A quote or order line waiting for the shop's quote
 * (`quoteStatus: "pending"`): one at a price the shop sets after seeing the
 * work, or one bought with it from a listing that waits as a whole (the
 * shirts whose print is quoted). Its `amountCents` is 0, which is not a
 * price: show `lineAmountText` (the catalog's `listedAmountCents` "…, once
 * the quote is accepted", else `QUOTED_PRICE_TEXT`), and add it to no
 * total. A line the shop has priced (`set`) shows its amount as any other.
 */
export const isQuotedLine = <T extends { quoteStatus?: LineQuoteStatus }>(
  line: T | null | undefined
): boolean => line?.quoteStatus === "pending";

/**
 * What an order line the customer left out of the shop's quote says in
 * place of its amount (`quoteStatus: "declined"`).
 */
export const DECLINED_LINE_TEXT = "Declined";

/**
 * An order line the customer declined: they accepted the shop's quote
 * without it. Its `amountCents` is 0 and was never charged: show
 * `DECLINED_LINE_TEXT` (struck through), never "$0.00". Only on an order,
 * never on a cart quote.
 */
export const isDeclinedLine = <T extends { quoteStatus?: LineQuoteStatus }>(
  line: T | null | undefined
): boolean => line?.quoteStatus === "declined";

/**
 * The lines paid now: those with no `quoteStatus`. On a cart quote that is
 * ordered with some lines waiting (`quoteRequest` false), every total covers
 * these alone (and the whole shipping charge).
 */
export const payNowLines = <T extends { quoteStatus?: LineQuoteStatus }>(
  lines: readonly T[]
): T[] => lines.filter((l) => l.quoteStatus == null);

/**
 * The lines waiting for the shop's quote (`isQuotedLine`): in no total, not
 * charged until the customer accepts the quote. On an order, lines the
 * quote has since priced (`set`) or left out (`declined`) are in neither
 * this nor `payNowLines`.
 */
export const waitingLines = <T extends { quoteStatus?: LineQuoteStatus }>(
  lines: readonly T[]
): T[] => lines.filter((l) => isQuotedLine(l));

/**
 * Whether a cart quote is an order with some lines waiting for a quote: the
 * checkout charges what has a price and holds the rest. Draw the cart in two
 * groups then (`cartLineGroups`). False for a quote request, where
 * everything waits and nothing is paid.
 */
export const holdsLines = (
  quote:
    | {
        quoteRequest?: boolean;
        lines?: readonly { quoteStatus?: LineQuoteStatus }[];
      }
    | null
    | undefined
): boolean =>
  quote != null &&
  quote.quoteRequest !== true &&
  hasQuotedLines(quote.lines ?? []);

/** Whether any of these lines is still to be quoted (`isQuotedLine`). */
export const hasQuotedLines = (
  lines: readonly ({ quoteStatus?: LineQuoteStatus } | null | undefined)[]
): boolean => lines.some(isQuotedLine);

/**
 * A quote or order line's amount: "$25.00"; for a line waiting for a quote,
 * "$120.00, once the quote is accepted" when the catalog priced it
 * (`listedAmountCents`), else "Quoted after review"; or "Declined" for one
 * the customer left out of the shop's quote. "—" when there is no amount.
 */
export function lineAmountText(
  line: AmountLine | null | undefined,
  currency?: CurrencyCode | string,
  options: FormatOptions & AmountOfOptions = {}
): string {
  const amount = lineAmountOf(line, options);
  switch (amount.kind) {
    case "listed":
      return (
        formatMoney(amount.cents, currency, options) + LISTED_AMOUNT_SUFFIX
      );
    case "pending":
      return QUOTED_PRICE_TEXT;
    case "declined":
      return DECLINED_LINE_TEXT;
    case "priced":
      return formatMoney(amount.cents, currency, options);
    case "unavailable":
      return "—";
  }
}

/** What a quote or order line says about its amount; the fields that decide it. */
export type AmountLine = {
  amountCents?: number;
  quoteStatus?: LineQuoteStatus;
  listedAmountCents?: number;
};

/**
 * What to show for a line's amount, decided once for every renderer
 * (`lineAmountText`, `<LineAmount>`, your own):
 *
 * - `priced`: an amount to show, `cents`.
 * - `listed`: waiting for a quote, with the catalog's price, `cents`
 *   ("$120.00, once the quote is accepted"). Not money owed.
 * - `pending`: waiting for a quote with no price ("Quoted after review").
 * - `declined`: left out of the accepted quote ("Declined"), never billed.
 * - `unavailable`: no figure yet (a quote on its way).
 */
export type LineAmountState =
  | { kind: "priced"; cents: number }
  | { kind: "listed"; cents: number }
  | { kind: "pending" }
  | { kind: "declined" }
  | { kind: "unavailable" };

export interface AmountOfOptions {
  /**
   * An add-on charged apart on some of the items: its parts. When any part
   * waits, the whole line says `pending` and each part says its own.
   */
  parts?: readonly AmountLine[];
  /** The amount to show when priced, if not the line's own (the parts summed by the quoter). */
  cents?: number | null;
}

/** Decides what a line's amount is (`LineAmountState`). */
export function lineAmountOf(
  line: AmountLine | null | undefined,
  { parts, cents }: AmountOfOptions = {}
): LineAmountState {
  if (line == null) return { kind: "unavailable" };
  if (parts?.some(isQuotedLine)) return { kind: "pending" };
  if (isQuotedLine(line))
    return line.listedAmountCents != null
      ? { kind: "listed", cents: line.listedAmountCents }
      : { kind: "pending" };
  if (isDeclinedLine(line)) return { kind: "declined" };
  const figure = cents ?? line.amountCents;
  return figure != null && Number.isFinite(figure)
    ? { kind: "priced", cents: figure }
    : { kind: "unavailable" };
}

// ─── Quote requests ──────────────────────────────────────────────────────────

/*
 * A cart the quote answers with `quoteRequest: true` is asked for at
 * checkout, not ordered: the shop prices it and sends an estimate, and the
 * customer's acceptance makes the order. Nothing is due, no card is asked
 * for, and no tax is worked out. The quote's flag is the only signal and it
 * is authoritative: never predict it from the cart's lines.
 */

/** The checkout button's text for a quote request. */
export const QUOTE_REQUEST_LABEL = "Request a quote";

/** Under a quote request's totals, for the whole cart. */
export const QUOTE_REQUEST_TERMS =
  "Nothing is charged now. The shop reviews your request and sends a quote.";

/** Where the tax row would be on a quote request: it is on the invoice. */
export const QUOTE_REQUEST_TAX_TEXT = "Tax is added on your invoice";

/** The confirmation's heading and sentence after a quote request. */
export const QUOTE_REQUESTED_TITLE = "Quote requested";
export const QUOTE_REQUESTED_TEXT = "The shop will send your quote.";

// ─── Checkout mode ───────────────────────────────────────────────────────────

/**
 * What a checkout of this cart will be, from its quote (never from the
 * cart's lines):
 *
 * - `standard`: an order, paid at checkout.
 * - `mixed`: one order; what has a price is paid now, and the lines that
 *   wait for a quote are held until the customer accepts it.
 * - `quoteRequest`: everything waits; asked for, nothing ordered or charged.
 *
 * `standard` until a quote has answered.
 */
export type CheckoutMode = "standard" | "mixed" | "quoteRequest";

export function checkoutMode(
  quote: QuoteForMode | null | undefined
): CheckoutMode {
  if (quote?.quoteRequest === true) return "quoteRequest";
  return holdsLines(quote) ? "mixed" : "standard";
}

type QuoteForMode = {
  quoteRequest?: boolean;
  lines?: readonly { quoteStatus?: LineQuoteStatus }[];
};

/** The checkout button's text: "Request a quote", or "Continue to payment". */
export const CHECKOUT_LABEL = "Continue to payment";
export const checkoutLabel = (mode: CheckoutMode): string =>
  mode === "quoteRequest" ? QUOTE_REQUEST_LABEL : CHECKOUT_LABEL;

/**
 * The sentence under a quote's totals: the request's terms, or, for an
 * order with lines held, that the rest waits for the shop's quote.
 */
export function quoteTotalsNote(
  quote: QuoteForMode | null | undefined
): string | undefined {
  const mode = checkoutMode(quote);
  if (mode === "quoteRequest") return QUOTE_REQUEST_TERMS;
  if (mode === "mixed") return QUOTED_TOTALS_NOTE;
  return undefined;
}

/**
 * Whether the totals split into "Due today" and "Invoiced later": some line
 * paid now is paid in part (a deposit) or invoiced later. Never on a quote
 * request (nothing is due), and lines waiting for a quote don't count.
 */
export function paysInParts(
  quote:
    | {
        quoteRequest?: boolean;
        lines?: readonly {
          quoteStatus?: LineQuoteStatus;
          paymentTiming?: PaymentTiming;
        }[];
      }
    | null
    | undefined
): boolean {
  if (!quote || checkoutMode(quote) === "quoteRequest") return false;
  return payNowLines(quote.lines ?? []).some(
    (l) =>
      l.paymentTiming === "deposit_at_checkout" ||
      l.paymentTiming === "invoice_later"
  );
}

/**
 * Every line of the quote waits for the shop's quote: nothing has a price
 * yet, so its subtotal and total of 0 are "not priced", never free. Draw no
 * money figure for them then; "To be quoted" says what the quote prices.
 */
export function nothingPriced(
  quote:
    { lines?: readonly { quoteStatus?: LineQuoteStatus }[] } | null | undefined
): boolean {
  const lines = quote?.lines ?? [];
  return lines.length > 0 && waitingLines(lines).length === lines.length;
}

// ─── Sizes and rates ─────────────────────────────────────────────────────────

export const LENGTH_UNITS: PricingUnit[] = ["in", "ft", "yd", "mm", "cm", "m"];
export const WEIGHT_UNITS: PricingUnit[] = ["oz", "lb", "ton", "g", "kg", "t"];

/** The units a basis is measured in: length units, or weight units. */
export function unitsForBasis(basis?: PricingBasis): PricingUnit[] {
  if (!basis || basis === "quantity") return [];
  return basis === "weight" ? WEIGHT_UNITS : LENGTH_UNITS;
}

/** The unit a size starts in for a basis. */
export function defaultUnitForBasis(
  basis?: PricingBasis
): PricingUnit | undefined {
  if (!basis || basis === "quantity") return undefined;
  return basis === "weight" ? "lb" : "ft";
}

/**
 * True when a rate charges by a measure. Not the way to ask whether a line
 * needs a size (`sizeNeeded`): a price by quantity can need one too.
 */
export const isBySize = (rate?: PricingRate | null): boolean =>
  !!rate && rate.basis !== "quantity";

/** A price, or a cart line at it, as far as a size goes. */
export type SizedPrice = Pick<Price, "rate" | "sizeBasis" | "sizeUnit">;

/**
 * What a line at this price must be measured by, and the unit to start in;
 * undefined when it needs no size. The price says so (`sizeBasis`), whether
 * it is charged by size or worked out from materials cut to each size. Only
 * a cart line kept from before prices said it is read off its rate.
 */
export function sizeNeeded(
  price: SizedPrice | undefined
): { basis: PricingBasis; unit: PricingUnit } | undefined {
  const basis = price?.sizeBasis ?? price?.rate?.basis;
  if (!basis || basis === "quantity") return undefined;
  const unit =
    price?.sizeUnit ??
    (price?.rate?.basis === basis ? price.rate.unit : undefined) ??
    defaultUnitForBasis(basis)!;
  return { basis, unit };
}

/** "sq ft", "cu yd", "ft", "lb"; empty for a count. */
export function measureUnitLabel(
  basis?: PricingBasis,
  unit?: PricingUnit
): string {
  if (!unit || !basis || basis === "quantity") return "";
  if (basis === "area") return `sq ${unit}`;
  if (basis === "volume") return `cu ${unit}`;
  return unit;
}

const num = (n: number, locale = DEFAULT_LOCALE) =>
  new Intl.NumberFormat(locale, { maximumFractionDigits: 4 }).format(n);

export const sortedTiers = (rate?: PricingRate | null): PricingTier[] =>
  [...(rate?.tiers ?? [])].sort((a, b) => (a.start ?? 0) - (b.start ?? 0));

/** "$9.00 / sq ft", "$0.05 / 10 ea", "$12.00 each". */
export function formatTier(
  tier: PricingTier,
  rate: Pick<PricingRate, "basis" | "unit">,
  currency: CurrencyCode | string = "USD",
  options: FormatOptions = {}
): string {
  const amount = formatMoney(tier.unitAmountCents ?? 0, currency, options);
  const per =
    tier.perUnits && tier.perUnits !== 1
      ? `${num(tier.perUnits, options.locale)} `
      : "";
  const unit = measureUnitLabel(rate.basis, rate.unit);
  if (!unit) return per ? `${amount} / ${per}ea` : `${amount} each`;
  return `${amount} / ${per}${unit}`;
}

/**
 * Whether a rate's tiers carry amounts to draw as a price table. A price
 * worked out from cost, or that depends on more than the quantity, carries none: show its `fromCents`
 * and let the quote say the rest.
 *
 * A margin or markup rate (`cell`) prices from a cost the shop keeps, so its
 * tiers' `unitAmountCents` are 0 placeholders, never amounts.
 */
export const rateHasAmounts = (rate?: PricingRate | null): boolean =>
  !!rate &&
  !rate.columns &&
  rate.cell !== "margin" &&
  rate.cell !== "markup" &&
  (rate.tiers ?? []).length > 0 &&
  rate.tiers.every((t) => t.unitAmountCents != null);

/** "Minimum 12 pieces" for a rate with a minimum quantity (the listing's items together). */
export function minQuantityText(
  rate?: Pick<PricingRate, "minQuantity"> | null
): string | undefined {
  return rate?.minQuantity && rate.minQuantity > 1
    ? `Minimum ${rate.minQuantity} pieces`
    : undefined;
}

/**
 * "Charged as at least 4 sq in" for a price by size with a least size per
 * piece. A smaller piece is sold all the same: never refuse one for it, or
 * change the size typed.
 */
export function minItemMeasureText(
  rate?: Pick<PricingRate, "minItemMeasure" | "basis" | "unit"> | null,
  options: FormatOptions = {}
): string | undefined {
  const unit = measureUnitLabel(rate?.basis, rate?.unit);
  return rate?.minItemMeasure && unit
    ? `Charged as at least ${num(rate.minItemMeasure, options.locale)} ${unit}`
    : undefined;
}

/** "+ $25.00 setup" for a rate with a fee charged once; the quote adds it as its own line. */
export function setupFeeText(
  rate: Pick<PricingRate, "setupCents"> | null | undefined,
  currency: CurrencyCode | string = "USD",
  options: FormatOptions = {}
): string | undefined {
  return rate?.setupCents
    ? `+ ${formatMoney(rate.setupCents, currency, options)} setup`
    : undefined;
}

/** The rate as one line: its first tier, with "from" when there are more. */
export function formatRate(
  rate: PricingRate,
  currency: CurrencyCode | string = "USD",
  options: FormatOptions = {}
): string {
  const tiers = sortedTiers(rate);
  if (tiers.length === 0) return "";
  const first = formatTier(tiers[0]!, rate, currency, options);
  const head = tiers.length > 1 ? `from ${first}` : first;
  return rate.minimumCents
    ? `${head}, ${formatMoney(rate.minimumCents, currency, options)} minimum`
    : head;
}

/** What a tier's `start` counts, for a tier table's "from" column. */
export function tierStartLabel(rate: PricingRate): string {
  if (rate.tierBy === "quantity" || rate.basis === "quantity") return "qty";
  return measureUnitLabel(rate.basis, rate.unit);
}

/** "4 × 8 ft", "3 cu yd", "120 sq ft", "2 ton". */
export function formatSize(
  size?: LineSize | null,
  options: FormatOptions = {}
): string {
  if (!size) return "";
  const n = (v: number) => num(v, options.locale);
  if (size.amount != null) {
    if (WEIGHT_UNITS.includes(size.unit))
      return `${n(size.amount)} ${size.unit}`;
    return `${n(size.amount)} ${measureUnitLabel(size.basis, size.unit) || size.unit}`;
  }
  const dims = [size.length, size.width, size.height, size.depth].filter(
    (d): d is number => d != null
  );
  if (dims.length === 0) return "";
  return `${dims.map(n).join(" × ")} ${size.unit}`;
}

/**
 * "96 sq ft at $7.50", from a quote line's `pricing`: the tier the server
 * says the line reached. "Minimum charge" when the rate's minimum set it;
 * "40 sq in at $0.25, minimum size" when each piece is smaller than the least
 * it is charged as.
 */
export function formatLinePricing(
  pricing?: LinePricing | null,
  currency: CurrencyCode | string = "USD",
  options: FormatOptions = {}
): string {
  if (!pricing) return "";
  if (pricing.minimumApplied) return "Minimum charge";
  const unit = measureUnitLabel(pricing.basis, pricing.unit);
  const units = pricing.units != null ? num(pricing.units, options.locale) : "";
  const tier = pricing.tier;
  // A tier whose figure is withheld (worked out from cost) says none.
  const at =
    tier?.unitAmountCents != null
      ? `${formatMoney(tier.unitAmountCents, currency, options)}${
          tier.perUnits && tier.perUnits !== 1
            ? ` / ${num(tier.perUnits, options.locale)}${unit ? ` ${unit}` : ""}`
            : ""
        }`
      : "";
  const what = unit ? `${units} ${unit}` : units ? `${units} ea` : "";
  const text = [what, at].filter(Boolean).join(" at ");
  if (!pricing.minItemMeasureApplied) return text;
  return text ? `${text}, minimum size` : "Minimum size";
}

// ─── Prices ──────────────────────────────────────────────────────────────────

const CADENCE_LABELS: Record<BillingCadence, string> = {
  weekly: "weekly",
  biweekly: "every 2 weeks",
  monthly: "monthly",
  quarterly: "quarterly",
  annually: "annually",
};

/** "monthly", "every 2 weeks"; "one-time" for none. */
export const cadenceLabel = (cadence?: BillingCadence | null): string =>
  cadence ? (CADENCE_LABELS[cadence] ?? cadence) : "one-time";

/**
 * What a price says it costs: its amount, or for a price with a rate the
 * rate itself ("$9.00 / sq ft", "from $12.00 each, $45.00 minimum"). A
 * rate's `unitAmountCents` is only its first tier's and is never shown alone.
 *
 * A price the server works out (a pricing matrix, a cost) carries
 * 0 in `unitAmountCents`, which does not mean free: it says "from $9.40"
 * from `fromCents`. By size that is for one unit of measure ("from $0.25 /
 * sq in"), or for one piece of the least size when there is one ("from
 * $1.00"). "Priced by size" when nothing can be said without a size.
 */
export function priceText(
  price: SizedPrice &
    Pick<Price, "unitAmountCents" | "currency" | "fromCents" | "quoted">,
  options: FormatOptions = {}
): string {
  // Its 0 means "to be quoted", never free.
  if (price.quoted) return QUOTED_PRICE_TEXT;
  const currency = price.currency ?? "USD";
  if (price.rate && rateHasAmounts(price.rate))
    return formatRate(price.rate, currency, options);
  if (price.fromCents != null && (price.rate || !price.unitAmountCents)) {
    const unit = price.rate?.minItemMeasure
      ? ""
      : measureUnitLabel(price.rate?.basis, price.rate?.unit);
    return `from ${formatMoney(price.fromCents, currency, options)}${unit && ` / ${unit}`}`;
  }
  if (sizeNeeded(price)) return "Priced by size";
  if (price.rate) return "Price on quote";
  return formatMoney(price.unitAmountCents, currency, options);
}

type CardPricing = Pick<
  Listing,
  "fromPriceCents" | "dueNowFromCents" | "currency" | "paymentTiming"
>;

/** Part of the "from" price today: more than nothing and less than it (a comparison). */
const partTodayCents = (listing: CardPricing): number | undefined => {
  const today = listing.dueNowFromCents;
  const from = listing.fromPriceCents;
  return today != null && from != null && today > 0 && today < from
    ? today
    : undefined;
};

/**
 * A grid card's price: "From $40", and "From $40 · $20 today" when checkout
 * takes part of it today. Both figures are the server's (`fromPriceCents`,
 * `dueNowFromCents`).
 */
export function cardPriceText(
  listing: CardPricing,
  options: FormatOptions = {}
): string | undefined {
  if (listing.fromPriceCents == null) return undefined;
  const money = (c: number) => formatMoney(c, listing.currency, options);
  const from = `From ${money(listing.fromPriceCents)}`;
  const today = partTodayCents(listing);
  return today != null ? `${from} · ${money(today)} today` : from;
}

/** The card's short note: "Invoiced when ready", "Deposit today", or nothing. */
export function cardTermsText(listing: CardPricing): string | undefined {
  if (listing.dueNowFromCents != null) {
    if (listing.dueNowFromCents === 0) return "Invoiced when ready";
    return partTodayCents(listing) != null ? "Deposit today" : undefined;
  }
  switch (listing.paymentTiming) {
    case "invoice_later":
      return "Invoiced when ready";
    case "deposit_at_checkout":
      return "Deposit today";
    default:
      return undefined;
  }
}

export interface PaymentTerms {
  paymentTiming?: PaymentTiming;
  deposit?: Deposit;
}

const percentText = (bps: number, locale = DEFAULT_LOCALE) =>
  new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 2,
  }).format(bps / 10000);

/**
 * "Pay a $50.00 deposit per item today, the rest invoiced later",
 * "Invoiced when ready: nothing to pay today", or nothing for an item paid in
 * full. The deposit is worded exactly as the listing serves it; what it
 * comes to for a cart is the quote's to say (`quotedTermsText`).
 */
export function paymentTermsText(
  terms: PaymentTerms,
  currency?: CurrencyCode | string,
  options: FormatOptions = {}
): string | undefined {
  switch (terms.paymentTiming) {
    case "invoice_later":
      return "Invoiced when ready: nothing to pay today";
    case "deposit_at_checkout": {
      const { deposit } = terms;
      if (deposit?.kind === "amount" && deposit.amountCents != null)
        return `Pay a ${formatMoney(deposit.amountCents, currency, options)} deposit per item today, the rest invoiced later`;
      if (deposit?.kind === "percent" && deposit.percentBps != null)
        return `Pay a ${percentText(deposit.percentBps, options.locale)} deposit today, the rest invoiced later`;
      return "Pay a deposit today, the rest invoiced later";
    }
    default:
      return undefined;
  }
}

/**
 * For an add-on paid for differently from the items it goes on
 * (`addon.paymentTiming`): "Invoiced when ready: nothing to pay today" for
 * a print invoiced later on a shirt paid now, "Paid in full today", or the
 * deposit. Nothing when the add-on is paid as the option it goes on is.
 */
export function addonTermsText(
  addon: Pick<ListingAddon, "paymentTiming" | "deposit">,
  currency?: CurrencyCode | string,
  options: FormatOptions = {}
): string | undefined {
  if (!addon.paymentTiming) return undefined;
  if (addon.paymentTiming === "full_at_checkout") return "Paid in full today";
  return paymentTermsText(addon, currency, options);
}

/** "Refundable if the order is canceled." for a listing's deposit. */
export function depositRefundText(terms: PaymentTerms): string | undefined {
  if (terms.paymentTiming !== "deposit_at_checkout" || !terms.deposit)
    return undefined;
  return terms.deposit.refundable
    ? "Refundable if the order is canceled."
    : "The deposit isn't refundable.";
}

type QuotedTerms = Pick<
  QuoteLine,
  "paymentTiming" | "dueNowCents" | "amountCents" | "depositRefundable"
>;

/** "Deposit today: $100.00 of $400.00" — both figures the quote line's. */
export function quotedTermsText(
  line: QuotedTerms,
  currency?: CurrencyCode | string,
  options: FormatOptions = {}
): string | undefined {
  switch (line.paymentTiming) {
    case "invoice_later":
      return "Invoiced when ready: nothing to pay today";
    case "deposit_at_checkout":
      return line.dueNowCents != null && line.amountCents != null
        ? `Deposit today: ${formatMoney(line.dueNowCents, currency, options)} of ${formatMoney(line.amountCents, currency, options)}`
        : undefined;
    default:
      return undefined;
  }
}

/** The refund wording for a quoted deposit line, from `depositRefundable`. */
export function quotedRefundText(line: QuotedTerms): string | undefined {
  if (
    line.paymentTiming !== "deposit_at_checkout" ||
    line.depositRefundable == null
  )
    return undefined;
  return line.depositRefundable
    ? "Refundable if the order is canceled."
    : "The deposit isn't refundable.";
}

/** "Free", or the charge and "free over $X" — both the server's figures. */
export function shippingChargeText(
  option: Pick<ShippingOption, "chargeCents" | "freeOverCents">,
  currency?: CurrencyCode | string,
  options: FormatOptions = {}
): string {
  if (!option.chargeCents) return "Free";
  const money = (c: number) => formatMoney(c, currency, options);
  return option.freeOverCents != null
    ? `${money(option.chargeCents)} · free over ${money(option.freeOverCents)}`
    : money(option.chargeCents);
}

/** Methods that bring the order to an address; a pickup takes none. */
export const isDelivered = (
  option?: Pick<ShippingOption, "kind"> | null
): boolean => option?.kind === "local_delivery" || option?.kind === "flat_rate";
