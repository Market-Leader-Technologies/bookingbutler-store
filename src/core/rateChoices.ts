import { answerValue, type FieldDrafts } from "./fieldAnswers";
import { formatMoney, type FormatOptions } from "./format";
import type {
  CurrencyCode,
  FormField,
  LinePricing,
  Price,
  PricingExtra,
  PricingRate,
} from "./types";

/*
 * What a price depends on besides the quantity. The server works out what
 * the item is (its colour, its size); the shopper is asked only what
 * `price.ask` names ("Ink colours"), by a picker or by a question of the
 * line's form (`fields[].rateChoice`). Nothing here prices anything.
 */

/** What was chosen for a price, by the name asked: `{"Ink colours": "2"}`. */
export type RateChoices = Record<string, string>;

/** A column's entry for every value not priced by itself. Never shown as is. */
export const OTHER_VALUES = "*";

/** Names and values are matched as the server matches them: ignoring case. */
const same = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

/** One thing to ask the shopper, as a picker. */
export interface RateChoice {
  /** The name to title it with, and the key in `rateChoices`. */
  name: string;
  /** The values to offer, in the rate's order. */
  values: string[];
  /** Any other value is priced too: offer "Other" with a text field. */
  other: boolean;
}

type AskingPrice = Pick<Price, "ask" | "rate">;

/** Whether a form field's answer is what the price asks, so no picker is drawn for it. */
export const answersAsk = (
  field: Pick<FormField, "rateChoice">,
  ask: string[] | undefined
): boolean =>
  field.rateChoice != null &&
  (ask ?? []).some((name) => same(name, field.rateChoice!));

const axisOf = (rate: PricingRate | undefined, name: string) =>
  rate?.columns?.axes.findIndex((a) => same(a.name, name)) ?? -1;

/** A column's entry on an axis as the values it stands for; undefined for `*`. */
function entryValues(
  rate: PricingRate,
  axis: number,
  entry: string
): string[] | undefined {
  if (entry === OTHER_VALUES) return undefined;
  const group = rate.columns!.axes[axis]!.groups?.find((g) =>
    same(g.name, entry)
  );
  return group ? group.values : [entry];
}

/**
 * The pickers a price needs: one per name in `ask`, none when there is
 * nothing to ask, even when `rate.columns` is there. A name one of `fields`
 * answers (`rateChoice`) is left to that question.
 */
export function rateChoicesFor(
  price: AskingPrice | undefined,
  fields: FormField[] = []
): RateChoice[] {
  const rate = price?.rate;
  return (price?.ask ?? [])
    .filter((name) => !fields.some((f) => answersAsk(f, [name])))
    .map((name) => {
      const axis = axisOf(rate, name);
      if (!rate || axis < 0) return { name, values: [], other: true };
      const values: string[] = [];
      let other = false;
      for (const column of rate.columns!.values) {
        const covers = entryValues(rate, axis, column.at[axis] ?? OTHER_VALUES);
        if (!covers) other = true;
        for (const v of covers ?? [])
          if (!values.some((seen) => same(seen, v))) values.push(v);
      }
      return { name, values, other };
    });
}

/**
 * Where the pickers start: the first combination the rate prices, so the
 * starting one always has a price. A name only "any other value" covers is
 * left out, for the shopper to type.
 */
export function defaultRateChoices(
  price: AskingPrice | undefined,
  fields: FormField[] = []
): RateChoices {
  const rate = price?.rate;
  const asks = rateChoicesFor(price, fields);
  if (!rate?.columns || asks.length === 0) return {};
  let best: RateChoices = {};
  for (const column of rate.columns.values) {
    const picked: RateChoices = {};
    for (const { name } of asks) {
      const axis = axisOf(rate, name);
      const value =
        axis < 0
          ? undefined
          : entryValues(rate, axis, column.at[axis] ?? OTHER_VALUES)?.[0];
      if (value !== undefined) picked[name] = value;
    }
    const n = Object.keys(picked).length;
    if (n === asks.length) return picked;
    if (n > Object.keys(best).length) best = picked;
  }
  return best;
}

