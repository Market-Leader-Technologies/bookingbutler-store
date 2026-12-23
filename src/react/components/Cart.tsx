"use client";

import { useRef, useState, type ReactNode } from "react";
import {
  answerSummary,
  askedChoices,
  cartLineKey,
  hasQuotedLines,
  isAddonLine,
  isQuotedLine,
  QUOTE_REQUEST_LABEL,
  QUOTE_REQUEST_TERMS,
  QUOTED_TOTALS_NOTE,
  rateHasAmounts,
  formatLinePricing,
  isBySize,
  lineNeedsChoice,
  lineNeedsSize,
  MAX_LINE_QUANTITY,
  paymentTermsText,
  depositRefundText,
  priceText,
  quotedRefundText,
  quotedTermsText,
  refusalMessage,
  sizeDraftFrom,
  quotedPartLabel,
  rateChoicesFor,
  rateChoicesText,
  pricingExtrasText,
  sizeFromDraft,
  sizeLimits,
  sizeNeeded,
  sizeQuestion,
  uploadsIn,
  validateAnswers,
  type CartLine,
  type CartResult,
  type FieldDrafts,
  type MissingAddon,
  type QuoteLine,
  type SizeDraft,
  type SizeQuestion,
  type StoreFailure,
} from "@bookingbutler/store";
import { useStoreContext } from "../context";
import {
  useCart,
  useCartQuote,
  useCheckoutFeedback,
  useLocale,
  useRequiredAddonRepair,
} from "../useCart";
import {
  cx,
  LineFieldsForm,
  LineAmount,
  Money,
  QuantityStepper,
  RateChoicePicker,
  RateTable,
  SizeInput,
  Spinner,
} from "./primitives";

/** What the cart says beside a line about a file to send again. */
const EXPIRED_UPLOAD_MESSAGE =
  "Upload the file again: the one sent earlier can't be used any more.";

/** A refusal that names one cart line, with what to say there. */
type LineFailure = Extract<
  StoreFailure,
  { kind: "invalid" | "belowMinimum" | "priceUnavailable" }
>;
const lineFailureOf = (
  f: StoreFailure | null | undefined
): LineFailure | null =>
  f &&
  (f.kind === "invalid" ||
    f.kind === "belowMinimum" ||
    f.kind === "priceUnavailable") &&
  f.lineIndex != null
    ? f
    : null;

/**
 * A stable id per cart row, for its React key and per-row state (a size
 * being typed, an upload in progress). `cartLineKey` moves with every answer
 * or size typed, and a position shifts when a line is removed; a row keeps
 * its id while its key holds, and a changed line takes over the leftover row
 * that bought the same price.
 */
function useRowIds(lines: CartLine[]): string[] {
  const memo = useRef({
    lines: [] as CartLine[],
    ids: [] as string[],
    next: 0,
  });
  const prev = memo.current;
  if (prev.lines === lines) return prev.ids;
  const byKey = new Map(prev.lines.map((l, i) => [cartLineKey(l), i]));
  const taken = new Set<number>();
  const matched = lines.map((l) => {
    const i = byKey.get(cartLineKey(l));
    if (i === undefined || taken.has(i)) return undefined;
    taken.add(i);
    return prev.ids[i];
  });
  let next = prev.next;
  const ids = matched.map((id, index) => {
    if (id) return id;
    const { listingId, priceId } = lines[index]!;
    const j = prev.lines.findIndex(
      (p, i) =>
        !taken.has(i) && p.listingId === listingId && p.priceId === priceId
    );
    if (j >= 0) {
      taken.add(j);
      return prev.ids[j]!;
    }
    return `row-${next++}`;
  });
  memo.current = { lines, ids, next };
  return ids;
}

/** A line's size as its row asks for it: what is typed, else what it was added with. */
function lineSizeQuestion(
  line: CartLine,
  typed: SizeDraft | undefined,
  locale: string
): SizeQuestion {
  const unit = sizeNeeded(line)?.unit ?? sizeLimits(line)[0]?.max.unit ?? "in";
  return sizeQuestion({
    ...line,
    draft: typed ?? sizeDraftFrom(line.size, unit),
    locale,
  });
}

