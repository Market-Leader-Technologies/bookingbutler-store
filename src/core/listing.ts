import {
  hasRateColumns,
  isBuyablePrice,
  optionLabel,
  type CartLine,
} from "./cart";
import type { FieldDrafts } from "./fieldAnswers";
import type {
  CurrencyCode,
  LineSize,
  Listing,
  ListingAddon,
  ListingFile,
  ListingOption,
  Price,
} from "./types";

/*
 * Choosing among a listing's options ("Size: L", "Color: Red"), and turning a
 * choice into a cart line. Options are told apart by their own `id`, not the
 * product's: a product can be listed twice.
 */

type OptionLike = Pick<ListingOption, "options" | "id">;

/** The values each option name takes across a listing's options, first-seen order. */
export function optionValues(
  optionNames: string[],
  options: OptionLike[]
): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const name of optionNames) {
    const seen: string[] = [];
    for (const option of options) {
      const value = option.options?.[name];
      if (value != null && !seen.includes(value)) seen.push(value);
    }
    out[name] = seen;
  }
  return out;
}

/**
 * The option a set of choices names. Changing one selector keeps the others
 * where they can be kept: an exact match first, otherwise the first option
 * that has the value just picked.
 */
export function pickOption<T extends OptionLike>(
  options: T[],
  selection: Record<string, string>,
  changed?: string
): T | undefined {
  const matches = (option: T, keys: string[]) =>
    keys.every((key) => option.options?.[key] === selection[key]);
  const keys = Object.keys(selection);
  return (
    options.find((o) => matches(o, keys)) ??
    (changed ? options.find((o) => matches(o, [changed])) : undefined) ??
    options[0]
  );
}

/** Whether a value, with the other choices held, names an option at all. */
export function valueAvailable(
  options: OptionLike[],
  selection: Record<string, string>,
  name: string,
  value: string
): boolean {
  const wanted = { ...selection, [name]: value };
  return options.some((o) =>
    Object.keys(wanted).every((key) => o.options?.[key] === wanted[key])
  );
}

/** The listing's images for a gallery: the option's first, no repeats. */
export function listingImages(
  listing: Listing,
  option?: ListingOption
): ListingFile[] {
  return [
    ...(option?.thumbnail ? [option.thumbnail] : []),
    ...(listing.thumbnail ? [listing.thumbnail] : []),
    ...(listing.files ?? []),
  ].filter(
    (file, i, all) =>
      file.url &&
      file.contentType?.startsWith("image/") &&
      all.findIndex((f) => f.url === file.url) === i
  );
}

/** The listing's documents (anything not an image). */
export const listingDocuments = (listing: Listing): ListingFile[] =>
  (listing.files ?? []).filter(
    (f) => f.url && !f.contentType?.startsWith("image/")
  );

/**
 * A cart line for a listing, its chosen option and price. Only the ids,
 * quantity, size and answers are what checkout sends; the rest is copied for
 * the cart to show. Returns undefined when the price can't be bought.
 */
export function lineFromListing({
  listing,
  option,
  price,
  quantity = 1,
  size,
  answers,
  rateColumn,
}: {
  listing: Listing;
  option?: ListingOption;
  price: Price;
  quantity?: number;
  size?: LineSize;
  answers?: FieldDrafts;
  /** The column chosen for a price in columns (`rate.columns.values[].value`). */
  rateColumn?: string;
}): CartLine | undefined {
  if (!listing.id || !price.id || price.cadence) return undefined;
  const form = (option ? option.fields : undefined) ?? listing.fields ?? [];
  const terms = option?.paymentTiming ? option : listing;
  return {
    listingId: listing.id,
    priceId: price.id,
    quantity,
    name: listing.name ?? "Item",
    optionLabel: optionLabel(listing.optionNames ?? [], option?.options),
    unitAmountCents: price.unitAmountCents ?? 0,
    currency: price.currency ?? listing.currency ?? "USD",
    ...((option?.thumbnail?.url ?? listing.thumbnail?.url)
      ? { imageUrl: option?.thumbnail?.url ?? listing.thumbnail?.url }
      : {}),
    ...(option?.id ? { optionId: option.id } : {}),
    ...(form.length > 0 ? { form } : {}),
    ...(answers && Object.keys(answers).length > 0 ? { answers } : {}),
    ...(terms.paymentTiming ? { paymentTiming: terms.paymentTiming } : {}),
    ...(terms.deposit ? { deposit: terms.deposit } : {}),
    ...(price.rate ? { rate: price.rate } : {}),
    ...(size ? { size } : {}),
    ...(rateColumn ? { rateColumn } : {}),
  };
}

