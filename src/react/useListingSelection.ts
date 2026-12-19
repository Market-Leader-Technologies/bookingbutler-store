"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  addonLine,
  addonPrice,
  askedChoices,
  buyablePrice,
  carryDrafts,
  defaultRateChoices,
  depositRefundText,
  isBuyablePrice,
  lineFromListing,
  lineNeedsChoice,
  lineNeedsSize,
  listingAddons,
  listingImages,
  MAX_LINE_QUANTITY,
  minItemMeasureText,
  minQuantityText,
  missingRateChoices,
  optionPickers,
  paymentTermsText,
  pickOption,
  pricedForm,
  rateChoicesFor,
  refusalMessage,
  setupFeeText,
  sizeNeeded,
  sizeQuestion,
  uploadsIn,
  validateAnswers,
  type CartLine,
  type CartResult,
  type CartUpload,
  type FieldDrafts,
  type FieldErrors,
  type FormField,
  type LineSize,
  type Listing,
  type ListingAddon,
  type ListingFile,
  type ListingOption,
  type ListingOptionDetail,
  type OptionPicker,
  type Price,
  type PricingBasis,
  type PricingRate,
  type RateChoice,
  type RateChoices,
  type SizedPrice,
  type SizeDraft,
  type SizeQuestion,
} from "@bookingbutler/store";
import { useCart } from "./useCart";
import { useLocale } from "./useCart";

/**
 * One taking of an add-on: a print at one place, with its own answers. An
 * add-on that asks something can be taken more than once (front and back).
 */
export interface AddonEntry {
  key: string;
  /** The pickers its price needs (`rateChoicesFor`). */
  asks: RateChoice[];
  /** What is chosen for each; blank while "Other" is being typed. */
  rateChoices: RateChoices;
  setRateChoice(name: string, value: string): void;
  /** Its own form: the artwork, the place, the inks. */
  form: FormField[];
  answers: FieldDrafts;
  setAnswers(answers: FieldDrafts): void;
  answerErrors: FieldErrors;
  /** Whether it takes a size, and how it reads so far. */
  size: SizeQuestion;
  setSizeDraft(draft: SizeDraft): void;
  sizeError: string | null;
  uploading: boolean;
  setUploading(busy: boolean): void;
  /** The line it goes in the cart as; undefined while a choice is missing. */
  line: CartLine | undefined;
  remove(): void;
}

/** An add-on offered with the listing, as the shopper has it now. */
export interface AddonChoice {
  /** A key for the add-on (its product id, or its place). */
  key: string;
  addon: ListingAddon;
  /** The price it is bought at. */
  price: Price;
  /** Taken with what is being added (`entries` has one). */
  chosen: boolean;
  required: boolean;
  /** Can't be left off: required, and the cart has none for this listing yet. */
  locked: boolean;
  /** The group of which the cart needs at least one ("Print method"). */
  group: string | undefined;
  /** Each time it is taken with what is being added. */
  entries: AddonEntry[];
  /**
   * Its lines already in the cart. An add-on goes on every one of the
   * listing's items, so these go on what is being added too.
   */
  inCart: CartLine[];
  /** It asks something, so taking it again is another place, not the same line. */
  repeatable: boolean;
  /** Take it once more. */
  addAnother(): void;
}

/** Add-ons of which the cart must have at least one. */
export interface AddonGroup {
  name: string;
  addons: AddonChoice[];
  /** None is taken yet, so this can't be added. */
  missing: boolean;
}

export type AddResult =
  | { ok: true; result: CartResult }
  | { ok: false; message: string; result?: CartResult };