/**
 * The size to keep for what is typed. A side left blank goes as it is, so
 * the server names it rather than the size being dropped unsaid.
 */
const typedSize = (q: SizeQuestion) =>
  q.check.ok
    ? q.check.size
    : sizeFromDraft({ ...q.draft, mode: "dims" }, "volume");

/** A line as the price it was added at: what it asks, and its rate. */
const lineAsk = (line: CartLine) => ({
  ...(line.ask ? { ask: line.ask } : {}),
  ...(line.rate ? { rate: line.rate } : {}),
});

/** What to say about a required add-on only the shopper can choose. */
const toChooseText = ({ listing, group, addons }: MissingAddon): string =>
  group
    ? `${listing.name ?? "An item"} needs at least one ${group}.`
    : `${listing.name ?? "An item"} needs ${addons[0]?.name ?? "an add-on"}, which has details to fill in.`;

export interface CartProps {
  /** Where "Check out" goes; leave out when the checkout is on the same page. */
  checkoutHref?: string;
  /** Where "Keep shopping" goes. */
  continueHref?: string;
  className?: string;
  /** Shown when the cart is empty. */
  emptyText?: ReactNode;
  /** Heading text. Default "Your cart". */
  title?: ReactNode;
}

/**
 * The cart: each line with its quantity, size (for a price by size) and
 * details, priced by the server. The subtotal is the quote's; with a line
 * paid by deposit, "Due today" and "Invoiced later" too. Until the quote
 * answers it says it is working one out, and after a failed quote it shows
 * no figures at all.
 */