/** `choices` with only what the price's pickers ask, blanks left out: what may be sent. */
export function askedChoices(
  price: AskingPrice | undefined,
  fields: FormField[],
  choices: RateChoices | undefined
): RateChoices | undefined {
  const out: RateChoices = {};
  for (const { name } of rateChoicesFor(price, fields)) {
    const value = choices?.[name]?.trim();
    if (value) out[name] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * The form as this price needs it: a question that answers the price is
 * required, whether or not the shop marked it so, since nothing can be
 * priced without it.
 */
export const pricedForm = (
  fields: FormField[] | undefined,
  price: Pick<Price, "ask"> | undefined
): FormField[] =>
  (fields ?? []).map((f) =>
    !f.required && answersAsk(f, price?.ask) ? { ...f, required: true } : f
  );

/** What a line's price asks that nothing answers yet, by the name to show. */
export function missingRateChoices(line: {
  ask?: string[];
  rateChoices?: RateChoices;
  form?: FormField[];
  answers?: FieldDrafts;
}): string[] {
  return (line.ask ?? []).flatMap((name) => {
    const field = line.form?.find((f) => answersAsk(f, [name]));
    if (!field) return line.rateChoices?.[name]?.trim() ? [] : [name];
    const { value } = answerValue(field, line.answers?.[field.fieldKey!], 0);
    return value === undefined ? [field.name || name] : [];
  });
}

/** Choices as one comparable string, whatever their order; empty for none. */
export const rateChoicesKey = (choices: RateChoices | undefined): string => {
  const entries = Object.entries(choices ?? {}).sort(([a], [b]) =>
    a < b ? -1 : 1
  );
  return entries.length > 0 ? JSON.stringify(entries) : "";
};

/** "Ink colours: 2", in the order asked. */
export const rateChoicesText = (choices: RateChoices | undefined): string =>
  Object.entries(choices ?? {})
    .map(([name, value]) => `${name}: ${value}`)
    .join(" · ");

// ─── Extras ──────────────────────────────────────────────────────────────────

/**
 * The extra charge a form's choice carries (a metallic ink), if any. It is
 * the extra for the attribute the question's choices come from that covers
 * this choice, whatever the case of either. A question that names no
 * attribute carries none.
 */
export function choiceExtra(
  rate: Pick<PricingRate, "extras"> | undefined,
  field: FormField,
  label: string
): PricingExtra | undefined {
  const { attribute } = field;
  if (!attribute) return undefined;
  return rate?.extras?.find(
    (e) => same(e.attribute, attribute) && e.values.some((v) => same(v, label))
  );
}

const extraAmounts = (
  extra: { unitAmountCents?: number; setupCents?: number },
  currency: CurrencyCode | string | undefined,
  options: FormatOptions
): string =>
  [
    extra.unitAmountCents
      ? `+${formatMoney(extra.unitAmountCents, currency, options)}`
      : "",
    extra.setupCents
      ? `+${formatMoney(extra.setupCents, currency, options)} setup`
      : "",
  ]
    .filter(Boolean)
    .join(", ");

/** "+$0.50, +$10.00 setup" beside a choice that costs extra; the quote adds it. */
export function choiceExtraText(
  price: Pick<Price, "rate" | "currency"> | undefined,
  field: FormField,
  label: string,
  options: FormatOptions = {}
): string | undefined {
  const extra = choiceExtra(price?.rate, field, label);
  return (extra && extraAmounts(extra, price?.currency, options)) || undefined;
}

/** "Premium ink +$0.50, +$10.00 setup": the extras a quoted line was charged. */
export const pricingExtrasText = (
  pricing: LinePricing | null | undefined,
  currency?: CurrencyCode | string,
  options: FormatOptions = {}
): string =>
  (pricing?.extras ?? [])
    .map((e) =>
      [
        (e.count ?? 1) > 1 ? `${e.count} × ${e.name}` : e.name,
        extraAmounts(e, currency, options),
      ]
        .filter(Boolean)
        .join(" ")
    )
    .join("; ");
