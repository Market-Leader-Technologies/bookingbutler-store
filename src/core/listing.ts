import {
  isAddonLine,
  isBuyablePrice,
  optionLabel,
  type CartLine,
} from "./cart";
import {
  carryDrafts,
  draftsFromFields,
  swatchColor,
  type FieldDrafts,
} from "./fieldAnswers";
import {
  askedChoices,
  defaultRateChoices,
  pricedForm,
  rateChoicesFor,
  type RateChoices,
} from "./rateChoices";
import type {
  CurrencyCode,
  FormField,
  LineSize,
  Listing,
  ListingAddon,
  ListingFile,
  ListingOption,
  ListingOptionDetail,
  Price,
} from "./types";

/*
 * Choosing among a listing's options ("Size: L", "Color: Red"), and turning a
 * choice into a cart line. Options are told apart by their own `id`, not the
 * product's: a product can be listed twice.
 */

type OptionLike = Pick<ListingOption, "options" | "id">;

/**
 * The values each option name takes across a listing's options, in the order
 * to draw them (`listing.optionDetails`: S, M, L); any it doesn't have, after
 * them, in first-seen order.
 */
export function optionValues(
  optionNames: string[],
  options: OptionLike[],
  details: ListingOptionDetail[] = []
): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const name of optionNames) {
    const seen: string[] = (
      details.find((d) => d.name === name)?.values ?? []
    ).flatMap((v) =>
      v.value != null && options.some((o) => o.options?.[name] === v.value)
        ? [v.value]
        : []
    );
    for (const option of options) {
      const value = option.options?.[name];
      if (value != null && !seen.includes(value)) seen.push(value);
    }
    out[name] = seen;
  }
  return out;
}

/** One of a listing's option names, ready to draw. */
export interface OptionPicker {
  name: string;
  /** Draw swatches: at least one value is a colour. Never told by the name. */
  swatches: boolean;
  values: {
    value: string;
    /** The colour to fill the swatch with. */
    colorHex?: string;
    /** For a value among colours that has none of its own (a heather): its picture. */
    imageUrl?: string;
  }[];
}

