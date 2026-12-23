"use client";

import { useId, type ReactNode } from "react";
import {
  QUOTE_REQUESTED_TEXT,
  QUOTE_REQUESTED_TITLE,
  safeHttpUrl,
  type QuoteRequested,
} from "@bookingbutler/store";
import { cx } from "./primitives";

export interface QuoteRequestConfirmationProps {
  /** The checkout's 202 body (`useCheckout().quoteRequested`). */
  request: QuoteRequested;
  /** The link back to the shop's text. Default "Back to the shop". */
  backLabel?: ReactNode;
  className?: string;
}

/**
 * What the shopper sees after a checkout asked the shop for a quote: no
 * order was made and nothing was charged. It says the shop will send the
 * quote and shows the email the shopper gave (echoed back, not a promise of
 * when or how the quote arrives), with a link back to `shopUrl`. There is
 * no page to load for a request: it takes the 202 body itself.
 */
export function QuoteRequestConfirmation({
  request,
  backLabel = "Back to the shop",
  className,
}: QuoteRequestConfirmationProps) {
  const email = request.customerEmail?.trim();
  const shopHref = safeHttpUrl(request.shopUrl);
  const titleId = `bb-qr-${useId().replace(/:/g, "")}`;
  return (
    <section
      className={cx("bb-quote-requested", className)}
      role="status"
      aria-labelledby={titleId}
    >
      <h2 id={titleId} className="bb-quote-requested__title">
        {QUOTE_REQUESTED_TITLE}
      </h2>
      <p>{QUOTE_REQUESTED_TEXT}</p>
      {email && (
        <p className="bb-hint">
          The email you gave: <strong>{email}</strong>
        </p>
      )}
      {shopHref && (
        <a href={shopHref} className="bb-link">
          {backLabel}
        </a>
      )}
    </section>
  );
}
