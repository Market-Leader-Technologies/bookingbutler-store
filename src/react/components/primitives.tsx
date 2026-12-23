"use client";

import {
  Fragment,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  choiceExtraText,
  choiceKeyFor,
  fieldChoices,
  formatMoney,
  formatTier,
  isQuotedLine,
  isUpload,
  LENGTH_UNITS,
  measureUnitLabel,
  moneyDecimals,
  DECLINED_LINE_TEXT,
  lineAmountOf,
  type AmountLine,
  LISTED_AMOUNT_SUFFIX,
  QUOTED_PRICE_TEXT,
  rateHasAmounts,
  sortedTiers,
  tierStartLabel,
  unitsForBasis,
  UPLOAD_ACCEPT,
  type CartUpload,
  type Choice,
  type CurrencyCode,
  type FieldDraft,
  type FieldDrafts,
  type FieldErrors,
  type FormField,
  type LineQuoteStatus,
  type Price,
  type PricingBasis,
  type PricingRate,
  type PricingUnit,
  type RateChoice,
  type SizeDraft,
  type SizeDraftField,
  type SizeSide,
  type UploadFile,
} from "@bookingbutler/store";
import { useStoreContext } from "../context";
import { useLocale } from "../useCart";

/** Joins class names, dropping blanks. */
export const cx = (...names: (string | false | null | undefined)[]) =>
  names.filter(Boolean).join(" ");

/** An amount from the server, formatted; "—" when there is none. */
export function Money({
  cents,
  currency,
  className,
}: {
  cents: number | null | undefined;
  currency?: CurrencyCode | string;
  className?: string;
}) {
  const locale = useLocale();
  return (
    <span className={cx("bb-money", className)}>
      {formatMoney(cents, currency, { locale })}
    </span>
  );
}

/**
 * A quote or order line's amount: the server's figure; while it waits for a
 * quote, its catalog price "…, once the quote is accepted" or "Quoted after
 * review" (its 0 is never free); or
 * "Declined", struck through, for an order line the customer left out of
 * the shop's quote.
 */
export function LineAmount({
  line,
  parts,
  cents,
  currency,
  className,
}: {
  line: AmountLine;
  /** An add-on charged apart on some of the items: its parts (any waiting makes the line wait). */
  parts?: readonly AmountLine[];
  /** The amount to show when priced, if not the line's own (an add-on's parts summed). */
  cents?: number | null;
  currency?: CurrencyCode | string;
  className?: string;
}) {
  const amount = lineAmountOf(line, { parts, cents });
  switch (amount.kind) {
    case "listed":
      // Priced by the catalog, but waiting with its listing for the quote.
      return (
        <span className={cx("bb-quoted", className)} data-state="listed">
          <Money cents={amount.cents} currency={currency} />
          {LISTED_AMOUNT_SUFFIX}
        </span>
      );
    case "pending":
      return (
        <span className={cx("bb-quoted", className)} data-state="quoted">
          {QUOTED_PRICE_TEXT}
        </span>
      );
    case "declined":
      return (
        <span className={cx("bb-declined", className)} data-state="declined">
          {DECLINED_LINE_TEXT}
        </span>
      );
    case "priced":
      return (
        <Money cents={amount.cents} currency={currency} className={className} />
      );
    case "unavailable":
      return (
        <Money cents={undefined} currency={currency} className={className} />
      );
  }
}

/** A small spinner with an accessible name. */
export function Spinner({ label }: { label: string }) {
  return (
    <span className="bb-spinner" role="status" aria-label={label}>
      <span aria-hidden="true" className="bb-spinner__dot" />
    </span>
  );
}

// ─── Rate table ──────────────────────────────────────────────────────────────

/**
 * A rate's tiers as a small price table ("From 0 sq ft · $9.00 / sq ft").
 * Nothing for a single tier: the price line already says it. Display only.
 */