export interface ListingSelection {
  listing: Listing | undefined;
  optionNames: string[];
  /** Each option name's values, in the order to draw them. */
  values: Record<string, string[]>;
  /** What the options are picked by, as the listing says (`optionDetails`). */
  optionDetails: ListingOptionDetail[];
  /** The same, ready to draw: buttons or swatches, each value's colour. */
  pickers: OptionPicker[];
  selection: Record<string, string>;
  selected: ListingOption | undefined;
  /** Options with the same choices told apart by price (one product, two prices). */
  twins: ListingOption[];
  /** Pick a value for one option name; the others are kept where they can be. */
  choose(name: string, value: string): void;
  chooseOption(option: ListingOption | undefined): void;
  /** Whether a value, with the other choices held, names an option at all. */
  isAvailable(name: string, value: string): boolean;
  images: ListingFile[];
  /** The price shown: the one-time price for sale, else the first. */
  price: Price | undefined;
  /** The one-time price checkout can buy; undefined for subscription-only. */
  forSale: Price | undefined;
  subscriptionOnly: boolean;
  /** The chosen option's own rate: another option's can differ. */
  rate: PricingRate | undefined;
  /** The pickers the price needs, beside the listing's options. */
  asks: RateChoice[];
  rateChoices: RateChoices;
  setRateChoice(name: string, value: string): void;
  /** "Minimum 12 pieces": for the listing's items together, not one size. */
  minQuantityText: string | undefined;
  /** "Charged as at least 4 sq in": said by the size, and no reason to refuse one. */
  minItemMeasureText: string | undefined;
  /** "+ $25.00 setup": a fee the quote adds once. */
  setupText: string | undefined;
  /** The listing's add-ons, each as the shopper has it now. */
  addons: AddonChoice[];
  /** The add-ons of which at least one must be taken, by group (also in `addons`). */
  addonGroups: AddonGroup[];
  /** Take or leave an add-on (a `locked` one stays taken). */
  setAddonChosen(key: string, chosen: boolean): void;
  /** The price needs a size (`sizeNeeded(price)`). */
  bySize: boolean;
  /** What that size measures; undefined when the price needs none. */
  basis: PricingBasis | undefined;
  /** Whether the item takes a size (its price needs one, or room to fit in). */
  sizeQuestion: SizeQuestion;
  /** The size as typed (half-typed "4." kept). */
  sizeDraft: SizeDraft;
  setSizeDraft(draft: SizeDraft): void;
  /** The size as sent; undefined until it reads as one. */
  size: LineSize | undefined;
  sizeError: string | null;
  quantityText: string;
  setQuantityText(text: string): void;
  quantity: number;
  quantityValid: boolean;
  /** The chosen option's form (or the listing's). */
  form: FormField[];
  answers: FieldDrafts;
  setAnswers(answers: FieldDrafts): void;
  answerErrors: FieldErrors;
  uploading: boolean;
  setUploading(busy: boolean): void;
  /**
   * Files already sent for this order (here or in the cart). One may answer
   * several lines, so offer them before asking for the same file again.
   */
  uploads: CartUpload[];
  /** "Pay a $50.00 deposit per item today…" as the listing words it. */
  termsText: string | undefined;
  refundText: string | undefined;
  /** What `add()` puts in the cart: the item, then its add-ons. */
  lines: CartLine[];
  /** What is still needed before there is a price ("Enter the size to see the price."). */
  priceHint: string | undefined;
  canAdd: boolean;
  /** Checks the size, choices and answers, then adds the lines to the cart. */
  add(): AddResult;
  /** The last add's outcome, until something changes. */
  added: AddResult | null;
  /** A key that changes with the chosen option, for an upload to tell forms apart. */
  formKey: string;
}

interface EntryState {
  id: number;
  choices: RateChoices;
  answers: FieldDrafts;
  errors: FieldErrors;
  size?: SizeDraft;
  sizeError: string | null;
  uploading: boolean;
}

const freshEntry = (id: number): EntryState => ({
  id,
  choices: {},
  answers: {},
  errors: {},
  sizeError: null,
  uploading: false,
});

/** What was chosen, where the price still offers it; its first combination elsewhere. */
function currentChoices(
  asks: RateChoice[],
  picked: RateChoices,
  defaults: RateChoices
): RateChoices {
  const out: RateChoices = {};
  for (const { name, values, other } of asks) {
    const mine = picked[name];
    const value =
      mine !== undefined && (mine === "" || other || values.includes(mine))
        ? mine
        : defaults[name];
    if (value !== undefined) out[name] = value;
  }
  return out;
}