/** A listing's options as pickers, in order, from its `optionDetails`. */
export function optionPickers(listing: Listing | undefined): OptionPicker[] {
  const names = listing?.optionNames ?? [];
  const options = listing?.options ?? [];
  const values = optionValues(names, options, listing?.optionDetails);
  return names.map((name) => {
    const detail = listing?.optionDetails?.find((d) => d.name === name);
    const colorOf = (value: string) =>
      swatchColor(detail?.values?.find((v) => v.value === value)?.colorHex);
    const swatches = values[name]!.some((v) => colorOf(v) != null);
    return {
      name,
      swatches,
      values: values[name]!.map((value) => {
        const colorHex = colorOf(value);
        const imageUrl =
          swatches && !colorHex
            ? options.find(
                (o) => o.options?.[name] === value && o.thumbnail?.url
              )?.thumbnail?.url
            : undefined;
        return {
          value,
          ...(colorHex ? { colorHex } : {}),
          ...(imageUrl ? { imageUrl } : {}),
        };
      }),
    };
  });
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

/** What a price says about the size a line must give, kept on the line. */
const sizeAsked = ({ sizeBasis, sizeUnit }: Price) => ({
  ...(sizeBasis ? { sizeBasis } : {}),
  ...(sizeUnit ? { sizeUnit } : {}),
});

/**
 * A cart line for a listing, its chosen option and price. Only the ids,
 * quantity, size, choices and answers are what checkout sends; the rest is
 * copied for the cart to show. Returns undefined when the price can't be
 * bought.
 */
export function lineFromListing({
  listing,
  option,
  price,
  quantity = 1,
  size,
  answers,
  rateChoices,
}: {
  listing: Listing;
  option?: ListingOption;
  price: Price;
  quantity?: number;
  size?: LineSize;
  answers?: FieldDrafts;
  /** What the shopper chose for what the price asks (`rateChoicesFor(price)`). */
  rateChoices?: RateChoices;
}): CartLine | undefined {
  if (!listing.id || !price.id || price.cadence) return undefined;
  const form = pricedForm(
    (option ? option.fields : undefined) ?? listing.fields,
    price
  );
  const choices = askedChoices(price, form, rateChoices);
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
    ...(price.quoted ? { quoted: true as const } : {}),
    ...(price.rate ? { rate: price.rate } : {}),
    ...sizeAsked(price),
    ...(size ? { size } : {}),
    ...(option?.maxSize ? { maxSize: option.maxSize } : {}),
    ...(price.ask?.length ? { ask: price.ask } : {}),
    ...(choices ? { rateChoices: choices } : {}),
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

/**
 * The cart line for an add-on taken with a listing's items. It is its own
 * line, sent as `{listingId, priceId, quantity: 1, rateChoices?, size?,
 * fields?}`: the server charges it for the listing's items in the cart and
 * says that quantity on the quote. Two places are two lines, with their own
 * answers. Undefined when the add-on has no price to buy, or a picker its
 * price needs has nothing chosen; check the answers with `validateAnswers`
 * against the line's `form`.
 */
export function addonLine({
  listing,
  addon,
  rateChoices,
  form: givenForm,
  answers,
  size,
  currency,
}: {
  listing: Listing;
  addon: ListingAddon;
  /** What the shopper chose for what the price asks (`rateChoicesFor(price, addon.fields)`). */
  rateChoices?: RateChoices;
  /** The form it answers; the add-on's own (`addon.fields`) by default. */
  form?: FormField[];
  answers?: FieldDrafts;
  /** How large the artwork is, where the add-on or a place has a `maxSize`. */
  size?: LineSize;
  /** The cart's currency, to pick the add-on's price in it. */
  currency?: CurrencyCode;
}): CartLine | undefined {
  const price = addonPrice(addon, currency);
  if (!listing.id || !price?.id) return undefined;
  const form = pricedForm(givenForm ?? addon.fields, price);
  const choices = askedChoices(price, form, rateChoices);
  if (rateChoicesFor(price, form).some(({ name }) => !choices?.[name]))
    return undefined;
  return {
    ...describeAddon(listing, addon, price, form),
    ...(choices ? { rateChoices: choices } : {}),
    ...(answers && Object.keys(answers).length > 0 ? { answers } : {}),
    ...(size ? { size } : {}),
  };
}

/** What the listing says about an add-on's line, whatever was chosen. */
const describeAddon = (
  listing: Listing,
  addon: ListingAddon,
  price: Price,
  form: FormField[]
): CartLine => ({
  listingId: listing.id!,
  priceId: price.id!,
  quantity: 1,
  kind: "addon",
  name: addon.name ?? "Add-on",
  optionLabel: "",
  unitAmountCents: price.unitAmountCents ?? 0,
  currency: price.currency ?? listing.currency ?? "USD",
  ...(addon.thumbnail?.url ? { imageUrl: addon.thumbnail.url } : {}),
  // Paid apart from its items (a print invoiced later on a shirt paid now).
  ...(addon.paymentTiming ? { paymentTiming: addon.paymentTiming } : {}),
  ...(addon.paymentTiming && addon.deposit ? { deposit: addon.deposit } : {}),
  ...(price.quoted ? { quoted: true as const } : {}),
  ...(price.rate ? { rate: price.rate } : {}),
  ...sizeAsked(price),
  ...(price.ask?.length ? { ask: price.ask } : {}),
  ...(form.length > 0 ? { form } : {}),
  ...(addon.maxSize ? { maxSize: addon.maxSize } : {}),
  ...(addon.required ? { required: true } : {}),
});

/**
 * An `incomplete` line with what its listing says about it: whether it is an
 * add-on, its form (and its saved answers read back into it), what its price
 * asks, its rate and picture. The line as it was when the listing doesn't
 * have its price any more.
 */
export function completeLine(line: CartLine, listing: Listing): CartLine {
  if (listing.id !== line.listingId) return line;
  const priceIn = (prices: Price[] | undefined) =>
    prices?.find((p) => p.id === line.priceId);
  const addon = listing.addons?.find((a) => priceIn(a.prices));
  const option = listing.options?.find((o) => priceIn(o.prices));
  const price = priceIn(addon?.prices) ?? priceIn(option?.prices);
  if (!price) return line;
  const base = addon
    ? describeAddon(listing, addon, price, pricedForm(addon.fields, price))
    : lineFromListing({ listing, ...(option ? { option } : {}), price });
  if (!base) return line;
  const form = base.form ?? [];
  const read = line.fields
    ? draftsFromFields(form, line.fields, line.savedUploads)
    : { answers: carryDrafts(form, line.answers ?? {}), expired: [] };
  const choices = askedChoices(price, form, line.rateChoices);
  const expired = [...(line.expiredUploads ?? []), ...read.expired];
  return {
    ...base,
    quantity: isAddonLine(base) ? 1 : line.quantity,
    ...(line.size ? { size: line.size } : {}),
    ...(choices ? { rateChoices: choices } : {}),
    ...(Object.keys(read.answers).length > 0 ? { answers: read.answers } : {}),
    ...(expired.length > 0 ? { expiredUploads: expired } : {}),
    ...(line.unavailable ? { unavailable: true } : {}),
  };
}

/** An add-on, or one of several, only the shopper can choose. */
export interface MissingAddon {
  listing: Listing;
  /** The name of a group of which at least one must be taken ("Print method"). */
  group?: string;
  /** What there is to take: the group's add-ons, or the one that asks something. */
  addons: ListingAddon[];
}

export interface MissingAddons {
  /** Lines that can be added as they are: required, and nothing to ask. */
  lines: CartLine[];
  /** What to send the shopper to the listing's page for. */
  toChoose: MissingAddon[];
}

/** Whether the cart has an add-on of a listing, at any of its prices. */
export const hasAddon = (
  cartLines: Pick<CartLine, "listingId" | "priceId">[],
  listing: Pick<Listing, "id">,
  addon: ListingAddon
): boolean =>
  cartLines.some(
    (l) =>
      l.listingId === listing.id &&
      (addon.prices ?? []).some((p) => p.id === l.priceId)
  );

/**
 * What a cart is missing, for an `ADDON_REQUIRED` refusal. A required add-on
 * that asks nothing the shopper has to answer is a line to add, with the
 * first choices its price has. One that asks something, and a group of which
 * one must be taken, are the shopper's to choose (`toChoose`): which print
 * method, and what artwork, can't be guessed.
 */
export function missingRequiredAddons(
  cartLines: CartLine[],
  listings: Listing[]
): MissingAddons {
  const lines: CartLine[] = [];
  const toChoose: MissingAddon[] = [];
  const currency = cartLines[0]?.currency;
  for (const listing of listings) {
    if (!cartLines.some((l) => l.listingId === listing.id && !isAddonLine(l)))
      continue;
    const groups = new Map<string, ListingAddon[]>();
    for (const addon of listingAddons(listing)) {
      if (addon.requiredGroup)
        groups.set(addon.requiredGroup, [
          ...(groups.get(addon.requiredGroup) ?? []),
          addon,
        ]);
      if (!addon.required || hasAddon(cartLines, listing, addon)) continue;
      const price = addonPrice(addon, currency);
      const form = pricedForm(addon.fields, price);
      const line = form.some((f) => f.required)
        ? undefined
        : addonLine({
            listing,
            addon,
            rateChoices: defaultRateChoices(price, form),
            ...(currency ? { currency } : {}),
          });
      if (line) lines.push(line);
      else toChoose.push({ listing, addons: [addon] });
    }
    for (const [group, addons] of groups)
      if (!addons.some((a) => hasAddon(cartLines, listing, a)))
        toChoose.push({ listing, group, addons });
  }
  return { lines, toChoose };
}