export function Cart({
  checkoutHref,
  continueHref,
  className,
  emptyText = "Your cart is empty.",
  title = "Your cart",
}: CartProps) {
  const cart = useCart();
  const pricing = useCartQuote();
  const feedback = useCheckoutFeedback();
  const { Link, paths } = useStoreContext();
  checkoutHref ??= paths.checkout;
  continueHref ??= paths.shop;
  const locale = useLocale();
  const [openLines, setOpenLines] = useState<Record<string, boolean>>({});
  const [sizeDrafts, setSizeDrafts] = useState<Record<string, SizeDraft>>({});
  const [lineMessage, setLineMessage] = useState<string | null>(null);
  const { lines } = cart;
  const rowIds = useRowIds(lines);
  const failure = feedback.failure;
  const invalid = failure?.kind === "invalid" ? failure : null;
  // A refusal on one line, from the checkout or the cart's own quote.
  const lineFailure = lineFailureOf(failure) ?? lineFailureOf(pricing.failure);
  const toChoose = useRequiredAddonRepair(pricing.failure ?? failure);
  const sizesMissing = lines.some(lineNeedsSize);
  const choicesMissing = lines.some(lineNeedsChoice);
  const working = !sizesMissing && !choicesMissing && !pricing.failed;
  const uploads = uploadsIn(lines.map((l) => l.answers));
  const currency = pricing.quote?.currency ?? cart.currency;
  // Asked for at checkout, not ordered: nothing is due, so no split.
  const quoteRequest = pricing.quote?.quoteRequest === true;
  const splitsPayment =
    !quoteRequest &&
    (pricing.quote?.lines ?? []).some(
      (l) =>
        l.paymentTiming === "deposit_at_checkout" ||
        l.paymentTiming === "invoice_later"
    );
  const clearLineFailure = (index: number, merged: boolean) => {
    const placed = lineFailureOf(failure);
    if (placed && (merged || placed.lineIndex === index))
      feedback.set({ failure: null });
  };

  /** After a line changed: its message, its open details and its refusal move with it. */
  const changed = (
    index: number,
    line: CartLine,
    result: CartResult,
    open = openLines[cartLineKey(line)] === true
  ): boolean => {
    setLineMessage(result.ok ? null : refusalMessage(result.refusal));
    // Refused (a merge past a limit): the row keeps what matches the cart.
    if (!result.ok) return false;
    const next = result.cart.lines[index];
    if (open && next)
      setOpenLines((prev) => ({ ...prev, [cartLineKey(next)]: true }));
    clearLineFailure(index, result.cart.lines.length < lines.length);
    return true;
  };

  const setAnswers = (
    index: number,
    line: CartLine,
    rowId: string,
    answers: FieldDrafts
  ) => {
    const result = cart.setAnswers(index, answers);
    if (!changed(index, line, result, true) || !result.ok) return;
    const next = result.cart.lines[index];
    const key = cartLineKey(line);
    // Another place may take no size: what was typed for the last one goes.
    if (line.size && next && !next.size)
      setSizeDrafts(({ [rowId]: _gone, ...rest }) => rest);
    if (next && feedback.lineErrors[key]) {
      const { [key]: _gone, ...rest } = feedback.lineErrors;
      feedback.set({
        lineErrors: {
          ...rest,
          [cartLineKey(next)]: validateAnswers(line.form ?? [], answers),
        },
      });
    }
  };

  const setSize = (
    index: number,
    line: CartLine,
    rowId: string,
    draft: SizeDraft
  ) => {
    const size = typedSize(lineSizeQuestion(line, draft, locale));
    if (changed(index, line, cart.setSize(index, size)))
      setSizeDrafts((prev) => ({ ...prev, [rowId]: draft }));
  };

  const setRateChoice = (
    index: number,
    line: CartLine,
    name: string,
    value: string
  ) => {
    const choices = { ...line.rateChoices, [name]: value };
    changed(
      index,
      line,
      cart.setRateChoices(
        index,
        askedChoices(lineAsk(line), line.form ?? [], choices) ?? {}
      )
    );
  };

  const setQuantity = (index: number, quantity: number) => {
    const result = cart.setQuantity(index, quantity);
    setLineMessage(result.ok ? null : refusalMessage(result.refusal));
    clearLineFailure(index, false);
  };

  if (lines.length === 0)
    return (
      <section
        className={cx("bb-cart", className)}
        data-state="empty"
        aria-label="Cart"
      >
        <h2 className="bb-cart__title">{title}</h2>
        <p className="bb-empty">{emptyText}</p>
        {continueHref && (
          <Link href={continueHref} className="bb-button bb-button--secondary">
            Keep shopping
          </Link>
        )}
      </section>
    );

  const subtotal = pricing.subtotalCents;
  return (
    <section
      className={cx("bb-cart", className)}
      data-state={
        pricing.failed ? "error" : pricing.quote ? "ready" : "loading"
      }
      aria-labelledby="bb-cart-title"
      aria-busy={pricing.loading || undefined}
    >
      <h2 id="bb-cart-title" className="bb-cart__title">
        {title}
      </h2>
      <ul className="bb-cart__lines">
        {lines.map((line, index) => {
          const rowId = rowIds[index]!;
          const key = cartLineKey(line);
          const placed = lineFailure?.lineIndex === index ? lineFailure : null;
          const flagged = placed != null;
          const addon = isAddonLine(line);
          const quoted = pricing.lines[index];
          const parts = pricing.parts[index] ?? [];
          const amount = pricing.amounts[index];
          // Still to be quoted by the shop: its 0 is never a price.
          const pending =
            isQuotedLine(quoted) || parts.some((p) => isQuotedLine(p));
          // Only "Remove" for a line that can't be bought: no longer sold,
          // or a price the shop has to fix.
          const removeOnly =
            line.unavailable === true || placed?.kind === "priceUnavailable";
          const form = line.form ?? [];
          const fieldErrors = {
            ...Object.fromEntries(
              (line.expiredUploads ?? []).map((k) => [
                k,
                EXPIRED_UPLOAD_MESSAGE,
              ])
            ),
            ...feedback.lineErrors[key],
            ...(pricing.failure?.kind === "invalid"
              ? pricing.failure.lineFields?.[index]
              : undefined),
            ...invalid?.lineFields?.[index],
          };
          const hasFieldErrors = Object.keys(fieldErrors).length > 0;
          const open = openLines[key] === true || hasFieldErrors;
          const size = lineSizeQuestion(line, sizeDrafts[rowId], locale);
          const asks = rateChoicesFor(lineAsk(line), form);
          // A required add-on goes when its listing's last item does, or
          // while the cart has it at another place too.
          const locked =
            addon &&
            line.required === true &&
            !removeOnly &&
            !lines.some(
              (l, i) =>
                i !== index &&
                l.listingId === line.listingId &&
                l.priceId === line.priceId
            );
          const sizeError =
            invalid?.lineSizes?.[index] ??
            pricing.sizeErrors?.[index] ??
            (lineNeedsSize(line)
              ? "Enter the size you need to see the price."
              : size.check.ok
                ? undefined
                : size.check.message);
          const terms = quoted?.paymentTiming
            ? quotedTermsText(quoted, line.currency, { locale })
            : paymentTermsText(line, line.currency, { locale });
          const refund = quoted?.paymentTiming
            ? quotedRefundText(quoted)
            : depositRefundText(line);
          const breakdown = formatLinePricing(quoted?.pricing, line.currency, {
            locale,
          });
          const extrasText = (q: QuoteLine | undefined) =>
            pricingExtrasText(q?.pricing, line.currency, { locale });
          const summary = form
            .map((field) => ({
              field,
              text: answerSummary(field, line.answers?.[field.fieldKey ?? ""]),
            }))
            .filter((a) => a.text);
          return (
            <li
              key={rowId}
              className="bb-cart__line"
              data-kind={addon ? "addon" : undefined}
              data-unavailable={line.unavailable ? "" : undefined}
              data-invalid={flagged || hasFieldErrors ? "" : undefined}
              data-state={
                pending
                  ? "quoted"
                  : amount != null
                    ? "priced"
                    : lineNeedsSize(line)
                      ? "needs-size"
                      : lineNeedsChoice(line)
                        ? "needs-choice"
                        : "pricing"
              }
            >
              <div className="bb-cart__line-head">
                <span
                  className="bb-cart__thumb"
                  data-empty={line.imageUrl ? undefined : ""}
                >
                  {line.imageUrl && <img src={line.imageUrl} alt="" />}
                </span>
                <div className="bb-cart__line-info">
                  <p className="bb-cart__name">{line.name}</p>
                  {line.optionLabel && (
                    <p className="bb-hint">{line.optionLabel}</p>
                  )}
                  {/* Where the pickers can't be drawn, what was chosen is still said. */}
                  {line.rateChoices && asks.length === 0 && (
                    <p className="bb-hint">
                      {rateChoicesText(line.rateChoices)}
                    </p>
                  )}
                  {line.unavailable ? (
                    <p className="bb-error">
                      No longer sold. Remove it to check out the rest.
                    </p>
                  ) : addon ? (
                    quoted?.quantity != null &&
                    parts.length === 0 && (
                      <p className="bb-hint">
                        For {quoted.quantity}{" "}
                        {quoted.quantity === 1 ? "item" : "items"}
                      </p>
                    )
                  ) : line.quoted || pending ? null : quoted?.unitAmountCents !=
                      null && !(line.rate && isBySize(line.rate)) ? (
                    // The quote's figure: the price a pricing matrix sets
                    // depends on every line of the listing.
                    <p className="bb-hint">
                      <Money
                        cents={quoted.unitAmountCents}
                        currency={line.currency}
                      />{" "}
                      each
                    </p>
                  ) : line.rate ? (
                    rateHasAmounts(line.rate) && (
                      <p className="bb-hint">{priceText(line, { locale })}</p>
                    )
                  ) : line.unitAmountCents > 0 ? (
                    <p className="bb-hint">
                      {`${priceText(line, { locale })} each`}
                    </p>
                  ) : null}
                  {line.rate && !addon && (
                    <RateTable rate={line.rate} currency={line.currency} />
                  )}
                  {terms && (
                    <p className="bb-cart__terms">
                      {terms}
                      {refund && <span className="bb-hint"> {refund}</span>}
                    </p>
                  )}
                </div>
              </div>
              {!removeOnly &&
                asks.map((choice, i) => (
                  <RateChoicePicker
                    key={choice.name}
                    choice={choice}
                    value={line.rateChoices?.[choice.name]}
                    onChange={(v) => setRateChoice(index, line, choice.name, v)}
                    id={`bb-cart-${rowId}-ask-${i}`}
                    error={
                      line.rateChoices?.[choice.name]
                        ? undefined
                        : `Choose ${choice.name} to see the price.`
                    }
                  />
                ))}
              {form.length > 0 && !removeOnly && (
                <div className="bb-cart__details">
                  {!open && summary.length > 0 && (
                    <dl className="bb-cart__answers">
                      {summary.map(({ field, text }) => (
                        <div key={field.fieldKey}>
                          <dt>{field.name || field.fieldKey}: </dt>
                          <dd>{text}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  <button
                    type="button"
                    className="bb-button bb-button--ghost"
                    aria-expanded={open}
                    onClick={() =>
                      setOpenLines((prev) => ({ ...prev, [key]: !open }))
                    }
                  >
                    {open
                      ? "Done"
                      : summary.length > 0
                        ? "Change details"
                        : "Add details"}
                  </button>
                  {open && (
                    <LineFieldsForm
                      fields={form}
                      drafts={line.answers ?? {}}
                      onChange={(answers) =>
                        setAnswers(index, line, rowId, answers)
                      }
                      errors={fieldErrors}
                      formKey={rowId}
                      idPrefix={`bb-cart-${rowId}`}
                      price={{
                        ...(line.rate ? { rate: line.rate } : {}),
                        currency: line.currency,
                      }}
                      reusable={uploads}
                    />
                  )}
                </div>
              )}
              {size.offered && !removeOnly && (
                <SizeInput
                  basis={size.basis}
                  sides={size.sides}
                  hint={size.hint}
                  value={size.draft}
                  onChange={(next) => setSize(index, line, rowId, next)}
                  idPrefix={`bb-cart-${rowId}-size`}
                  error={sizeError}
                />
              )}
              <div className="bb-cart__line-foot">
                {/* An add-on is charged for its listing's items: no quantity of its own. */}
                {!addon && !removeOnly && quoted?.kind !== "addon" && (
                  <QuantityStepper
                    value={line.quantity}
                    onChange={(n) => setQuantity(index, n)}
                    name={line.name}
                    max={MAX_LINE_QUANTITY}
                  />
                )}
                {!locked && (
                  <button
                    type="button"
                    className="bb-button bb-button--ghost bb-cart__remove"
                    aria-label={`Remove ${line.name}`}
                    onClick={() => {
                      cart.remove(index);
                      feedback.set({ failure: null });
                      setLineMessage(null);
                    }}
                  >
                    Remove
                  </button>
                )}
                <span className="bb-cart__amount">
                  {amount != null && quoted ? (
                    <LineAmount
                      line={pending ? { quoteStatus: "pending" } : quoted}
                      cents={amount}
                      currency={line.currency}
                    />
                  ) : working ? (
                    <Spinner label="Working out the price" />
                  ) : (
                    "—"
                  )}
                  {/* Charged apart on some of the items: what each part is. */}
                  {parts.map((part, i) => (
                    <span key={i} className="bb-cart__part bb-hint">
                      <span>
                        {`${part.quantity ?? ""} on ${quotedPartLabel(part, parts) || "these items"} `}
                      </span>
                      <LineAmount line={part} currency={line.currency} />
                      {extrasText(part) && (
                        <span className="bb-cart__breakdown">
                          {extrasText(part)}
                        </span>
                      )}
                    </span>
                  ))}
                  {parts.length === 0 && breakdown && (
                    <span className="bb-hint bb-cart__breakdown">
                      {breakdown}
                    </span>
                  )}
                  {parts.length === 0 && extrasText(quoted) && (
                    <span className="bb-hint bb-cart__breakdown">
                      {extrasText(quoted)}
                    </span>
                  )}
                </span>
              </div>
              {placed &&
                !(placed.kind === "invalid" && placed.fieldKey) &&
                !(
                  placed.kind === "invalid" &&
                  placed.lineSizes?.[index] &&
                  size.offered
                ) && (
                  <p className="bb-error" role="alert">
                    {placed.message}
                  </p>
                )}
            </li>
          );
        })}
        {pricing.extraLines.map((extra, i) => (
          // Setup fees: rows the quote adds, charged once.
          <li
            key={`extra-${i}`}
            className="bb-cart__line bb-cart__line--extra"
            data-kind={extra.kind}
          >
            <div className="bb-cart__line-foot">
              <span className="bb-cart__name">{extra.name}</span>
              <span className="bb-cart__amount">
                <LineAmount line={extra} currency={currency} />
              </span>
            </div>
          </li>
        ))}
      </ul>
      {lineMessage && (
        <p className="bb-error" role="alert">
          {lineMessage}
        </p>
      )}
      <dl className="bb-totals">
        <div className="bb-totals__row">
          <dt>Subtotal</dt>
          <dd>
            {subtotal != null ? (
              <Money cents={subtotal} currency={currency} />
            ) : working ? (
              <Spinner label="Working out the subtotal" />
            ) : (
              "—"
            )}
          </dd>
        </div>
        {pricing.quote && splitsPayment && (
          <>
            <div className="bb-totals__row">
              <dt>Due today</dt>
              <dd>
                <Money cents={pricing.quote.dueNowCents} currency={currency} />
              </dd>
            </div>
            <div className="bb-totals__row">
              <dt>Invoiced later</dt>
              <dd>
                <Money cents={pricing.quote.balanceCents} currency={currency} />
              </dd>
            </div>
          </>
        )}
        <div className="bb-totals__row bb-totals__row--note">
          <dt>Total</dt>
          <dd>
            {quoteRequest
              ? "Delivery at checkout, tax on your invoice"
              : "Tax and delivery at checkout"}
          </dd>
        </div>
      </dl>
      {quoteRequest ? (
        <p className="bb-hint bb-totals__note">{QUOTE_REQUEST_TERMS}</p>
      ) : (
        pricing.quote &&
        hasQuotedLines(pricing.quote.lines ?? []) && (
          <p className="bb-hint bb-totals__note">{QUOTED_TOTALS_NOTE}</p>
        )
      )}
      {toChoose.length > 0 && (
        <div className="bb-alert" role="alert">
          {toChoose.map((missing, i) => (
            <p key={i}>
              {toChooseText(missing)}{" "}
              {paths.listing && (
                <Link href={paths.listing(missing.listing)} className="bb-link">
                  Choose it
                </Link>
              )}
            </p>
          ))}
        </div>
      )}
      {pricing.error &&
        toChoose.length === 0 &&
        !lineFailureOf(pricing.failure) && (
          <div className="bb-alert" role="alert">
            <p>{pricing.error}</p>
            <button
              type="button"
              className="bb-button bb-button--secondary"
              onClick={pricing.refetch}
            >
              Try again
            </button>
          </div>
        )}
      {sizesMissing && (
        <p className="bb-hint">
          Every item priced by size needs its size before checkout.
        </p>
      )}
      {choicesMissing && (
        <p className="bb-hint">
          Some items need a choice made before there is a price.
        </p>
      )}
      <div className="bb-cart__actions">
        {continueHref && (
          <Link href={continueHref} className="bb-button bb-button--secondary">
            Keep shopping
          </Link>
        )}
        {checkoutHref && (
          <Link href={checkoutHref} className="bb-button bb-button--primary">
            {quoteRequest ? QUOTE_REQUEST_LABEL : "Check out"}
          </Link>
        )}
      </div>
    </section>
  );
}
