import { pickedChoices, type FieldDrafts } from "./fieldAnswers";
import {
  formatSize,
  LENGTH_UNITS,
  minItemMeasureText,
  sizeNeeded,
  unitsForBasis,
  type FormatOptions,
  type SizedPrice,
} from "./format";
import type { FormField, LineSize, PricingBasis, PricingUnit } from "./types";

/**
 * A size as a form holds it: strings, so a half-typed "4." survives. The
 * server reads `LineSize`: either dimensions or the measure itself.
 */
export interface SizeDraft {
  /** "amount": one measure ("How many sq ft?"); "dims": width × height … */
  mode: "amount" | "dims";
  unit: PricingUnit;
  amount: string;
  length: string;
  width: string;
  height: string;
  depth: string;
}

/** One of a size draft's inputs. */
export type SizeDraftField = "amount" | "length" | "width" | "height" | "depth";

export function emptySizeDraft(unit: PricingUnit): SizeDraft {
  return {
    mode: "amount",
    unit,
    amount: "",
    length: "",
    width: "",
    height: "",
    depth: "",
  };
}

const str = (n?: number) => (n == null ? "" : String(n));

/** A stored size back into the form. */
export function sizeDraftFrom(
  size: LineSize | undefined,
  fallbackUnit: PricingUnit
): SizeDraft {
  if (!size) return emptySizeDraft(fallbackUnit);
  return {
    mode: size.amount != null ? "amount" : "dims",
    unit: size.unit,
    amount: str(size.amount),
    length: str(size.length),
    width: str(size.width),
    height: str(size.height),
    depth: str(size.depth),
  };
}

const parse = (s: string): number | undefined => {
  const t = s.trim();
  if (t === "") return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
};

/**
 * The size to send for a basis, or undefined when nothing readable is typed.
 * What the server needs is the server's to check: a missing dimension comes
 * back as a 400 keyed `lines[i].size`, shown on the size input.
 */
export function sizeFromDraft(
  draft: SizeDraft,
  basis: PricingBasis
): LineSize | undefined {
  if (basis === "quantity") return undefined;
  if (basis === "length") {
    const length = parse(draft.length || draft.amount);
    return length == null ? undefined : { length, unit: draft.unit };
  }
  if (basis === "weight" || draft.mode === "amount") {
    const amount = parse(draft.amount);
    if (amount == null) return undefined;
    // A weight unit needs no basis; area and volume say which they are.
    return basis === "weight"
      ? { amount, unit: draft.unit }
      : { amount, basis, unit: draft.unit };
  }
  const width = parse(draft.width);
  const height = parse(draft.height);
  const depth = parse(draft.depth);
  if (width == null && height == null && depth == null) return undefined;
  return {
    ...(width != null ? { width } : {}),
    ...(height != null ? { height } : {}),
    ...(basis === "volume" && depth != null ? { depth } : {}),
    unit: draft.unit,
  };
}

export type SizeDraftCheck =
  | { ok: true; size: LineSize | undefined }
  | { ok: false; field: SizeDraftField; message: string };

/**
 * `sizeFromDraft`, telling "nothing typed" apart from "typed, but not a
 * size": blank is `{ ok: true, size: undefined }`; a value that is not a
 * number, or dimensions with one left blank, names the input to fix.
 */
export function checkSizeDraft(
  draft: SizeDraft,
  basis: PricingBasis
): SizeDraftCheck {
  if (basis === "quantity") return { ok: true, size: undefined };
  const fields: SizeDraftField[] =
    basis === "length"
      ? ["length"]
      : basis === "weight" || draft.mode === "amount"
        ? ["amount"]
        : basis === "volume"
          ? ["width", "height", "depth"]
          : ["width", "height"];
  const text = (f: SizeDraftField) =>
    (f === "length" ? draft.length || draft.amount : draft[f]).trim();
  if (fields.every((f) => text(f) === "")) return { ok: true, size: undefined };
  for (const f of fields) {
    const t = text(f);
    if (t === "")
      return { ok: false, field: f, message: `Enter the ${f} too.` };
    if (!Number.isFinite(Number(t)))
      return { ok: false, field: f, message: `The ${f} must be a number.` };
  }
  return { ok: true, size: sizeFromDraft(draft, basis) };
}

// ─── Sizes that have to fit ──────────────────────────────────────────────────

/** A side of something made to a size. */
export type SizeSide = "length" | "width" | "height" | "depth";
const SIDES: SizeSide[] = ["length", "width", "height", "depth"];

/** Something a line's size has to fit: the press, the place it goes at. */
export interface SizeLimit {
  name?: string;
  max: LineSize;
}

/**
 * What a line's size has to fit, all of it: the largest its option or add-on
 * is made, and the room at each choice its answers pick.
 */
export function sizeLimits({
  name,
  maxSize,
  form = [],
  answers = {},
}: {
  name?: string;
  maxSize?: LineSize;
  form?: FormField[];
  answers?: FieldDrafts;
}): SizeLimit[] {
  return [
    ...(maxSize ? [{ ...(name ? { name } : {}), max: maxSize }] : []),
    ...form.flatMap((field) =>
      pickedChoices(field, answers[field.fieldKey ?? ""]).flatMap((c) =>
        c.maxSize ? [{ name: c.label, max: c.maxSize }] : []
      )
    ),
  ];
}

const given = (n: number | undefined): n is number => n != null && n > 0;

/** The sides to ask for: every one a limit has (width and height, for a print). */
export const sizeSides = (limits: SizeLimit[]): SizeSide[] =>
  SIDES.filter((side) => limits.some((l) => given(l.max[side])));

