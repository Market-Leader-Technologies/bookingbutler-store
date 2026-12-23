import type { components, operations, paths } from "./generated/openapi";

/*
 * Readable names for the generated schemas. Everything here is a type alias
 * of `generated/openapi.ts` (regenerate with `pnpm generate:types`), so a
 * contract change shows up as a type error rather than a silent mismatch.
 */

type S = components["schemas"];

export type { components, operations, paths };

export type Store = S["handlers.PublicStoreResponse"];
export type StoreCategory = S["handlers.PublicStoreCategoryResponse"];
export type StoreTag = S["handlers.ProductTagResponse"];
export type Listing = S["handlers.PublicListingResponse"];
export type ListingPage = S["handlers.PublicListingListResponse"];
export type ListingOption = S["handlers.PublicListingOptionResponse"];
export type ListingFile = S["handlers.PublicFileResponse"];
export type Price = S["handlers.PublicPriceResponse"];
/** An add-on a shopper can take with a listing's items (a print). */
export type ListingAddon = S["handlers.PublicListingAddonResponse"];
/** What a rate depends on besides the quantity (`axes`), and the combinations priced (`values`). */
export type PricingColumns = S["handlers.PricingColumns"];
export type PricingColumn = S["handlers.PricingColumn"];
export type PricingAxis = S["handlers.PricingAxis"];
/** A charge for some of what a line chose (a metallic ink), on top of its price. */
export type PricingExtra = S["handlers.PricingExtra"];
/** Where a quoted line is on one thing its price depends on. */
export type PricingChoice = S["handlers.PricingChoice"];
/** What one of a listing's `optionNames` may be, in the order to draw it. */
export type ListingOptionDetail = S["handlers.PublicListingOptionDetail"];
export type PricingRate = S["handlers.PricingRate"];
export type PricingTier = S["handlers.PricingTier"];
export type LinePricing = S["handlers.LinePricing"];
export type LineSize = S["LineSize"];
export type Deposit = S["handlers.ListingDepositBody"];
export type FormField = S["handlers.PublicFormFieldResponse"];
export type FieldChoice = S["handlers.PublicFormChoiceResponse"];

export type CheckoutLineRequest = S["handlers.PublicCheckoutLineRequest"];
export type CheckoutRequest = S["handlers.PublicCheckoutRequest"];
export type QuoteRequest = S["handlers.PublicCartQuoteRequest"];
export type Quote = S["handlers.PublicCartQuoteResponse"];
export type QuoteLine = S["handlers.PublicCartQuoteLine"];
export type ShippingOptionsRequest = S["handlers.PublicShippingOptionsRequest"];
export type ShippingOptions = S["handlers.PublicShippingOptionsResponse"];
export type ShippingOption = S["handlers.PublicShippingOption"];
export type OrderShipping = S["handlers.OrderShippingResponse"];
export type Address = S["models.TaxAddress"];
export type Upload = S["handlers.PublicCheckoutUploadResponse"];
export type Order = S["handlers.PublicOrderResponse"];
/**
 * What a checkout answers (202) when the cart asked the shop for a quote
 * instead of ordering: `{outcome: "quote_requested", customerEmail, shopUrl?}`.
 * No order, no token, no `checkoutUrl`: nothing was charged, and the stored
 * cart is finished. The shop sends its estimate from its own app.
 */
export type QuoteRequested = S["handlers.PublicQuoteRequestResponse"];
/** A checkout's `outcome`: `quote_requested` (an order has none). */
export type CheckoutOutcome = S["handlers.PublicCheckoutOutcome"];
/**
 * What `client.checkout` returns: an order to pay (201), or a quote request
 * (202). Tell them apart with `isQuoteRequested`.
 */
export type CheckoutResult = Order | QuoteRequested;
/** A stored cart: `{token, storeId, status, orderedAt?, updatedAt, lines}`. */
export type StoredCart = S["handlers.PublicCartResponse"];
/** A stored cart's line, with the listing's name and options as they are now. */
export type StoredCartLine = S["handlers.PublicCartLineResponse"];
export type StoredCartRequest = S["handlers.PublicCartRequest"];
export type StoredCartStatus = S["handlers.PublicCartStatus"];
/** A line of a shopper's order: the staff line without its cost. */
export type OrderLine = S["handlers.PublicOrderLineItemResponse"];

