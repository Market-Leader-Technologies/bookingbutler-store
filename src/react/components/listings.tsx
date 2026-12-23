"use client";

import { useState, type ReactNode } from "react";
import {
  addonTermsText,
  cadenceLabel,
  cardPriceText,
  cardTermsText,
  cartLineDetail,
  listingDocuments,
  MAX_LINE_QUANTITY,
  quoteTotalsNote,
  isQuotedLine,
  pickedChoices,
  priceText,
  quotedPartLabel,
  refusalMessage,
  sameLine,
  type CartLine,
  type CartResult,
  type ListListingsParams,
  type Listing,
  type ListingPage,
  type OptionPicker,
} from "@bookingbutler/store";
import { useStoreContext } from "../context";
import { useCart, useListingQuote, useLocale } from "../useCart";
import { useListing, useListings } from "../useData";
import {
  useListingSelection,
  type AddonChoice,
  type AddonEntry,
  type AddResult,
  type ListingSelection,
} from "../useListingSelection";
import {
  cx,
  LineFieldsForm,
  LineAmount,
  Money,
  RateChoicePicker,
  RateTable,
  SizeInput,
  Spinner,
  Swatch,
} from "./primitives";

// ─── Card and grid ───────────────────────────────────────────────────────────

export interface ListingCardProps {
  listing: Listing;
  /** Where the card links to; defaults to the provider's `paths.listing`. */
  href?: (listing: Listing) => string;
  /** Called on click (after `href` navigation starts, if any). */
  onSelect?: (listing: Listing) => void;
  className?: string;
  /** Heading level for the name. Default 3. */
  headingLevel?: 2 | 3 | 4;
}

/** A listing in a grid: image, name, "From $40", and its payment note. */
export function ListingCard({
  listing,
  href,
  onSelect,
  className,
  headingLevel = 3,
}: ListingCardProps) {
  const { Link, paths } = useStoreContext();
  const locale = useLocale();
  const linkTo = href ?? paths.listing;
  const image =
    listing.thumbnail?.url ??
    listing.files?.find((f) => f.contentType?.startsWith("image/"))?.url;
  const price = cardPriceText(listing, { locale });
  const terms = cardTermsText(listing);
  const Heading = `h${headingLevel}` as const;
  const name = listing.name ?? "Item";
  const body = (
    <>
      <span className="bb-card__media" data-empty={image ? undefined : ""}>
        {image ? <img src={image} alt="" loading="lazy" /> : null}
      </span>
      <span className="bb-card__body">
        <Heading className="bb-card__name">{name}</Heading>
        {price && <span className="bb-card__price">{price}</span>}
        {terms && <span className="bb-card__terms">{terms}</span>}
      </span>
    </>
  );
  return (
    <article className={cx("bb-card", className)} data-listing-id={listing.id}>
      {linkTo ? (
        <Link
          href={linkTo(listing)}
          className="bb-card__link"
          onClick={onSelect ? () => onSelect(listing) : undefined}
        >
          {body}
        </Link>
      ) : onSelect ? (
        <button
          type="button"
          className="bb-card__link"
          onClick={() => onSelect(listing)}
        >
          {body}
        </button>
      ) : (
        <div className="bb-card__link">{body}</div>
      )}
    </article>
  );
}

export interface ListingGridProps {
  /** Search and filters (`q`, `categoryId`, `tagId`, `limit`). */
  params?: ListListingsParams;
  /** The first page, fetched on the server. */
  initialData?: ListingPage;
  href?: (listing: Listing) => string;
  onSelect?: (listing: Listing) => void;
  className?: string;
  /** Draw each card yourself. */
  renderCard?: (listing: Listing) => ReactNode;
  emptyText?: ReactNode;
}