/** What a price says about a size, for `sizeQuestion`. */
const sizedPrice = (p: Price | undefined): SizedPrice => ({
  ...(p?.rate ? { rate: p.rate } : {}),
  ...(p?.sizeBasis ? { sizeBasis: p.sizeBasis } : {}),
  ...(p?.sizeUnit ? { sizeUnit: p.sizeUnit } : {}),
});

const NEEDS_FIXING = "Some details need fixing before this goes in the cart.";

/**
 * Everything a listing page needs to choose an option, a size, a quantity
 * and answers, and add the line: the state `ListingDetail` draws, for a site
 * that draws its own.
 */
export function useListingSelection(
  listing: Listing | undefined
): ListingSelection {
  const cart = useCart();
  const locale = useLocale();
  const [selection, setSelection] = useState<Record<string, string>>({});
  const [optionId, setOptionId] = useState<string | undefined>();
  const [answers, setAnswersState] = useState<FieldDrafts>({});
  const [answerErrors, setAnswerErrors] = useState<FieldErrors>({});
  const [uploading, setUploading] = useState(false);
  const [quantityText, setQuantityTextState] = useState("1");
  const [sizeState, setSizeState] = useState<{
    basis: PricingBasis | undefined;
    draft: SizeDraft;
  } | null>(null);
  const [sizeError, setSizeError] = useState<string | null>(null);
  const [added, setAdded] = useState<AddResult | null>(null);
  const [itemChoices, setItemChoices] = useState<RateChoices>({});
  /** By add-on key; a locked add-on with none yet stands at one fresh entry. */
  const [entries, setEntries] = useState<Record<string, EntryState[]>>({});
  const nextEntry = useRef(1);

  // A new listing starts over at its first option.
  const listingId = listing?.id;
  useEffect(() => {
    const first = listing?.options?.[0];
    setSelection({ ...(first?.options ?? {}) });
    setOptionId(first?.id);
    setAnswersState({});
    setAnswerErrors({});
    setQuantityTextState("1");
    setSizeState(null);
    setSizeError(null);
    setAdded(null);
    setItemChoices({});
    setEntries({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listingId]);

  const optionNames = useMemo(() => listing?.optionNames ?? [], [listing]);
  const options = useMemo(() => listing?.options ?? [], [listing]);
  const pickers = useMemo(() => optionPickers(listing), [listing]);
  const values = useMemo(
    () =>
      Object.fromEntries(
        pickers.map((p) => [p.name, p.values.map((v) => v.value)])
      ),
    [pickers]
  );
  const selected = options.length
    ? (options.find((o) => o.id && o.id === optionId) ??
      pickOption(options, selection))
    : undefined;
  const twins = selected
    ? options.filter((o) =>
        optionNames.every((n) => o.options?.[n] === selected.options?.[n])
      )
    : [];
  const terms = selected?.paymentTiming ? selected : (listing ?? {});

  const chooseOption = useCallback(
    (option: ListingOption | undefined) => {
      setOptionId(option?.id);
      const nextForm =
        (option ? option.fields : undefined) ?? listing?.fields ?? [];
      setAnswersState((prev) => carryDrafts(nextForm, prev));
      setAnswerErrors({});
      setAdded(null);
      setSizeError(null);
    },
    [listing]
  );

  const choose = useCallback(
    (name: string, value: string) => {
      const next = { ...selection, [name]: value };
      const option = pickOption(options, next, name);
      setSelection({ ...(option?.options ?? next) });
      chooseOption(option);
    },
    [selection, options, chooseOption]
  );

  const forSale = buyablePrice(selected?.prices, cart.currency);
  const price = forSale ?? selected?.prices?.[0];
  const subscriptionOnly = Boolean(price && !isBuyablePrice(price));
  const quantity = Number(quantityText);
  const quantityValid =
    Number.isInteger(quantity) &&
    quantity >= 1 &&
    quantity <= MAX_LINE_QUANTITY;
  const form = pricedForm(
    (selected ? selected.fields : undefined) ?? listing?.fields,
    forSale
  );

  // Each option's price carries its own part of the rate, so what it asks
  // and offers is read from the chosen option's.
  const rate = forSale?.rate;
  const asks = rateChoicesFor(forSale, form);
  const rateChoices = currentChoices(
    asks,
    itemChoices,
    defaultRateChoices(forSale, form)
  );

  // A size is kept across options priced on the same basis; another basis
  // (or a unit the basis does not take) starts over.
  const basis = sizeNeeded(forSale)?.basis;
  const itemSize = sizeQuestion({
    ...sizedPrice(forSale),
    ...(listing?.name ? { name: listing.name } : {}),
    ...(selected?.maxSize ? { maxSize: selected.maxSize } : {}),
    form,
    answers,
    ...(sizeState && sizeState.basis === basis
      ? { draft: sizeState.draft }
      : {}),
    locale,
  });
  const size =
    itemSize.offered && itemSize.check.ok ? itemSize.check.size : undefined;

  const line =
    listing && forSale
      ? lineFromListing({
          listing,
          ...(selected ? { option: selected } : {}),
          price: forSale,
          quantity: quantityValid ? quantity : 1,
          ...(size ? { size } : {}),
          rateChoices,
          answers: carryDrafts(form, answers),
        })
      : undefined;

  const changeEntries = (
    key: string,
    starting: EntryState[],
    change: (list: EntryState[]) => EntryState[]
  ) => {
    setEntries((prev) => {
      const list = prev[key]?.length ? prev[key] : starting;
      const next = change(list);
      return next === list ? prev : { ...prev, [key]: next };
    });
  };

  const addons: AddonChoice[] = listingAddons(listing).flatMap((addon, i) => {
    const p = addonPrice(addon, forSale?.currency ?? cart.currency);
    if (!p || !listing) return [];
    const key = addon.productId ?? String(i);
    const inCart = cart.lines.filter(
      (l) =>
        l.listingId === listing.id &&
        (addon.prices ?? []).some((x) => x.id === l.priceId)
    );
    const required = addon.required === true;
    const locked = required && inCart.length === 0;
    const starting = locked ? [freshEntry(0)] : [];
    const stored = entries[key];
    const states = locked && stored?.length === 0 ? starting : stored;
    const addonForm = pricedForm(addon.fields, p);
    const addonAsks = rateChoicesFor(p, addonForm);
    const defaults = defaultRateChoices(p, addonForm);
    const patch = (id: number, next: Partial<EntryState>) =>
      changeEntries(key, starting, (list) =>
        list.some(
          (e) =>
            e.id === id &&
            (Object.keys(next) as (keyof EntryState)[]).some(
              (k) => e[k] !== next[k]
            )
        )
          ? list.map((e) => (e.id === id ? { ...e, ...next } : e))
          : list
      );
    return [
      {
        key,
        addon,
        price: p,
        required,
        locked,
        chosen: (states ?? starting).length > 0,
        group: addon.requiredGroup || undefined,
        inCart,
        repeatable: addonForm.length > 0 || addonAsks.length > 0,
        addAnother: () => {
          const id = nextEntry.current++;
          changeEntries(key, starting, (list) => [...list, freshEntry(id)]);
          setAdded(null);
        },
        entries: (states ?? starting).map((e): AddonEntry => {
          const choices = currentChoices(addonAsks, e.choices, defaults);
          const question = sizeQuestion({
            ...sizedPrice(p),
            ...(addon.name ? { name: addon.name } : {}),
            ...(addon.maxSize ? { maxSize: addon.maxSize } : {}),
            form: addonForm,
            answers: e.answers,
            ...(e.size ? { draft: e.size } : {}),
            locale,
          });
          const entrySize =
            question.offered && question.check.ok
              ? question.check.size
              : undefined;
          return {
            key: `${key}-${e.id}`,
            asks: addonAsks,
            rateChoices: choices,
            setRateChoice: (name, value) => {
              patch(e.id, { choices: { ...e.choices, [name]: value } });
              setAdded(null);
            },
            form: addonForm,
            answers: e.answers,
            setAnswers: (next) => {
              patch(e.id, {
                answers: next,
                sizeError: null,
                ...(Object.keys(e.errors).length
                  ? { errors: validateAnswers(addonForm, next) }
                  : {}),
              });
              setAdded(null);
            },
            answerErrors: e.errors,
            size: question,
            setSizeDraft: (draft) => {
              patch(e.id, { size: draft, sizeError: null });
              setAdded(null);
            },
            sizeError: e.sizeError,
            uploading: e.uploading,
            setUploading: (busy) => patch(e.id, { uploading: busy }),
            line: addonLine({
              listing,
              addon,
              rateChoices: choices,
              answers: carryDrafts(addonForm, e.answers),
              ...(entrySize ? { size: entrySize } : {}),
              ...(forSale?.currency ? { currency: forSale.currency } : {}),
            }),
            remove: () => {
              changeEntries(key, starting, (list) =>
                list.filter((x) => x.id !== e.id)
              );
              setAdded(null);
            },
          };
        }),
      },
    ];
  });

  const addonGroups: AddonGroup[] = [];
  for (const a of addons) {
    if (!a.group) continue;
    let group = addonGroups.find((g) => g.name === a.group);
    if (!group)
      addonGroups.push((group = { name: a.group, addons: [], missing: true }));
    group.addons.push(a);
    if (a.chosen || a.inCart.length > 0) group.missing = false;
  }
  const missingGroup = addonGroups.find((g) => g.missing);
  const taken = addons.flatMap((a) => a.entries.map((entry) => ({ a, entry })));
  const busy = uploading || taken.some(({ entry }) => entry.uploading);

  /** The first thing a line's price asks that is still blank, to name it. */
  const itemMissing = line ? missingRateChoices(line) : [];
  const entryMissing = taken.flatMap(({ a, entry }) =>
    missingRateChoices({
      ...(a.price.ask ? { ask: a.price.ask } : {}),
      rateChoices: askedChoices(a.price, entry.form, entry.rateChoices) ?? {},
      form: entry.form,
      answers: entry.answers,
    }).map((name) => ({ name, addon: a.addon.name ?? "the add-on" }))
  );
  // What is in the cart already is priced with this, so it has to be whole.
  const unfinished = addons
    .flatMap((a) => a.inCart)
    .find((l) => lineNeedsSize(l) || lineNeedsChoice(l));
  const priceHint = !forSale
    ? undefined
    : itemSize.required && !size
      ? "Enter the size to see the price."
      : itemMissing.length > 0
        ? `Choose ${itemMissing[0]} to see the price.`
        : entryMissing.length > 0
          ? `Choose ${entryMissing[0]!.name} for ${entryMissing[0]!.addon} to see the price.`
          : taken.some(({ entry }) => entry.size.required && !entry.line?.size)
            ? "Enter each add-on's size to see the price."
            : missingGroup
              ? `Choose at least one ${missingGroup.name} to see the price.`
              : unfinished
                ? `Finish ${unfinished.name} in your cart to see the price.`
                : undefined;

  const add = (): AddResult => {
    const fail = (message: string): AddResult => {
      const r: AddResult = { ok: false, message };
      setAdded(r);
      return r;
    };
    if (!listing || !forSale || !line)
      return fail("This can't be bought online here.");
    if (!quantityValid)
      return fail(`Enter a quantity from 1 to ${MAX_LINE_QUANTITY}.`);
    if (busy) return fail("Wait for the upload to finish.");

    // Everything wrong is said at once, each on its own input.
    const errors = validateAnswers(form, answers);
    setAnswerErrors(errors);
    const sizeMissing = itemSize.required && !size;
    const itemSizeError = sizeMissing
      ? "Enter the size you need."
      : itemSize.offered && !itemSize.check.ok
        ? itemSize.check.message
        : null;
    setSizeError(itemSizeError);
    let entriesBad = false;
    for (const a of addons) {
      if (a.entries.length === 0) continue;
      const found = a.entries.map((entry) => ({
        errors: validateAnswers(entry.form, entry.answers),
        sizeError:
          entry.size.required && entry.size.check.ok && !entry.size.check.size
            ? "Enter the size you need."
            : entry.size.offered && !entry.size.check.ok
              ? entry.size.check.message
              : null,
      }));
      if (found.some((f) => Object.keys(f.errors).length > 0 || f.sizeError))
        entriesBad = true;
      changeEntries(a.key, a.locked ? [freshEntry(0)] : [], (list) =>
        list.map((e, i) => ({ ...e, ...found[i] }))
      );
    }
    if (sizeMissing)
      return fail("Enter the size before this goes in the cart.");
    if (itemSizeError || Object.keys(errors).length > 0 || entriesBad)
      return fail(NEEDS_FIXING);
    if (itemMissing.length > 0)
      return fail(`Choose ${itemMissing[0]} before this goes in the cart.`);
    if (entryMissing.length > 0)
      return fail(
        `Choose ${entryMissing[0]!.name} for ${entryMissing[0]!.addon}.`
      );
    if (missingGroup) return fail(`Choose at least one ${missingGroup.name}.`);
    const extras: CartLine[] = [];
    for (const { a, entry } of taken) {
      if (!entry.line)
        return fail(
          `${a.addon.name ?? "An add-on"} can't be bought online here.`
        );
      extras.push(entry.line);
    }
    const result = extras.length
      ? cart.addMany([line, ...extras])
      : cart.add(line);
    const outcome: AddResult = result.ok
      ? { ok: true, result }
      : { ok: false, message: refusalMessage(result.refusal), result };
    setAdded(outcome);
    if (result.ok) {
      setQuantityTextState("1");
      // The next one gets its own answers: two shirts, two logos. Its
      // add-ons are in the cart now, and go on every one of these.
      setAnswersState({});
      setEntries({});
    }
    return outcome;
  };

  return {
    listing,
    optionNames,
    values,
    optionDetails: listing?.optionDetails ?? [],
    pickers,
    selection,
    selected,
    twins,
    choose,
    chooseOption,
    isAvailable: (name, value) => {
      const wanted = { ...selection, [name]: value };
      return options.some((o) =>
        Object.keys(wanted).every((k) => o.options?.[k] === wanted[k])
      );
    },
    images: listing ? listingImages(listing, selected) : [],
    price,
    forSale,
    subscriptionOnly,
    rate,
    asks,
    rateChoices,
    setRateChoice: (name, value) => {
      setItemChoices((prev) => ({ ...prev, [name]: value }));
      setAdded(null);
    },
    minQuantityText: minQuantityText(rate),
    minItemMeasureText: minItemMeasureText(rate, { locale }),
    setupText: setupFeeText(rate, forSale?.currency, { locale }),
    addons,
    addonGroups,
    setAddonChosen: (key, chosen) => {
      const a = addons.find((x) => x.key === key);
      if (!a || a.chosen === chosen || (a.locked && !chosen)) return;
      const id = nextEntry.current++;
      setEntries((prev) => ({
        ...prev,
        [key]: chosen ? [freshEntry(id)] : [],
      }));
      setAdded(null);
    },
    bySize: itemSize.required,
    basis,
    sizeQuestion: itemSize,
    sizeDraft: itemSize.draft,
    setSizeDraft: (draft) => {
      setSizeState({ basis, draft });
      setSizeError(null);
      setAdded(null);
    },
    size,
    sizeError,
    quantityText,
    setQuantityText: (text) => {
      setQuantityTextState(text);
      setAdded(null);
    },
    quantity,
    quantityValid,
    form,
    answers,
    setAnswers: (next) => {
      setAnswersState(next);
      setAdded(null);
      if (Object.keys(answerErrors).length)
        setAnswerErrors(validateAnswers(form, next));
    },
    answerErrors,
    uploading: busy,
    setUploading,
    uploads: uploadsIn([
      answers,
      ...taken.map(({ entry }) => entry.answers),
      ...cart.lines.map((l) => l.answers),
    ]),
    termsText: paymentTermsText(terms, price?.currency, { locale }),
    refundText: depositRefundText(terms),
    lines: line
      ? [line, ...taken.flatMap(({ entry }) => entry.line ?? [])]
      : [],
    priceHint,
    canAdd: Boolean(listing && forSale && quantityValid && !busy),
    add,
    added,
    formKey: `${listing?.id ?? ""}:${selected?.id ?? ""}`,
  };
}