/** A 400 from any public route: `{error, code?, details?}`. */
export type ValidationErrorBody = S["handlers.ValidationErrorResponse"];
/** A 429 from any public route: `{error: "rate limit exceeded", message}`. */
export type RateLimitedBody = S["handlers.PublicRateLimitedResponse"];
/** The receipt's 409: `{error, code: "ORDER_NOT_PLACED"}`. */
export type ReceiptConflictBody = S["handlers.OrderReceiptConflictResponse"];
/** A 409 from a stored cart or the checkout: `{error, code: "CART_ORDERED"}`. */
export type ConflictErrorBody = S["handlers.ConflictErrorResponse"];
/** Any JSON error body the public routes declare (404 and 500 are `{error}`). */
export type StoreErrorBody =
  | ValidationErrorBody
  | RateLimitedBody
  | ReceiptConflictBody
  | ConflictErrorBody;

export type CurrencyCode = S["models.CurrencyCode"];
export type PaymentTiming = S["models.PaymentTiming"];
export type DepositKind = S["models.DepositKind"];
export type BillingCadence = S["models.BillingCadence"];
export type ShippingMethodKind = S["models.ShippingMethodKind"];
export type CustomFieldType = S["models.CustomFieldType"];
export type PricingBasis = S["pricing.Basis"];
export type PricingUnit = S["pricing.Unit"];
export type PricingTierMode = S["pricing.TierMode"];
export type PricingTierBy = S["pricing.TierBy"];
export type ValidationErrorCode = S["errors.ValidationErrorCode"];
export type ConflictErrorCode = S["errors.ConflictErrorCode"];
/** A quote or order line: `item`, `addon`, or `setup` (a fee charged once). */
export type LineKind = S["models.LineKind"];
/** A price: `standard` for what an option sells at, `addon` for an add-on's. */
export type PriceKind = S["models.PriceKind"];
export type OrderPaymentStatus = S["models.OrderPaymentStatus"];
/**
 * A quote or order line sold at a price the shop sets after reviewing the
 * work: `pending` while it has no amount yet (its `amountCents` is 0 and
 * means "to be quoted", never free), `set` once the shop has priced it,
 * `declined` when the customer accepted the shop's quote without it (on an
 * order only: its 0 was never charged and never will be).
 */
export type LineQuoteStatus = S["models.LineQuoteStatus"];

/** `GET /public/stores/{storeId}/listings` query: search, filter and page. */
export type ListListingsParams = NonNullable<
  paths["/api/v1/public/stores/{storeId}/listings"]["get"]["parameters"]["query"]
>;

/** Every shape the SDK knows by its string values (kept beside the types). */
export const PRICING_UNITS = [
  "in",
  "ft",
  "yd",
  "mm",
  "cm",
  "m",
  "oz",
  "lb",
  "ton",
  "g",
  "kg",
  "t",
] as const satisfies readonly PricingUnit[];
export const PRICING_BASES = [
  "quantity",
  "length",
  "area",
  "volume",
  "weight",
] as const satisfies readonly PricingBasis[];
export const PAYMENT_TIMINGS = [
  "full_at_checkout",
  "deposit_at_checkout",
  "invoice_later",
] as const satisfies readonly PaymentTiming[];
export const LINE_QUOTE_STATUSES = [
  "pending",
  "set",
  "declined",
] as const satisfies readonly LineQuoteStatus[];
export const CHECKOUT_OUTCOMES = [
  "quote_requested",
] as const satisfies readonly CheckoutOutcome[];
export const DEPOSIT_KINDS = [
  "amount",
  "percent",
] as const satisfies readonly DepositKind[];
export const CUSTOM_FIELD_TYPES = [
  "string",
  "number",
  "integer",
  "money",
  "boolean",
  "date",
  "object",
  "single_select",
  "multi_select",
  "multiline",
  "html",
  "url",
  "phone",
  "contact",
  "company",
  "user",
  "address",
  "file",
  "files",
] as const satisfies readonly CustomFieldType[];