/** The store's listings as a grid, with "Load more" when there are more. */
export function ListingGrid({
  params,
  initialData,
  href,
  onSelect,
  className,
  renderCard,
  emptyText = "Nothing here yet.",
}: ListingGridProps) {
  const result = useListings(params, initialData ? { initialData } : {});
  const state = result.loading
    ? "loading"
    : result.error
      ? "error"
      : result.listings.length === 0
        ? "empty"
        : "ready";
  return (
    <section
      className={cx("bb-listings", className)}
      data-state={state}
      aria-busy={result.loading || undefined}
      aria-label="Listings"
    >
      {result.error ? (
        <div className="bb-alert" role="alert">
          <p>
            {result.notFound ? "This store isn't available." : result.error}
          </p>
          {!result.notFound && (
            <button
              type="button"
              className="bb-button bb-button--secondary"
              onClick={result.refetch}
            >
              Try again
            </button>
          )}
        </div>
      ) : result.loading && result.listings.length === 0 ? (
        <Spinner label="Loading listings" />
      ) : result.listings.length === 0 ? (
        <p className="bb-empty">{emptyText}</p>
      ) : (
        <ul className="bb-grid">
          {result.listings.map((listing) => (
            <li key={listing.id} className="bb-grid__item">
              {renderCard ? (
                renderCard(listing)
              ) : (
                <ListingCard
                  listing={listing}
                  {...(href ? { href } : {})}
                  {...(onSelect ? { onSelect } : {})}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {result.hasMore && (
        <div className="bb-listings__more">
          <button
            type="button"
            className="bb-button bb-button--secondary"
            disabled={result.loadingMore}
            onClick={result.loadMore}
          >
            {result.loadingMore ? "Loading…" : "Load more"}
          </button>
          {result.loadMoreError && (
            <p className="bb-error" role="alert">
              {result.loadMoreError}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

// ─── Add to cart ─────────────────────────────────────────────────────────────

export interface AddToCartButtonProps {
  /** From `useListingSelection`: checks the size and answers, then adds. */
  selection?: ListingSelection;
  /** Or a ready line (e.g. from `lineFromListing`). */
  line?: CartLine;
  onAdded?: (result: AddResult) => void;
  className?: string;
  children?: ReactNode;
  disabled?: boolean;
}

/** "Add to cart", with what happened said beside it for a ready `line`. */
export function AddToCartButton({
  selection,
  line,
  onAdded,
  className,
  children = "Add to cart",
  disabled,
}: AddToCartButtonProps) {
  const cart = useCart();
  const [status, setStatus] = useState<AddResult | null>(null);
  const uploading = selection?.uploading ?? false;
  const canAdd = selection ? selection.canAdd : Boolean(line);
  const onClick = () => {
    let outcome: AddResult;
    if (selection) outcome = selection.add();
    else if (line) {
      const result: CartResult = cart.add(line);
      outcome = result.ok
        ? { ok: true, result }
        : {
            ok: false,
            message: refusalMessage(result.refusal),
            result,
          };
      setStatus(outcome);
    } else return;
    onAdded?.(outcome);
  };
  return (
    <>
      <button
        type="button"
        className={cx("bb-button", "bb-button--primary", "bb-add", className)}
        disabled={disabled || !canAdd}
        data-state={uploading ? "uploading" : undefined}
        onClick={onClick}
      >
        {uploading ? "Uploading…" : children}
      </button>
      {!selection && status && (
        <span
          className={status.ok ? "bb-status" : "bb-error"}
          role={status.ok ? "status" : "alert"}
        >
          {status.ok ? "Added to your cart." : status.message}
        </span>
      )}
    </>
  );
}

// ─── Listing detail ──────────────────────────────────────────────────────────

/**
 * The server's price for the size, quantity and choices made, with the
 * add-ons taken, those the cart already has for this listing (they go on
 * these items too), and any setup fees: a quote of just those lines.
 */
function LinePrice({ s }: { s: ListingSelection }) {
  const [item, ...taken] = s.lines;
  const inCart = s.addons
    .flatMap((a) => a.inCart)
    .filter((l) => !taken.some((t) => sameLine(t, l)));
  const addons = [...taken, ...inCart];
  const priced =
    Boolean(s.rate) || addons.length > 0 || s.priceHint !== undefined;
  const quote = useListingQuote({
    ...(item ?? { listingId: "", priceId: "" }),
    quantity: s.quantityValid ? s.quantity : 1,
    addons,
    enabled:
      priced && Boolean(item) && s.quantityValid && s.priceHint === undefined,
  });
  const currency = quote.quote?.currency ?? s.forSale?.currency;
  if (!priced || !item || !s.quantityValid) return null;
  if (s.priceHint !== undefined)
    return <p className="bb-line-price bb-hint">{s.priceHint}</p>;
  const line = quote.line;
  const row = (l: NonNullable<typeof line>, where = "") => ({
    name: l.name,
    count: l.kind === "addon" && l.quantity != null ? ` × ${l.quantity}` : "",
    where: where && ` on ${where}`,
    amountCents: l.amountCents,
    ...(l.quoteStatus ? { quoteStatus: l.quoteStatus } : {}),
    ...(l.listedAmountCents != null
      ? { listedAmountCents: l.listedAmountCents }
      : {}),
  });
  const more = [
    ...quote.addonLines.flatMap((l, i) => {
      // One charged apart on some of the items is a row for each part.
      const parts = quote.parts[i + 1] ?? [];
      if (parts.length > 1)
        return parts.map((part) => row(part, quotedPartLabel(part, parts)));
      return l ? [row(l)] : [];
    }),
    ...quote.extraLines.map((l) => row(l)),
  ];
  if (line?.amountCents != null && more.length === 0)
    return (
      <p className="bb-line-price" role="status" data-state="ready">
        <LineAmount
          line={line}
          currency={currency}
          className="bb-line-price__amount"
        />
        {s.quantity > 1 &&
          line.unitAmountCents != null &&
          !isQuotedLine(line) && (
            <span className="bb-line-price__each">
              {" "}
              for {s.quantity} ·{" "}
              <Money cents={line.unitAmountCents} currency={currency} /> each
            </span>
          )}
      </p>
    );
  if (line?.amountCents != null)
    return (
      <div className="bb-line-price" role="status" data-state="ready">
        <dl className="bb-totals">
          <div className="bb-totals__row">
            <dt>
              {s.listing?.name ?? "Item"} × {s.quantity}
            </dt>
            <dd>
              <LineAmount line={line} currency={currency} />
            </dd>
          </div>
          {more.map((l, i) => (
            <div className="bb-totals__row" key={i}>
              <dt>
                {l.name}
                {l.count}
                {l.where}
              </dt>
              <dd>
                <LineAmount line={l} currency={currency} />
              </dd>
            </div>
          ))}
          <div className="bb-totals__row">
            <dt>Total</dt>
            <dd>
              <Money
                cents={quote.quote?.subtotalCents}
                currency={currency}
                className="bb-line-price__amount"
              />
            </dd>
          </div>
        </dl>
        {/* The whole listing asked for, or the rest waiting: said apart. */}
        {quoteTotalsNote(quote.quote) && (
          <p className="bb-hint bb-totals__note">
            {quoteTotalsNote(quote.quote)}
          </p>
        )}
      </div>
    );
  if (quote.failure?.kind === "belowMinimum")
    return (
      <p className="bb-line-price bb-hint" data-state="error">
        {/* An add-on's own minimum is the server's to name. */}
        {(!quote.failure.lineIndex && s.minQuantityText) ||
          quote.failure.message}
      </p>
    );
  // Something to change here (a size too large for the place, a combination
  // with no price): asking again would be refused again.
  const refusal =
    Object.values(quote.sizeErrors ?? {})[0] ??
    (quote.failure?.kind === "invalid" ? quote.failure.message : undefined);
  if (refusal)
    return (
      <p className="bb-line-price bb-error" role="alert" data-state="error">
        {refusal}
      </p>
    );
  if (quote.error)
    return (
      <div className="bb-line-price" data-state="error">
        <p className="bb-error" role="alert">
          {quote.error}
        </p>
        <button
          type="button"
          className="bb-button bb-button--secondary"
          onClick={quote.refetch}
        >
          Try again
        </button>
      </div>
    );
  return (
    <p className="bb-line-price bb-hint" data-state="loading">
      Working out the price…
    </p>
  );
}

/**
 * One of the listing's options: buttons, or swatches when any value has a
 * colour. A value among colours with none of its own shows its picture.
 */
function OptionPickerField({
  picker,
  s,
}: {
  picker: OptionPicker;
  s: ListingSelection;
}) {
  const { name, swatches } = picker;
  const chosen = s.selected?.options?.[name];
  return (
    <fieldset className="bb-options" data-swatches={swatches ? "" : undefined}>
      <legend className="bb-label">
        {name}
        {swatches && chosen && (
          <span className="bb-options__chosen">: {chosen}</span>
        )}
      </legend>
      <div className="bb-options__values">
        {picker.values.map(({ value, colorHex, imageUrl }) => {
          const active = chosen === value;
          const available = s.isAvailable(name, value);
          const drawn = swatches && (colorHex || imageUrl);
          return (
            <button
              key={value}
              type="button"
              className={cx("bb-option", drawn && "bb-option--swatch")}
              aria-label={drawn ? value : undefined}
              title={drawn ? value : undefined}
              aria-pressed={active}
              data-selected={active ? "" : undefined}
              data-unavailable={!available && !active ? "" : undefined}
              onClick={() => s.choose(name, value)}
            >
              {drawn ? (
                <Swatch colorHex={colorHex} imageUrl={imageUrl} />
              ) : (
                value
              )}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/** One taking of an add-on: what its price asks, its questions, its size. */
function AddonEntryForm({
  a,
  entry,
  index,
  id,
  uploads,
}: {
  a: AddonChoice;
  entry: AddonEntry;
  index: number;
  id: string;
  uploads: ListingSelection["uploads"];
}) {
  const name = a.addon.name ?? "Add-on";
  // Several of one add-on are told apart; a single one needs no heading.
  const several = a.entries.length > 1 || a.inCart.length > 0;
  const number = a.inCart.length + index + 1;
  if (!a.repeatable && !entry.size.offered) return null;
  return (
    <div
      className="bb-addon__entry"
      {...(several ? { role: "group", "aria-label": `${name} ${number}` } : {})}
    >
      {several && (
        <div className="bb-addon__entry-head">
          <span className="bb-label" aria-hidden="true">
            {name} {number}
          </span>
          <button
            type="button"
            className="bb-button bb-button--ghost"
            aria-label={`Remove ${name} ${number}`}
            onClick={entry.remove}
          >
            Remove
          </button>
        </div>
      )}
      {entry.asks.map((choice, i) => (
        <RateChoicePicker
          key={choice.name}
          choice={choice}
          value={entry.rateChoices[choice.name]}
          onChange={(v) => entry.setRateChoice(choice.name, v)}
          id={`${id}-ask-${i}`}
        />
      ))}
      {entry.form.length > 0 && (
        <LineFieldsForm
          fields={entry.form}
          drafts={entry.answers}
          onChange={entry.setAnswers}
          errors={entry.answerErrors}
          onBusyChange={entry.setUploading}
          formKey={entry.key}
          idPrefix={`${id}-field`}
          price={a.price}
          reusable={uploads}
        />
      )}
      {entry.size.offered && (
        <SizeInput
          basis={entry.size.basis}
          sides={entry.size.sides}
          hint={entry.size.hint}
          value={entry.size.draft}
          onChange={entry.setSizeDraft}
          idPrefix={`${id}-size`}
          error={entry.sizeError ?? undefined}
        />
      )}
    </div>
  );
}

/** What a line in the cart was answered, in a few words: "Full front, Gold". */
const inCartText = (line: CartLine): string =>
  [
    cartLineDetail(line),
    ...(line.form ?? []).flatMap((f) =>
      pickedChoices(f, line.answers?.[f.fieldKey ?? ""]).map((c) => c.label)
    ),
  ]
    .filter(Boolean)
    .join(", ");

function AddonField({
  a,
  s,
  id,
}: {
  a: AddonChoice;
  s: ListingSelection;
  id: string;
}) {
  const locale = useLocale();
  const name = a.addon.name ?? "Add-on";
  const had = a.inCart.length > 0;
  // Paid apart from the item it goes on (a print invoiced later).
  const terms = addonTermsText(a.addon, a.price.currency, { locale });
  return (
    <div className="bb-addon" data-required={a.required ? "" : undefined}>
      <label className="bb-check" htmlFor={id}>
        <input
          id={id}
          className="bb-checkbox"
          type="checkbox"
          checked={a.chosen || had}
          disabled={a.locked || had}
          onChange={(e) => s.setAddonChosen(a.key, e.target.checked)}
        />{" "}
        {name}{" "}
        <span className="bb-hint">
          {priceText(a.price, { locale })}
          {a.required ? " · required" : ""}
        </span>
      </label>
      {terms && <p className="bb-hint bb-addon__terms">{terms}</p>}
      {had && (
        <p className="bb-hint">
          {[
            "In your cart already",
            a.inCart.map(inCartText).filter(Boolean).join("; "),
          ]
            .filter(Boolean)
            .join(": ")}
          . It goes on these too.
        </p>
      )}
      {a.entries.map((entry, i) => (
        <AddonEntryForm
          key={entry.key}
          a={a}
          entry={entry}
          index={i}
          id={`${id}-${i}`}
          uploads={s.uploads}
        />
      ))}
      {a.repeatable && (a.chosen || had) && (
        <button
          type="button"
          className="bb-button bb-button--secondary bb-addon__another"
          onClick={a.addAnother}
        >
          Add another {name}
        </button>
      )}
    </div>
  );
}

export interface ListingDetailProps {
  /** The listing to show; or give `listingId` and it is fetched. */
  listing?: Listing;
  listingId?: string;
  /** Where "View cart" links after an add. */
  cartHref?: string;
  /** Where "All listings" links. */
  backHref?: string;
  onAdded?: (result: AddResult) => void;
  className?: string;
}

/**
 * A listing page: images, the price (or rate and its tiers), option choices,
 * the size for a price by size with the server's price for it, the line's
 * form (file uploads included), quantity, and Add to cart.
 */
export function ListingDetail({
  listing: given,
  listingId,
  cartHref,
  backHref,
  onAdded,
  className,
}: ListingDetailProps) {
  const fetched = useListing(given ? null : listingId);
  const listing = given ?? fetched.listing;
  const s = useListingSelection(listing);
  const { Link, paths } = useStoreContext();
  cartHref ??= paths.cart;
  backHref ??= paths.shop;
  const locale = useLocale();
  const [imageIndex, setImageIndex] = useState(0);
  const back = backHref ? (
    <Link href={backHref} className="bb-back">
      All listings
    </Link>
  ) : null;

  if (!listing) {
    const state = fetched.notFound
      ? "missing"
      : fetched.error
        ? "error"
        : "loading";
    return (
      <div className={cx("bb-listing", className)} data-state={state}>
        {back}
        {fetched.notFound ? (
          <p className="bb-empty">This store doesn't show that listing.</p>
        ) : fetched.error ? (
          <div className="bb-alert" role="alert">
            <p>{fetched.error}</p>
            <button
              type="button"
              className="bb-button bb-button--secondary"
              onClick={fetched.refetch}
            >
              Try again
            </button>
          </div>
        ) : (
          <Spinner label="Loading" />
        )}
      </div>
    );
  }

  const images = s.images;
  const image = images[Math.min(imageIndex, Math.max(images.length - 1, 0))];
  const docs = listingDocuments(listing);
  const price = s.price;
  const headingId = `bb-listing-${listing.id}`;
  const loneAddons = s.addons.filter((a) => !a.group);
  const addonId = (a: AddonChoice) => `bb-addon-${listing.id}-${a.key}`;

  return (
    <article
      className={cx("bb-listing", className)}
      data-state="ready"
      aria-labelledby={headingId}
    >
      {back}
      <div className="bb-listing__layout">
        <div className="bb-listing__gallery">
          <div
            className="bb-listing__image"
            data-empty={image?.url ? undefined : ""}
          >
            {image?.url && (
              <img
                src={image.url}
                alt={s.selected?.name ?? listing.name ?? ""}
              />
            )}
          </div>
          {images.length > 1 && (
            <div className="bb-listing__thumbs">
              {images.map((file, i) => (
                <button
                  key={file.url}
                  type="button"
                  className="bb-listing__thumb"
                  aria-label={`Image ${i + 1} of ${images.length}`}
                  aria-pressed={i === imageIndex}
                  onClick={() => setImageIndex(i)}
                >
                  <img src={file.url} alt="" loading="lazy" />
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="bb-listing__main">
          <h2 id={headingId} className="bb-listing__name">
            {listing.name}
          </h2>
          <p className="bb-listing__price">
            {price ? (
              <>
                {priceText(price, { locale })}
                {price.cadence && (
                  <span className="bb-listing__cadence">
                    {" "}
                    · {cadenceLabel(price.cadence)}
                  </span>
                )}
              </>
            ) : (
              <span className="bb-hint">Unavailable</span>
            )}
          </p>
          {price?.rate && (
            <RateTable rate={price.rate} currency={price.currency} />
          )}
          {s.setupText && <p className="bb-hint">{s.setupText}</p>}
          {s.termsText && (
            <p className="bb-listing__terms">
              {s.termsText}
              {s.refundText && <span className="bb-hint"> {s.refundText}</span>}
            </p>
          )}

          {s.pickers.map((picker) => (
            <OptionPickerField key={picker.name} picker={picker} s={s} />
          ))}
          {s.twins.length > 1 && (
            <fieldset className="bb-options">
              <legend className="bb-label">Price</legend>
              <div className="bb-options__values">
                {s.twins.map((option) => {
                  const p = option.prices?.[0];
                  const active = option.id === s.selected?.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      className="bb-option"
                      aria-pressed={active}
                      data-selected={active ? "" : undefined}
                      onClick={() => s.chooseOption(option)}
                    >
                      {p
                        ? `${priceText(p, { locale })}${p.cadence ? ` · ${cadenceLabel(p.cadence)}` : ""}`
                        : (option.name ?? "Option")}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          )}

          {s.asks.map((choice, i) => (
            <RateChoicePicker
              key={choice.name}
              choice={choice}
              value={s.rateChoices[choice.name]}
              onChange={(v) => s.setRateChoice(choice.name, v)}
              id={`bb-listing-ask-${listing.id}-${i}`}
            />
          ))}

          {loneAddons.length > 0 && (
            <fieldset className="bb-addons">
              <legend className="bb-label">Add-ons</legend>
              {loneAddons.map((a) => (
                <AddonField key={a.key} a={a} s={s} id={addonId(a)} />
              ))}
            </fieldset>
          )}
          {s.addonGroups.map((group) => (
            <fieldset
              key={group.name}
              className="bb-addons"
              data-missing={group.missing ? "" : undefined}
            >
              <legend className="bb-label">
                {group.name}{" "}
                <span className="bb-hint">(choose at least one)</span>
              </legend>
              {group.addons.map((a) => (
                <AddonField key={a.key} a={a} s={s} id={addonId(a)} />
              ))}
            </fieldset>
          ))}

          {s.form.length > 0 && (
            <fieldset className="bb-listing__form">
              <legend className="bb-label">Your details for this item</legend>
              <LineFieldsForm
                fields={s.form}
                drafts={s.answers}
                onChange={s.setAnswers}
                errors={s.answerErrors}
                onBusyChange={s.setUploading}
                formKey={s.formKey}
                idPrefix={`bb-listing-field-${listing.id}`}
                price={s.forSale}
                reusable={s.uploads}
              />
            </fieldset>
          )}

          {s.sizeQuestion.offered && (
            <SizeInput
              basis={s.sizeQuestion.basis}
              sides={s.sizeQuestion.sides}
              hint={s.sizeQuestion.hint}
              value={s.sizeDraft}
              onChange={s.setSizeDraft}
              idPrefix={`bb-listing-size-${listing.id}`}
              error={s.sizeError ?? undefined}
            />
          )}
          <LinePrice s={s} />

          <div className="bb-listing__buy">
            <div className="bb-field bb-listing__qty">
              <label className="bb-label" htmlFor={`bb-qty-${listing.id}`}>
                Quantity
                {s.minQuantityText && (
                  <span className="bb-hint"> ({s.minQuantityText})</span>
                )}
              </label>
              <input
                id={`bb-qty-${listing.id}`}
                className="bb-input"
                type="number"
                inputMode="numeric"
                min={1}
                max={MAX_LINE_QUANTITY}
                step={1}
                value={s.quantityText}
                disabled={!s.forSale}
                aria-invalid={!s.quantityValid || undefined}
                onChange={(e) => s.setQuantityText(e.target.value)}
              />
            </div>
            <AddToCartButton selection={s} {...(onAdded ? { onAdded } : {})} />
          </div>
          {!s.quantityValid && s.forSale && (
            <p className="bb-error">
              Enter a quantity from 1 to {MAX_LINE_QUANTITY}.
            </p>
          )}
          {s.subscriptionOnly && (
            <p className="bb-hint">
              This is sold as a subscription, which can't be bought online here.
            </p>
          )}
          {s.added?.ok && (
            <p className="bb-status" role="status">
              Added to your cart.
              {cartHref && (
                <>
                  {" "}
                  <Link href={cartHref} className="bb-link">
                    View cart
                  </Link>
                </>
              )}
            </p>
          )}
          {s.added && !s.added.ok && (
            <p className="bb-error" role="alert">
              {s.added.message}
            </p>
          )}

          {listing.description && (
            <p className="bb-listing__description">{listing.description}</p>
          )}
          {docs.length > 0 && (
            <ul className="bb-listing__docs">
              {docs.map((file, i) => (
                <li key={file.url}>
                  <a
                    href={file.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="bb-link"
                  >
                    {listing.name} document {i + 1}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </article>
  );
}