/** Each length unit in millimeters, to hold a size in one to a limit in another. */
const MILLIMETERS: Partial<Record<PricingUnit, number>> = {
  in: 25.4,
  ft: 304.8,
  yd: 914.4,
  mm: 1,
  cm: 10,
  m: 1000,
};

/**
 * Whether the sides a size gives fit every limit. It is not turned round to
 * make it fit, as the server doesn't. The quote is still what decides.
 */
export const sizeFits = (size: LineSize, limits: SizeLimit[]): boolean =>
  limits.every(({ max }) =>
    SIDES.every((side) => {
      const a = size[side];
      const b = max[side];
      if (!given(a) || !given(b)) return true;
      const from = MILLIMETERS[size.unit];
      const to = MILLIMETERS[max.unit];
      // A hair of room for 12.7 cm against 5 in.
      return from == null || to == null || a * from <= b * to + 1e-6;
    })
  );

/** "Up to 5 × 5 in (Left chest), 12 × 15 in (Front print)". */
export const sizeRoomText = (
  limits: SizeLimit[],
  options: FormatOptions = {}
): string | undefined =>
  limits.length === 0
    ? undefined
    : `Up to ${limits
        .map((l) => formatSize(l.max, options) + (l.name ? ` (${l.name})` : ""))
        .join(", ")}`;

/** What to ask about a line's size, if anything, and what is typed so far. */
export interface SizeQuestion {
  /** Draw a size input. */
  offered: boolean;
  /** The price needs a size (`sizeNeeded`): nothing can be priced without one. */
  required: boolean;
  /** For a price that needs one: what is measured. */
  basis: PricingBasis | undefined;
  /** For a size that only has to fit: the sides to ask for. */
  sides: SizeSide[];
  /** What the input holds: as typed, or where it starts. */
  draft: SizeDraft;
  /** The size to send, or the side to fix. */
  check: SizeDraftCheck;
  /** "Up to 5 × 5 in (Left chest)". */
  roomText: string | undefined;
  /** What to say under the input: the room, and the least a piece is charged as. */
  hint: string | undefined;
}

/**
 * Whether a line takes a size, and how it reads. A price with a `sizeBasis`
 * needs one; any other takes one when its option, its add-on or a choice picked has a
 * `maxSize` (how large the artwork is). It starts at the choice's
 * `defaultSize`. That start is sent when it says every side; one that leaves
 * a side out is only a suggestion, until the shopper types.
 */
export function sizeQuestion({
  rate,
  sizeBasis,
  sizeUnit,
  name,
  maxSize,
  form = [],
  answers = {},
  draft: typed,
  locale,
}: SizedPrice & {
  name?: string;
  maxSize?: LineSize;
  form?: FormField[];
  answers?: FieldDrafts;
  /** What the shopper typed; undefined until they do. */
  draft?: SizeDraft;
  locale?: string;
}): SizeQuestion {
  const limits = sizeLimits({ name, maxSize, form, answers });
  const needed = sizeNeeded({
    ...(rate ? { rate } : {}),
    ...(sizeBasis ? { sizeBasis } : {}),
    ...(sizeUnit ? { sizeUnit } : {}),
  });
  const required = needed !== undefined;
  const basis = needed?.basis;
  const sides = required ? [] : sizeSides(limits);
  const units = required ? unitsForBasis(basis) : LENGTH_UNITS;
  const touched = typed != null && units.includes(typed.unit);
  const start = form
    .flatMap((f) => pickedChoices(f, answers[f.fieldKey ?? ""]))
    .map((c) => c.defaultSize)
    .find(
      (s): s is LineSize =>
        s != null && units.includes(s.unit) && sizeFits(s, limits)
    );
  const unit =
    needed?.unit ??
    limits.find((l) => units.includes(l.max.unit))?.max.unit ??
    "in";
  const draft: SizeDraft = touched
    ? typed
    : {
        ...(start ? sizeDraftFrom(start, unit) : emptySizeDraft(unit)),
        // A limit is on the sides, so an amount alone could not be held to it.
        ...(sides.length > 0 ||
        (required && limits.length > 0 && basis !== "weight")
          ? { mode: "dims" as const }
          : {}),
      };
  const check: SizeDraftCheck =
    required && basis
      ? { ok: true, size: sizeFromDraft(draft, basis) }
      : checkSides(draft, sides);
  const format = locale ? { locale } : {};
  const roomText = sizeRoomText(limits, format);
  return {
    offered: required || sides.length > 0,
    required,
    basis,
    sides,
    draft,
    check: check.ok || touched ? check : { ok: true, size: undefined },
    roomText,
    hint:
      [roomText, minItemMeasureText(rate, format)].filter(Boolean).join(". ") ||
      undefined,
  };
}

/** A size by its sides: none typed is no size; some typed needs them all. */
function checkSides(draft: SizeDraft, sides: SizeSide[]): SizeDraftCheck {
  if (sides.every((s) => draft[s].trim() === ""))
    return { ok: true, size: undefined };
  const size: LineSize = { unit: draft.unit };
  for (const side of sides) {
    const n = parse(draft[side]);
    if (draft[side].trim() === "")
      return { ok: false, field: side, message: `Enter the ${side} too.` };
    if (!given(n))
      return {
        ok: false,
        field: side,
        message: `The ${side} must be a number more than 0.`,
      };
    size[side] = n;
  }
  return { ok: true, size };
}