// ─── Add-ons ─────────────────────────────────────────────────────────────────

/** The price an add-on is bought at: one-time, in the cart's currency when it has one. */
export function addonPrice(
  addon: ListingAddon,
  currency?: CurrencyCode
): Price | undefined {
  const buyable = (addon.prices ?? []).filter(isBuyablePrice);
  return (
    (currency ? buyable.find((p) => p.currency === currency) : undefined) ??
    buyable[0]
  );
}

/** A listing's add-ons a shopper can take: those with a price to buy them at. */
export const listingAddons = (listing: Listing | undefined): ListingAddon[] =>
  (listing?.addons ?? []).filter((a) => addonPrice(a) != null);

/** An add-on's columns to pick from ("Ink colours": 1, 2, 3), or none. */
export const addonColumns = (price: Price | undefined) =>
  hasRateColumns(price?.rate) ? price!.rate!.columns! : undefined;

/**
 * The cart line for an add-on taken with a listing's items. It is its own
 * line, sent as `{listingId, priceId, quantity: 1, rateColumn?}`: the
 * server charges it for the listing's items in the cart and says that
 * quantity on the quote. Undefined when the add-on has no price to buy, or
 * its price is in columns and none is chosen.
 */
export function addonLine({
  listing,
  addon,
  rateColumn,
  currency,
}: {
  listing: Listing;
  addon: ListingAddon;
  rateColumn?: string;
  /** The cart's currency, to pick the add-on's price in it. */
  currency?: CurrencyCode;
}): CartLine | undefined {
  const price = addonPrice(addon, currency);
  if (!listing.id || !price?.id) return undefined;
  const columns = addonColumns(price);
  if (columns && !columns.values.some((v) => v.value === rateColumn))
    return undefined;
  return {
    listingId: listing.id,
    priceId: price.id,
    quantity: 1,
    kind: "addon",
    name: addon.name ?? "Add-on",
    optionLabel: columns && rateColumn ? `${columns.by}: ${rateColumn}` : "",
    unitAmountCents: price.unitAmountCents ?? 0,
    currency: price.currency ?? listing.currency ?? "USD",
    ...(addon.thumbnail?.url ? { imageUrl: addon.thumbnail.url } : {}),
    ...(price.rate ? { rate: price.rate } : {}),
    ...(columns && rateColumn ? { rateColumn } : {}),
    ...(addon.required ? { required: true } : {}),
  };
}

/**
 * The add-on lines a cart is missing: each required add-on of each listing
 * the cart buys from, in its first column. For an `ADDON_REQUIRED` refusal
 * (the add-on should have been locked on): add these and quote again.
 */
export function missingRequiredAddons(
  cartLines: CartLine[],
  listings: Listing[]
): CartLine[] {
  const out: CartLine[] = [];
  const currency = cartLines[0]?.currency;
  for (const listing of listings) {
    if (
      !cartLines.some((l) => l.listingId === listing.id && l.kind !== "addon")
    )
      continue;
    for (const addon of listingAddons(listing)) {
      if (!addon.required) continue;
      const price = addonPrice(addon, currency);
      const has = cartLines.some(
        (l) => l.listingId === listing.id && l.priceId === price?.id
      );
      if (has) continue;
      const line = addonLine({
        listing,
        addon,
        ...(currency ? { currency } : {}),
        ...(addonColumns(price)
          ? { rateColumn: addonColumns(price)!.values[0]!.value }
          : {}),
      });
      if (line) out.push(line);
    }
  }
  return out;
}