export function RateTable({
  rate,
  currency,
  className,
}: {
  rate: PricingRate;
  currency?: CurrencyCode | string;
  className?: string;
}) {
  const locale = useLocale();
  const tiers = sortedTiers(rate);
  // A rate worked out from cost (or in columns) has no amounts to draw.
  if (tiers.length <= 1 || !rateHasAmounts(rate)) return null;
  const startUnit = tierStartLabel(rate);
  return (
    <div className={cx("bb-rate-table", className)}>
      <table>
        <caption className="bb-sr-only">Price table</caption>
        <thead>
          <tr>
            <th scope="col">From</th>
            <th scope="col">Price</th>
          </tr>
        </thead>
        <tbody>
          {tiers.map((tier, i) => (
            <tr key={`${tier.start ?? 0}-${i}`}>
              <td>
                {tier.start ?? 0}
                {startUnit ? ` ${startUnit}` : ""}
              </td>
              <td>{formatTier(tier, rate, currency ?? "USD", { locale })}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="bb-hint">
        {rate.mode === "graduated"
          ? "Each part is priced at its own tier."
          : "The whole line is priced at the tier it reaches."}
      </p>
    </div>
  );
}

// ─── Size input ──────────────────────────────────────────────────────────────

export interface SizeInputProps {
  /** What the price measures, for a price by size. */
  basis?: PricingBasis | undefined;
  /** Or the sides to ask for, for a size that only has to fit (`SizeQuestion.sides`). */
  sides?: SizeSide[];
  /** Said under the inputs: "Up to 12 × 15 in (Full front)". */
  hint?: string | undefined;
  value: SizeDraft;
  onChange: (next: SizeDraft) => void;
  /** Prefix for the inputs' ids; one is made up when left out. */
  idPrefix?: string;
  error?: string | undefined;
  disabled?: boolean;
  invalidField?: SizeDraftField;
  className?: string;
}

/**
 * The size beside a quantity, for a price by length, area, volume or weight.
 * Area and volume default to one amount ("How many sq ft?") with a toggle to
 * dimensions; a length is one input; a weight is only ever an amount. The
 * draft keeps what is typed, so a half-typed "4." survives. With `sides`, it
 * asks for those instead: how large the artwork is, at a place with so much
 * room.
 */
export function SizeInput({
  basis = "quantity",
  sides = [],
  hint,
  value,
  onChange,
  idPrefix,
  error,
  disabled,
  invalidField,
  className,
}: SizeInputProps) {
  const auto = useId();
  const prefix = idPrefix ?? `bb-size-${auto.replace(/:/g, "")}`;
  const bySides = basis === "quantity";
  if (bySides && sides.length === 0) return null;
  const set = (patch: Partial<SizeDraft>) => onChange({ ...value, ...patch });
  const units = bySides ? LENGTH_UNITS : unitsForBasis(basis);
  const canDims = basis === "area" || basis === "volume";
  const dims = canDims && value.mode === "dims";
  const errorId = error ? `${prefix}-error` : undefined;
  const hintId = hint ? `${prefix}-hint` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(" ") || undefined;

  const field = (key: SizeDraftField, label: string) => (
    <div className="bb-field bb-size__field">
      <label className="bb-label" htmlFor={`${prefix}-${key}`}>
        {label}
      </label>
      <input
        id={`${prefix}-${key}`}
        className="bb-input"
        inputMode="decimal"
        autoComplete="off"
        value={value[key]}
        disabled={disabled}
        aria-invalid={!!error || invalidField === key || undefined}
        aria-describedby={describedBy}
        onChange={(e) => set({ [key]: e.target.value })}
      />
    </div>
  );

  const amountLabel =
    basis === "length"
      ? "Length"
      : `How many ${measureUnitLabel(basis, value.unit) || value.unit}?`;

  return (
    <fieldset
      className={cx("bb-size", className)}
      data-mode={bySides ? "sides" : dims ? "dims" : "amount"}
      data-invalid={error ? "" : undefined}
    >
      <legend className="bb-label">Size</legend>
      <div className="bb-size__row">
        {bySides ? (
          sides.map((side) => (
            <Fragment key={side}>
              {field(side, side.charAt(0).toUpperCase() + side.slice(1))}
            </Fragment>
          ))
        ) : basis === "length" ? (
          field("length", "Length")
        ) : dims ? (
          <>
            {field("width", "Width")}
            {field("height", "Height")}
            {basis === "volume" && field("depth", "Depth")}
          </>
        ) : (
          field("amount", amountLabel)
        )}
        <div className="bb-field bb-size__unit">
          <label className="bb-label" htmlFor={`${prefix}-unit`}>
            Unit
          </label>
          <select
            id={`${prefix}-unit`}
            className="bb-input bb-select"
            value={value.unit}
            disabled={disabled}
            onChange={(e) => set({ unit: e.target.value as PricingUnit })}
          >
            {units.map((u) => (
              <option key={u} value={u}>
                {bySides || dims || basis === "length"
                  ? u
                  : measureUnitLabel(basis, u) || u}
              </option>
            ))}
          </select>
        </div>
      </div>
      {canDims && (
        <button
          type="button"
          className="bb-link-button"
          disabled={disabled}
          onClick={() => set({ mode: dims ? "amount" : "dims" })}
        >
          {dims ? "Enter the amount instead" : "Enter dimensions instead"}
        </button>
      )}
      {hint && (
        <p id={hintId} className="bb-hint">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="bb-error">
          {error}
        </p>
      )}
    </fieldset>
  );
}

// ─── What a price asks ───────────────────────────────────────────────────────

export interface RateChoicePickerProps {
  /** One of `rateChoicesFor(price)`. */
  choice: RateChoice;
  value: string | undefined;
  /** Called with "" while "Other" is picked and nothing typed. */
  onChange: (value: string) => void;
  id: string;
  error?: string | undefined;
  className?: string;
}

/** The marker of the "Other" entry; a real value can't hold a NUL. */
const OTHER = "\u0000other";

/**
 * A picker for something a price asks ("Ink colours"): its values, and
 * "Other" with a text field when any other value is priced too.
 */
export function RateChoicePicker({
  choice,
  value = "",
  onChange,
  id,
  error,
  className,
}: RateChoicePickerProps) {
  const { name, values, other } = choice;
  const listed = values.includes(value);
  const [typing, setTyping] = useState(false);
  const onlyText = values.length === 0;
  const asText = onlyText || (other && !listed && (typing || value !== ""));
  const errorId = error ? `${id}-error` : undefined;
  return (
    <div
      className={cx("bb-field bb-rate-choice", className)}
      data-invalid={error ? "" : undefined}
    >
      <label className="bb-label" htmlFor={id}>
        {name}
      </label>
      {!onlyText && (
        <select
          id={id}
          className="bb-input bb-select"
          value={asText ? OTHER : value}
          aria-invalid={error ? true : undefined}
          aria-describedby={errorId}
          onChange={(e) => {
            const picked = e.target.value;
            setTyping(picked === OTHER);
            onChange(picked === OTHER ? "" : picked);
          }}
        >
          {!asText && !listed && <option value={value}>Choose…</option>}
          {values.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
          {other && <option value={OTHER}>Other</option>}
        </select>
      )}
      {asText && (
        <input
          id={onlyText ? id : `${id}-other`}
          className="bb-input"
          type="text"
          aria-label={onlyText ? undefined : `Other: ${name}`}
          aria-invalid={error ? true : undefined}
          aria-describedby={errorId}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      {error && (
        <p id={errorId} className="bb-error">
          {error}
        </p>
      )}
    </div>
  );
}

// ─── Swatches ────────────────────────────────────────────────────────────────

/**
 * A colour, or the picture of a value that has none. Decorative: the value's
 * name is always the accessible name of what holds it.
 */
export function Swatch({
  colorHex,
  imageUrl,
}: {
  colorHex?: string | undefined;
  imageUrl?: string | undefined;
}) {
  return (
    <span
      className="bb-swatch"
      aria-hidden="true"
      data-empty={colorHex || imageUrl ? undefined : ""}
      style={colorHex ? { backgroundColor: colorHex } : undefined}
    >
      {!colorHex && imageUrl && <img src={imageUrl} alt="" />}
    </span>
  );
}

/** A form choice's words: "Cardinal", "PMS 186 C", "+$0.50". */
function ChoiceText({ choice, extra }: { choice: Choice; extra?: string }) {
  return (
    <span>
      {choice.label}
      {choice.code && <span className="bb-hint"> {choice.code}</span>}
      {extra && <span className="bb-hint"> {extra}</span>}
    </span>
  );
}

// ─── Quantity ────────────────────────────────────────────────────────────────

/** − [n] + for a cart line. Each change is a whole number from 1 to `max`. */
export function QuantityStepper({
  value,
  onChange,
  name,
  max,
  disabled,
}: {
  value: number;
  onChange: (n: number) => void;
  name: string;
  max: number;
  disabled?: boolean;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <div
      className="bb-quantity"
      role="group"
      aria-label={`Quantity of ${name}`}
    >
      <button
        type="button"
        className="bb-button bb-button--icon"
        aria-label={`One fewer ${name}`}
        disabled={disabled || value <= 1}
        onClick={() => onChange(value - 1)}
      >
        <span aria-hidden="true">−</span>
      </button>
      <input
        className="bb-input bb-quantity__input"
        type="number"
        inputMode="numeric"
        min={1}
        max={max}
        step={1}
        value={text}
        disabled={disabled}
        aria-label={`Quantity of ${name}`}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value);
          if (
            e.target.value !== "" &&
            Number.isInteger(n) &&
            n >= 1 &&
            n <= max
          )
            onChange(n);
        }}
        onBlur={() => setText(String(value))}
      />
      <button
        type="button"
        className="bb-button bb-button--icon"
        aria-label={`One more ${name}`}
        disabled={disabled || value >= max}
        onClick={() => onChange(value + 1)}
      >
        <span aria-hidden="true">+</span>
      </button>
    </div>
  );
}

// ─── Line form (options[].fields) ────────────────────────────────────────────

export interface LineFieldsFormProps {
  fields: FormField[];
  drafts: FieldDrafts;
  onChange: (drafts: FieldDrafts) => void;
  errors?: FieldErrors;
  disabled?: boolean;
  /** Defaults to the provider's uploader (`POST /uploads`). */
  upload?: UploadFile;
  /** Whether an upload is still going, so Add to cart can wait for it. */
  onBusyChange?: (busy: boolean) => void;
  /**
   * Names the form being answered (the option, or the cart line). An upload
   * that lands after it changed is dropped, so a file picked for one option
   * can't turn up in another's answers.
   */
  formKey: string;
  idPrefix?: string;
  className?: string;
  /** The line's price, to show "+$0.50" on the choices that cost extra. */
  price?: Pick<Price, "rate" | "currency"> | undefined;
  /**
   * Files already sent for this order: a file question offers them too, so
   * one logo on two lines is uploaded once.
   */
  reusable?: CartUpload[];
}

/**
 * The form a line answers, one native input per field (swatches for a
 * question whose choices have colours). A file field uploads
 * the moment a file is picked and holds the token the upload returns, which
 * is what checkout sends.
 */
export function LineFieldsForm({
  fields,
  drafts,
  onChange,
  errors = {},
  disabled = false,
  upload: givenUpload,
  onBusyChange,
  formKey,
  idPrefix,
  className,
  price,
  reusable = [],
}: LineFieldsFormProps) {
  const ctx = useStoreContext();
  const upload = givenUpload ?? ctx.upload;
  const auto = useId();
  const prefix = idPrefix ?? `bb-f-${auto.replace(/:/g, "")}`;
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onBusyRef = useRef(onBusyChange);
  onBusyRef.current = onBusyChange;
  const [uploading, setUploading] = useState<Record<string, number>>({});
  const [uploadErrors, setUploadErrors] = useState<Record<string, string>>({});
  /** Bumped when the form changes or goes: a pending upload then writes nothing. */
  const generation = useRef(0);
  /** The newest pick per single-file field; an older one finishing is dropped. */
  const latestPick = useRef<Record<string, number>>({});

  useEffect(() => {
    setUploading({});
    setUploadErrors({});
    return () => {
      generation.current += 1;
    };
  }, [formKey]);

  const busy = Object.values(uploading).some((n) => n > 0);
  useEffect(() => {
    onBusyRef.current?.(busy);
  }, [busy]);
  useEffect(() => () => onBusyRef.current?.(false), []);

  const set = (key: string, value: FieldDraft | undefined) => {
    const next = { ...draftsRef.current };
    if (value === undefined) delete next[key];
    else next[key] = value;
    draftsRef.current = next;
    onChangeRef.current(next);
  };

  const pickFiles = async (field: FormField, files: File[]) => {
    const key = field.fieldKey ?? "";
    if (!key || files.length === 0) return;
    const multiple = field.type === "files";
    const gen = generation.current;
    const pick = (latestPick.current[key] ?? 0) + 1;
    latestPick.current[key] = pick;
    setUploadErrors(({ [key]: _gone, ...rest }) => rest);
    setUploading((prev) => ({
      ...prev,
      [key]: (prev[key] ?? 0) + files.length,
    }));
    const stillWanted = () =>
      gen === generation.current &&
      (multiple || latestPick.current[key] === pick);
    for (const file of files) {
      try {
        const done = await upload(file);
        if (!stillWanted()) continue;
        const current = draftsRef.current[key];
        set(
          key,
          multiple
            ? [
                ...(Array.isArray(current) ? current.filter(isUpload) : []),
                done,
              ]
            : done
        );
      } catch (err) {
        if (stillWanted())
          setUploadErrors((prev) => ({
            ...prev,
            [key]: err instanceof Error ? err.message : String(err),
          }));
      } finally {
        if (gen === generation.current)
          setUploading((prev) => ({
            ...prev,
            [key]: Math.max(0, (prev[key] ?? 0) - 1),
          }));
      }
    }
  };

  return (
    <div
      className={cx("bb-line-form", className)}
      data-busy={busy ? "" : undefined}
    >
      {fields.map((field) => {
        const key = field.fieldKey;
        if (!key) return null;
        const id = `${prefix}-${key}`;
        const error = uploadErrors[key] ?? errors[key];
        const describedBy =
          [error && `${id}-error`, field.helpText && `${id}-help`]
            .filter(Boolean)
            .join(" ") || undefined;
        const label = field.name || key;
        const isBool = field.type === "boolean";
        const isGroup =
          field.type === "multi_select" ||
          (field.type === "single_select" && hasSwatches(field));
        return (
          <div
            key={key}
            className="bb-field"
            data-type={field.type}
            data-invalid={error ? "" : undefined}
          >
            {!isBool && !isGroup && (
              <label className="bb-label" htmlFor={id}>
                {label}
                <RequiredMark required={field.required} />
              </label>
            )}
            <FieldInput
              field={field}
              id={id}
              label={label}
              value={drafts[key]}
              disabled={disabled}
              error={Boolean(error)}
              describedBy={describedBy}
              uploading={(uploading[key] ?? 0) > 0}
              price={price}
              reusable={reusable}
              onValue={(v) => set(key, v)}
              onFiles={(files) => void pickFiles(field, files)}
            />
            {field.helpText && (
              <p id={`${id}-help`} className="bb-hint">
                {field.helpText}
              </p>
            )}
            {error && (
              <p id={`${id}-error`} className="bb-error" role="alert">
                {error}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}

function RequiredMark({ required }: { required?: boolean }): ReactNode {
  return required ? (
    <span className="bb-required" aria-hidden="true">
      {" "}
      *
    </span>
  ) : (
    <span className="bb-optional"> (optional)</span>
  );
}

/** Told by the choices' colours, never by what the question is called. */
const hasSwatches = (field: FormField) =>
  fieldChoices(field).some((c) => c.colorHex);

function FieldInput({
  field,
  id,
  label,
  value,
  disabled,
  error,
  describedBy,
  uploading,
  price,
  reusable,
  onValue,
  onFiles,
}: {
  field: FormField;
  id: string;
  label: string;
  value: FieldDraft | undefined;
  disabled: boolean;
  error: boolean;
  describedBy: string | undefined;
  uploading: boolean;
  price: Pick<Price, "rate" | "currency"> | undefined;
  reusable: CartUpload[];
  onValue: (value: FieldDraft | undefined) => void;
  onFiles: (files: File[]) => void;
}) {
  const locale = useLocale();
  const extraFor = (choice: Choice) =>
    choiceExtraText(price, field, choice.label, { locale });
  const text = typeof value === "string" ? value : "";
  const orNothing = (v: string) => (v === "" ? undefined : v);
  const common = {
    id,
    disabled,
    className: "bb-input",
    "aria-invalid": error || undefined,
    "aria-describedby": describedBy,
    "aria-required": field.required || undefined,
  };
  switch (field.type) {
    case "multiline":
    case "html":
      return (
        <textarea
          {...common}
          className="bb-input bb-textarea"
          rows={4}
          value={text}
          onChange={(e) => onValue(orNothing(e.target.value))}
        />
      );
    case "number":
      return (
        <input
          {...common}
          type="number"
          inputMode="decimal"
          step="any"
          value={text}
          onChange={(e) => onValue(orNothing(e.target.value))}
        />
      );
    case "integer":
      return (
        <input
          {...common}
          type="number"
          inputMode="numeric"
          step={1}
          value={text}
          onChange={(e) => onValue(orNothing(e.target.value))}
        />
      );
    case "money":
      return (
        <div className="bb-money-input">
          <input
            {...common}
            type="text"
            inputMode={moneyDecimals(field) > 0 ? "decimal" : "numeric"}
            placeholder={(0).toFixed(moneyDecimals(field))}
            value={text}
            onChange={(e) => onValue(orNothing(e.target.value))}
          />
          {field.currency && (
            <span className="bb-money-input__currency">{field.currency}</span>
          )}
        </div>
      );
    case "boolean":
      return (
        <label className="bb-check" htmlFor={id}>
          <input
            {...common}
            className="bb-checkbox"
            type="checkbox"
            checked={value === true}
            onChange={(e) => onValue(e.target.checked ? true : undefined)}
          />
          <span>
            {label}
            <RequiredMark required={field.required} />
          </span>
        </label>
      );
    case "date":
      return (
        <input
          {...common}
          type="date"
          value={text.slice(0, 10)}
          onChange={(e) => onValue(orNothing(e.target.value))}
        />
      );
    case "single_select": {
      const choices = fieldChoices(field);
      const current = text ? choiceKeyFor(choices, text) : "";
      if (hasSwatches(field)) {
        const radio = (key: string, words: ReactNode, swatch?: ReactNode) => (
          <label key={key} className="bb-check" htmlFor={`${id}-${key}`}>
            <input
              id={`${id}-${key}`}
              className="bb-radio"
              type="radio"
              name={id}
              disabled={disabled}
              checked={current === key}
              onChange={() => onValue(orNothing(key))}
            />
            {swatch}
            {words}
          </label>
        );
        return (
          <fieldset
            className="bb-choices"
            role="radiogroup"
            data-swatches=""
            aria-describedby={describedBy}
            aria-invalid={error || undefined}
            aria-required={field.required || undefined}
          >
            <legend className="bb-label">
              {label}
              <RequiredMark required={field.required} />
            </legend>
            {!field.required && radio("", <span>None</span>)}
            {choices.map((c) =>
              radio(
                c.key,
                <ChoiceText choice={c} extra={extraFor(c)} />,
                <Swatch colorHex={c.colorHex} />
              )
            )}
          </fieldset>
        );
      }
      return (
        <select
          {...common}
          className="bb-input bb-select"
          value={current}
          onChange={(e) => onValue(orNothing(e.target.value))}
        >
          <option value="">{field.required ? "Choose…" : "None"}</option>
          {choices.map((c) => (
            <option key={c.key} value={c.key}>
              {[c.label, c.code, extraFor(c)].filter(Boolean).join(" · ")}
            </option>
          ))}
        </select>
      );
    }
    case "multi_select": {
      const choices = fieldChoices(field);
      const selected = Array.isArray(value)
        ? (value as string[]).map((v) => choiceKeyFor(choices, v))
        : [];
      const swatches = hasSwatches(field);
      return (
        <fieldset
          className="bb-choices"
          data-swatches={swatches ? "" : undefined}
          aria-describedby={describedBy}
          aria-invalid={error || undefined}
        >
          <legend className="bb-label">
            {label}
            <RequiredMark required={field.required} />
          </legend>
          {choices.map((choice) => {
            const on = selected.includes(choice.key);
            const choiceId = `${id}-${choice.key}`;
            return (
              <label key={choice.key} className="bb-check" htmlFor={choiceId}>
                <input
                  id={choiceId}
                  className="bb-checkbox"
                  type="checkbox"
                  disabled={disabled}
                  checked={on}
                  onChange={(e) => {
                    const next = e.target.checked
                      ? [...selected, choice.key]
                      : selected.filter((k) => k !== choice.key);
                    onValue(next.length ? next : undefined);
                  }}
                />
                {swatches && <Swatch colorHex={choice.colorHex} />}
                <ChoiceText choice={choice} extra={extraFor(choice)} />
              </label>
            );
          })}
        </fieldset>
      );
    }
    case "file":
    case "files": {
      const multiple = field.type === "files";
      const uploads: CartUpload[] = multiple
        ? Array.isArray(value)
          ? (value as unknown[]).filter(isUpload)
          : []
        : isUpload(value)
          ? [value]
          : [];
      const remove = (token: string) => {
        const rest = uploads.filter((u) => u.uploadToken !== token);
        onValue(multiple ? (rest.length ? rest : undefined) : undefined);
      };
      const canPick = multiple || uploads.length === 0;
      const offered =
        canPick && !uploading
          ? reusable.filter(
              (r) => !uploads.some((u) => u.uploadToken === r.uploadToken)
            )
          : [];
      return (
        <div
          className="bb-upload"
          data-state={
            uploading ? "uploading" : uploads.length ? "done" : "empty"
          }
        >
          {uploads.length > 0 && (
            <ul className="bb-upload__files">
              {uploads.map((u) => (
                <li key={u.uploadToken} className="bb-upload__file">
                  <span className="bb-upload__name">{u.fileName}</span>
                  <button
                    type="button"
                    className="bb-button bb-button--icon bb-button--ghost"
                    disabled={disabled}
                    aria-label={`Remove ${u.fileName}`}
                    onClick={() => remove(u.uploadToken)}
                  >
                    <span aria-hidden="true">×</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {offered.map((u) => (
            <button
              key={u.uploadToken}
              type="button"
              className="bb-button bb-button--secondary bb-upload__reuse"
              disabled={disabled}
              onClick={() => onValue(multiple ? [...uploads, u] : u)}
            >
              Use {u.fileName}
            </button>
          ))}
          <label
            className="bb-button bb-button--secondary bb-upload__pick"
            data-disabled={disabled || uploading ? "" : undefined}
          >
            {uploading
              ? "Uploading…"
              : !canPick
                ? "Replace the file"
                : uploads.length > 0
                  ? "Add another file"
                  : multiple
                    ? "Upload files"
                    : "Upload a file"}
            <input
              {...common}
              className="bb-sr-only"
              type="file"
              accept={UPLOAD_ACCEPT}
              multiple={multiple}
              disabled={disabled || uploading}
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = "";
                onFiles(multiple ? files : files.slice(0, 1));
              }}
            />
          </label>
          <p className="bb-hint">
            PNG, JPEG, GIF, WebP, TIFF, SVG, PDF, AI, EPS or PSD, up to 50 MB.
          </p>
        </div>
      );
    }
    case "url":
      return (
        <input
          {...common}
          type="url"
          inputMode="url"
          value={text}
          onChange={(e) => onValue(orNothing(e.target.value))}
        />
      );
    case "phone":
      return (
        <input
          {...common}
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          value={text}
          onChange={(e) => onValue(orNothing(e.target.value))}
        />
      );
    default:
      return (
        <input
          {...common}
          type="text"
          value={text}
          onChange={(e) => onValue(orNothing(e.target.value))}
        />
      );
  }
}
