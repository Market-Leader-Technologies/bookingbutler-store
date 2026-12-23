# @bookingbutler/store

Put a BookingButler storefront on any website: browse listings, keep a cart,
show the server's prices and totals, and send the shopper to the hosted pay
page to check out.

- **`@bookingbutler/store`**: the framework-free core. A typed client for the
  public store API, an observable cart kept in `localStorage` and saved to
  the server as a stored cart, debounced
  newest-wins quoting, error classification and display formatting. Zero
  runtime dependencies, nothing touched at import time (SSR-safe).
- **`@bookingbutler/store/react`**: hooks and accessible, unstyled components
  for React 18+ (built for Next.js app router; every file is `"use client"`).
- **`@bookingbutler/store/styles.css`**: an optional default look.

The public store routes need no login and answer any origin (CORS `*`), so
everything runs in the shopper's browser with no secrets. Payment happens on
the hosted pay page: the SDK never talks to the payment provider.

## Install

```bash
npm install @bookingbutler/store
# or: pnpm add @bookingbutler/store
```

Node 20+ for server rendering. React 18 or 19 for the React kit (an optional
peer dependency: the core needs nothing).

You need one value from BookingButler, and optionally a second:

| Value     | Where                                                                                                                                          |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `storeId` | the store's id (Store settings). The store must be public.                                                                                     |
| `baseUrl` | optional: the API origin (no `/api/v1`). Defaults to production, `https://api.bookingbutler.ai`; set it only to point at a dev or staging API. |

## The one rule: no money math on the client

Every price, deposit, subtotal, shipping charge, tax and total the shopper
sees comes from `POST /public/stores/{storeId}/quote`, which runs the
checkout's own code. The SDK never multiplies a unit price by a quantity and
never works out a deposit, tax or total. A price with a rate (by size, in
tiers, with a minimum) or a listing that takes a deposit would come out wrong
the moment a page did. Its one sum is the row of a print charged in parts,
which adds the parts' quoted amounts (`view.amounts`).

What this means for your code:

- Show `view.amounts[i]` for a cart line (its quoted amount, parts included),
  `quote.subtotalCents`, `quote.totalCents`, `quote.dueNowCents`. Never `unitAmountCents * quantity`.
- **The server prices the cart as a whole.** The lines of one listing count
  together for quantity breaks (six S and six 2XL are priced as 12), an
  add-on is charged for the listing's items, and setup fees come back as
  lines of their own after the cart's (`kind: "setup"`). `quote.lines[i]`
  answers the cart's i-th line up to `cart.lines.length`; draw the fees as
  rows of their own (`view.extraLines`). After any change, redraw every line
  of that listing from the new quote (`quoteView` drops them all meanwhile).
- **`unitAmountCents` on a price can be 0 and not mean free** (a price on a
  pricing matrix). For a listing show `priceText(price)` ("from $9.40", from
  `fromCents`); for a cart line, the quote's `lines[i].unitAmountCents`.
- Until the quote answers, show "working it out". After a failed quote, show
  no figures (the hooks' `quote` is `undefined` and `failed` is `true`).
- While shopping, quote **without** `includeTax`. At the checkout step, once
  delivery is chosen, quote again with `shippingMethodId`, the address and
  `includeTax: true`. When `quote.complete` is `true`, those are exactly the
  figures the payment will be for. (Each tax quote is a calculation on the
  shop's payment account, so it waits for a delivery choice.)
- Send the taxed quote with exactly the lines, method and address the
  checkout will send (`quoteRequest` and `checkoutRequest` build both from
  the same cart and choice). The checkout then reuses that quote's tax
  calculation for two minutes instead of making a second one.
- For a delivery, ask for the taxed quote only once the shipping options
  have answered for the address as typed now, and after a longer pause
  (`TAXED_QUOTE_DEBOUNCE_MS`), so typing an address sends one taxed quote,
  not one per pause. Never ask again for a request already answered
  (`createQuoter({ reuseAnswers: true })`). `useCheckout` and `<Checkout>` do
  all of this.
- Checkout lines are `{ listingId, priceId, quantity, size?, rateChoices?,
fields? }`. Never product ids or amounts. `checkoutRequest()` builds them.

The test suite has a tripwire (`tests/core/no-client-math.test.ts`) that fails
on `…Cents *`, `+ …Cents` and the like anywhere in `src/`.

## Quick start: Next.js app router

Four files under `app/shop/` (the whole set, with listing and checkout pages,
is in [`examples/next-app-router`](examples/next-app-router)):

```tsx
// app/shop/providers.tsx
"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { StoreProvider, type StorePaths } from "@bookingbutler/store/react";

// Functions (Link, paths) can't be passed from a server component to a
// client one, so they are set here, once.
const paths: StorePaths = {
  shop: "/shop",
  listing: (l) => `/shop/${l.id}`,
  cart: "/shop/cart",
  checkout: "/shop/checkout",
};

export function ShopProviders({ children }: { children: ReactNode }) {
  return (
    <StoreProvider
      storeId={process.env.NEXT_PUBLIC_BOOKINGBUTLER_STORE_ID!}
      baseUrl={process.env.NEXT_PUBLIC_BOOKINGBUTLER_API_URL} // optional; production by default
      linkComponent={Link}
      paths={paths}
    >
      {children}
    </StoreProvider>
  );
}
```

```tsx
// app/shop/layout.tsx
import "@bookingbutler/store/styles.css";
import { ShopProviders } from "./providers";

export default function ShopLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <ShopProviders>{children}</ShopProviders>;
}
```

```tsx
// app/shop/page.tsx: the listings, with a cart and checkout beside them
import { Cart, Checkout, ListingGrid } from "@bookingbutler/store/react";

export default function ShopPage() {
  return (
    <>
      <ListingGrid />
      <Cart />
      <Checkout />
    </>
  );
}
```

```tsx
// app/shop/[listingId]/page.tsx
import { ListingDetail } from "@bookingbutler/store/react";

export default async function ListingPage({
  params,
}: {
  params: Promise<{ listingId: string }>;
}) {
  return <ListingDetail listingId={(await params).listingId} />;
}
```

```bash
# .env.local
NEXT_PUBLIC_BOOKINGBUTLER_API_URL=https://<API origin>
NEXT_PUBLIC_BOOKINGBUTLER_STORE_ID=<store id>
```

**Server rendering.** The core client works in server components, so pages
can fetch on the server (SEO, no spinner) and hand the data over:

```tsx
import { createStoreClient } from "@bookingbutler/store";
const client = createStoreClient({ storeId, baseUrl });
const firstPage = await client.listListings({ limit: 24 });
return <ListingGrid initialData={firstPage} params={{ limit: 24 }} />;
// and <ListingDetail listing={await client.getListing(id)} />
```

The cart renders empty on the server and during hydration, then shows the
saved cart, so markup always matches. Money is formatted in `en-US` by default
on both sides (set `locale` on the provider to change it).

## Hooks only

Use the hooks and draw everything yourself. Components and hooks mix freely.

```tsx
"use client";
import { formatMoney } from "@bookingbutler/store";
import { useCart, useCartQuote, useListings } from "@bookingbutler/store/react";

export function MiniShop() {
  const { listings, loading } = useListings({ limit: 12 });
  const cart = useCart();
  const pricing = useCartQuote(); // POST /quote, debounced, newest wins

  return (
    <div>
      {loading && <p>Loading…</p>}
      {listings.map((l) => (
        <p key={l.id}>{l.name}</p>
      ))}
      <p>
        {cart.itemCount} items ·{" "}
        {pricing.subtotalCents != null
          ? formatMoney(pricing.subtotalCents, pricing.quote?.currency)
          : pricing.failed
            ? "—"
            : "Working it out…"}
      </p>
    </div>
  );
}
```

| Hook                                    | Gives                                                                                                                           |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `useStore()`                            | the store (name, description, categories, tags, `closed`)                                                                       |
| `useListings(params, opts)`             | a page of listings (`q`, `categoryId`, `tagId`, `limit`), `loadMore`, `hasMore`                                                 |
| `useListing(id)`                        | one listing with options, prices and its form; `notFound` on 404                                                                |
| `useListingSelection(listing)`          | options and swatches, what the price asks, size, quantity, answers, uploads, add-ons, `add()`: everything `ListingDetail` draws |
| `useListingQuote({...})`                | the server's price for one line (and its add-ons) as chosen, before it is in the cart                                           |
| `useCart()`                             | the cart and `add / addMany / setQuantity / setSize / setAnswers / setRateChoices / remove / clear`                             |
| `useCartQuote()`                        | the goods quote: per-line `amountCents`, `subtotalCents`, due today (one request per page)                                      |
| `useShippingOptions({address})`         | delivery options for the cart and address (debounced)                                                                           |
| `useCheckoutQuote({shipping, enabled})` | the taxed quote; pass `enabled: false` until delivery is chosen                                                                 |
| `useCheckout()`                         | the whole checkout: contact, address, method, both quotes, validation, `submit()`                                               |
| `useReceiptDownload({token, order?})`   | an order's receipt: `available`, `downloading`, `error`, `download()`                                                           |
| `useStoreClient()`                      | the raw typed client                                                                                                            |

## Vanilla JavaScript

No framework, no build step: the core is one ES module with no imports.

```html
<script type="module">
  import {
    createStoreClient,
    createCart,
    createQuoter,
    formatMoney,
    cardPriceText,
    createCheckout,
    isQuoteRequested,
    redirectToCheckout,
  } from "https://cdn.jsdelivr.net/npm/@bookingbutler/store@0.5.0/dist/index.js";

  const client = createStoreClient({ storeId: "…", baseUrl: "https://…" });
  const cart = createCart({ storeId: client.storeId, client });
  const quoter = createQuoter({ client });
  cart.reload(); // the stored cart: was it ordered?
  addEventListener("pageshow", (e) => e.persisted && cart.reload());

  const { listings } = await client.listListings({ limit: 24 });
  // … draw listings with cardPriceText(listing) …

  cart.subscribe((c) => quoter.update(c));
  quoter.subscribe(() => {
    const view = quoter.view(); // only figures for the cart as it is now
    subtotal.textContent =
      view.subtotalCents != null
        ? formatMoney(view.subtotalCents, view.quote.currency)
        : "…";
  });
  quoter.update(cart.getSnapshot());

  // Checkout: saves the stored cart, sends ids and quantities only, and
  // settles the cart with the answer (see createCheckout).
  // Submit only once a quote for the cart as it is now has answered: it alone
  // says whether this pays or asks for a quote (quoter.view().quote).
  const checkout = createCheckout({ client, cart });
  const result = await checkout.submit({ name, email }, { methodId });
  if (isQuoteRequested(result)) {
    // Asked for, not ordered (see "Mixed carts and quote requests"): no pay
    // page. The cart is finished; anything added meanwhile is the next one.
    showConfirmation(result.customerEmail, result.shopUrl);
  } else if (result.checkoutUrl) redirectToCheckout(result.checkoutUrl);
  else showError("The order was made but its payment page wasn't. Try again.");
</script>
```

A complete page (listings, options, sizes, cart, delivery, taxed totals) is
in [`examples/vanilla.html`](examples/vanilla.html). Run `pnpm build`, serve
the repo root (`python3 -m http.server`), and open
`/examples/vanilla.html?store=<id>` (add `&api=<origin>` for a non-production API).

## Components

All are semantic HTML with labels, live regions for status and errors, and
`aria-invalid`/`aria-describedby` on fields. They are unstyled unless you
import the stylesheet, and every element has a stable `bb-` class plus
`data-state` / `data-selected` / `data-invalid` attributes to style against.
Each takes a `className`.

| Component                                                                                                                          | What it is                                                                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<StoreProvider>`                                                                                                                  | `storeId`; optional `baseUrl`, `fetch`, `client`, `cart`, `storage`, `locale`, `linkComponent`, `paths`, `initialStore`                                                                                         |
| `<ListingGrid>`                                                                                                                    | the listings as cards, "Load more"; `params`, `initialData`, `href`, `onSelect`, `renderCard`                                                                                                                   |
| `<ListingCard>`                                                                                                                    | one card: image, name, "From $40 · $20 today", payment note                                                                                                                                                     |
| `<ListingDetail>`                                                                                                                  | images, price or rate + tier table, options (swatches for colours), what the price asks, add-ons with their own forms, size, the line's form (file uploads included), the server's price, quantity, Add to cart |
| `<AddToCartButton>`                                                                                                                | with a `selection` (from `useListingSelection`) or a ready `line`                                                                                                                                               |
| `<Cart>`                                                                                                                           | lines with quantity, size and details; server-priced amounts, subtotal, due today / invoiced later                                                                                                              |
| `<Checkout>`                                                                                                                       | delivery options + address, contact, the taxed totals, "Continue to payment" → pay page; "Request a quote" → confirmation for a quote request                                                                   |
| `<QuoteRequestConfirmation request>`                                                                                               | "Quote requested" after a checkout answered 202: the email the shopper gave and a link back to `shopUrl`                                                                                                        |
| `<ReceiptLink token order?>`                                                                                                       | "Download receipt" for a placed order; disabled while it downloads, refusals said under it                                                                                                                      |
| `<SizeInput>`, `<LineFieldsForm>`, `<RateChoicePicker>`, `<Swatch>`, `<RateTable>`, `<Money>`, `<LineAmount>`, `<QuantityStepper>` | the pieces, for your own layouts                                                                                                                                                                                |

`data-state` values: listings `loading | ready | empty | error`; cart
`empty | loading | ready | error`; cart line `priced | pricing | needs-size | needs-choice`;
checkout `pending | ready | submitting | closed | empty`; totals
`pending | loading | partial | complete | updating | tax-unavailable | error`
(`updating`: a 429, the last figures shown dimmed until it asks again);
receipt `ready | downloading | error`.

## Theming

```css
@import "@bookingbutler/store/styles.css";

:root {
  --bb-accent: #d9480f; /* buttons, selection, focus */
  --bb-accent-text: #fff;
  --bb-text: #1d1c1a;
  --bb-muted: #6b6860;
  --bb-border: #dedad0;
  --bb-surface: #fff;
  --bb-surface-2: #efede6;
  --bb-danger: #b42318;
  --bb-radius: 14px;
  --bb-font: "Inter", system-ui, sans-serif;
  --bb-card-min: 240px; /* grid column width */
}
```

All rules sit in the `bookingbutler` cascade layer, so any rule of yours that
isn't in a layer wins with no `!important`. With Tailwind v4, import the
stylesheet **before** `tailwindcss` (or declare
`@layer bookingbutler, theme, base, components, utilities;`) so utilities
passed through `className` win too. The default look works from 375px up and
keeps touch targets at least 44px. For dark mode, set the variables under
your own `prefers-color-scheme` or `.dark` rule.

## Stored carts

The cart is kept in `localStorage` and, given the client (`StoreProvider`
passes it; in plain JavaScript `createCart({ storeId, client })`), on the
server as a **stored cart**, so the server can say when it was ordered
instead of the page guessing.

- **Start lazily.** The first add starts the server cart (`POST /carts`) and
  its `token` is kept in storage under the cart's key, beside a copy of the
  lines for drawing before the network answers.
- **Save after each change**, after half a second (`CART_SAVE_DEBOUNCE_MS`),
  every line each time, one request at a time; whatever changed meanwhile
  is sent when it returns. `clear()` means "the shopper emptied the cart" and
  saves it empty. Until the server confirms a change, storage marks the
  cart `unsaved`, so a change the page didn't get to send (a reload or a new
  tab within that half second) is still the newest on the next load.
- **Load.** `reload()` (and the first subscriber) reads it back
  (`GET /carts/{token}`). The server's lines win, unless storage holds a
  change it never got: then that is sent instead (and a cart that was never
  started is started). `name` and `options` are
  the listing's as they are now. A line it no longer sells is marked
  `unavailable` (the cart offers only "Remove"). A file answer whose upload
  the server no longer lists (it expired after a day, or another checkout
  used it) is dropped and named in `expiredUploads`: the line asks for the
  file again. A line this browser never drew is `incomplete`: the cart reads
  its listing and fills in its form, rate and whether it is an add-on
  (`completeLine`).
- **Check out.** `checkoutRequest(cart, contact, shipping, { cartToken })`
  ties the order to the stored cart. **The cart is not cleared**: a shopper
  back from the pay page without paying finds it as it was.
- **After the redirect.** `StoreProvider` calls `reload()` when it mounts and
  on `pageshow` from the back/forward cache. `status: "ordered"` forgets the
  token and the lines; `open` shows the cart. A page that mounts without
  remounting the provider (a thank-you page under a shared layout) can call
  `useCart().store.reload()` itself.
- **Refusals.** A 404 (deleted after 30 days, or not a cart) forgets the
  token and keeps the lines; the next change starts a new cart. A 409
  `CART_ORDERED` (on a save, or the checkout) forgets the token and the
  lines (`discard()`). A 409 `PAYMENT_IN_PROGRESS` (the checkout) **keeps
  both**: the server finds the earlier payment by the token, so checking out
  without it could charge the shopper twice. A 429 waits a few seconds (`CART_SAVE_RETRY_MS`) and
  sends the latest state; the cart in memory is the truth and a 429 never
  shows as a lost cart. With no storage at all the cart lives in memory, no
  server cart is made, and checkout sends lines without `cartToken`.
- **Sent again**, `useCheckout` makes a new checkout when the cart has a
  token: the server closes the cart's earlier ones before the new one can be
  paid, so an old pay page (another tab may have replaced it) is never opened
  again. Without a token the server can't, so there an unchanged cart goes
  back to the pay page it already has rather than risk being paid for twice.
  Do the same in a checkout of your own.

The token is all there is: the cart isn't tied to a signed-in shopper, and
another device has another cart. The stored cart prices nothing; the quote
still says what it comes to.

## Quoted after review

Some prices are set by the shop once it has seen the work (custom artwork, a
print it has to look at first). Such a price has `quoted: true` and
`unitAmountCents: 0`, and the 0 never means free: `priceText(price)` says
"Quoted after review". A line at it comes back from the quote and the order
with `quoteStatus: "pending"`, `amountCents: 0` and nothing due today, and
waits until the shop's quote prices it (`quoteStatus: "set"`).

A line with a price can wait too: one bought from a listing that waits as a
whole for the quote of another of its lines (the shirts whose print is
quoted). It is `pending` with `amountCents: 0` and carries
`listedAmountCents`, what the catalog showed. That figure is what the shopper
saw, not money owed.

- `isQuotedLine(line)`: the line is waiting for the quote. Show
  `lineAmountText(line)` (or `<LineAmount line={line} />`) in place of its
  amount, never `formatMoney(line.amountCents)`: "$120.00, once the quote is
  accepted" when it has `listedAmountCents`, else "Quoted after review".
- Under the totals, show `quoteTotalsNote(quote)`: on an order with lines
  waiting it is `QUOTED_TOTALS_NOTE` ("The shop will send a quote for the
  rest. Nothing of it is charged until you accept."), since those lines are
  in none of the totals; on a quote request it is the request's terms.
  Don't pick it from `hasQuotedLines`, which is true on both.
- An add-on can be paid for differently from the items it goes on (a shirt
  paid at checkout, its print invoiced later): `addon.paymentTiming` and
  `addon.deposit`. `addonTermsText(addon)` says how. The cart line carries
  them, and the quote's line says what each part is due.

`<Cart>`, `<Checkout>` and the listing's add-on picker do all of this already.

An order line can also be `declined`: the customer accepted the shop's quote
without it. Its `amountCents` is 0 and was never charged. `isDeclinedLine`
tells, and `lineAmountText` / `<LineAmount>` say "Declined" (struck through
with the stylesheet), never "$0.00". It is only ever on an order, never on a
cart quote.

## Mixed carts and quote requests

A listing in the cart **waits for a quote** when the cart takes one of its
options at a quoted price, or a quoted add-on of it (unless the listing is
set, staff-side, to sell its items now and quote only the add-on). What
checkout does depends on the whole cart, and `checkoutMode(quote)` says
which:

| The cart                                 | `checkoutMode(quote)` | Checkout                                                                                                             |
| ---------------------------------------- | --------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Nothing waits                            | `standard`            | 201, an order to pay, as always                                                                                      |
| Some listings wait, something is payable | `mixed`               | 201, one order: what has a price is paid now (with the whole shipping charge); the waiting lines are held, `pending` |
| Every listing waits                      | `quoteRequest`        | 202, a quote request: a draft estimate, no order, no card, nothing charged                                           |

The mode comes from the quote (`quoteRequest` and the lines' `quoteStatus`),
never from the cart. Use the quote for the cart as it is now, not a held
(rate-limited) one, which may be for an older cart. The wording follows from
it: `checkoutLabel(mode)` for the button, `quoteTotalsNote(quote)` under the
totals, and `paysInParts(quote)` for whether to split "Due today" from
"Invoiced later".

### A mixed cart: pay now, wait for the rest

The quote's totals (`subtotalCents`, `taxCents`, `shipping`, `totalCents`,
`dueNowCents`) cover only the lines paid now. Draw the cart in two groups:

- `cartLineGroups(view, cart.lines)`: the groups to draw, in order:
  `{ kind, label?, indexes, extraLines }`, one `all` group when the cart isn't
  split, else `payNow` and `waiting` with their headings. While a changed
  cart is priced again, a line stays where the last answer put it. Draw every
  group in **one** list with stable keys and the headings as rows of their
  own, so no row changes parent: a row that moves remounts, which loses the
  focus and any upload in progress.
- `holdsLines(quote)`: the cart is ordered with some lines waiting.
- `payNowLines(lines)` / `waitingLines(lines)`: the same split for any quote
  or order lines, such as an order page's `lineItems`. On an order, lines the
  accepted quote has since priced (`set`) or left out (`declined`) are in
  neither.

The checkout is the usual one: pay `dueNowCents` on the pay page. Once the
customer accepts the shop's estimate, the held lines become `set` with their
amounts (or `declined`). `<Cart>` and `<Checkout>` draw both groups, with
`QUOTED_TOTALS_NOTE` under the totals.

### Every listing waits: a quote request

The checkout writes a draft estimate for the shop to price. It makes no
order, charges nothing and asks for no card, and the store needs no payment
processor. The shop sends the estimate, and the customer's acceptance makes
the order.

- The quote says which it will be: `quote.quoteRequest`. It is the only
  signal and it is authoritative, so don't predict it from the cart. When it
  is true, `dueNowCents` is 0, every line is `invoice_later`, and a taxed
  quote comes back `complete` with `taxCents: 0`. Label the button
  `QUOTE_REQUEST_LABEL` ("Request a quote"). Show no payment step and no "due
  today", say `QUOTE_REQUEST_TAX_TEXT` where the tax row would be, and
  `QUOTE_REQUEST_TERMS` under the totals. Keep sending the delivery choice:
  it is kept on the request.
- `client.checkout` returns `Order | QuoteRequested`. A quote request is a
  202 with `{ outcome: "quote_requested", customerEmail, shopUrl? }`, with no
  token and no `checkoutUrl`. Narrow with `isQuoteRequested(result)` before
  redirecting. Sent again, the same checkout is a 409 `CART_ORDERED`.
- `createCheckout({ client, cart }).submit(contact, shipping?)` does the
  submission for you, as `useCheckout` does. It saves the stored cart first
  and ties the order to it. Without a stored cart, it returns the same order
  for an unchanged cart. A quote request finishes the cart, and what the
  shopper added while it was out (`linesAddedSince`, units added to an
  identical item included) starts the next cart. Units added to a line that
  was sent ask for its files again (`expiredUploads`): the request used them.
  The cart's saves wait while the request is out (`cart.hold()`), so none
  reaches the finished cart. On 409 `CART_ORDERED` it forgets the cart and
  throws.
- Then show a confirmation: `QUOTE_REQUESTED_TITLE`, `QUOTE_REQUESTED_TEXT`,
  and `customerEmail` as the address the shopper gave. Don't promise when or
  how the quote arrives. There is no page, token or status for a request.

Send nothing until a quote for the cart as it is now has answered: before
that, nobody knows which of the two the checkout is. `useCheckout()` says so
with `outcomeKnown` (and `canSubmit` is false until then); `<Checkout>`'s
button reads `pendingLabel` ("Check out") and is disabled meanwhile.

`useCheckout()` has `quoteRequest`, `quoteRequested` (the 202 body) and an
`onQuoteRequested(request)` option. A 202 never redirects and never calls
`onCheckout`. `<Checkout>` swaps itself for `<QuoteRequestConfirmation>`, and
`<Cart>` drops the due-today split and shows the terms.

**Breaking in 0.5:** `client.checkout` and `useCheckout().submit` return the
union, so code that read `order.checkoutUrl` directly needs the
`isQuoteRequested` check first.

## Pricing matrices and add-ons

A price the server works out (a pricing matrix, a cost, columns, breaks read
from the whole run) carries `unitAmountCents: 0` and these instead:

- `fromCents`: the least one unit comes to today. `priceText(price)` says
  "from $9.40"; by size it is one unit of measure, "from $0.25 / sq in", or one
  piece of the least size when there is one (`rate.minItemMeasure`), "from
  $1.00". Without it, "Priced by size" for a price that needs a size, else
  "Price on quote".
- `sizeBasis`, `sizeUnit`: **the line must give a size**, what it measures
  (length, area, volume or weight) and the unit to start in. It is the one
  field to ask: a price by size has it, and so does one by quantity whose
  materials are cut to each size (a banner priced on what its vinyl costs), so
  `rate.basis` doesn't say. `sizeNeeded(price)` gives `{ basis, unit }`, or
  undefined. It doesn't mean there is no `fromCents`. A line without a size is
  refused: 400 keyed `lines[i].size`, on the quote and the checkout.
- `rate.minItemMeasure`: each piece is charged as at least this much, in
  `rate.unit` (squared for an area, cubed for a volume).
  `minItemMeasureText(rate)` is "Charged as at least 4 sq in", to say by the
  size input (it is in `sizeQuestion(...).hint`). A smaller piece is sold all
  the same: don't refuse it or change the size typed. When it applied, the
  quoted line has `pricing.minItemMeasureApplied`, and `formatLinePricing` says
  "40 sq in at $0.25, minimum size".
- `rate.minQuantity`: `minQuantityText(rate)` is "Minimum 12 pieces", for the
  listing's items together, not one size.
- `rate.setupCents`: `setupFeeText(rate)` is "+ $25.00 setup"; the quote adds
  it as a line of its own.
- `ask`: what else the shopper must choose ("Ink colours"). Nothing to ask
  when it is absent, even if `rate.columns` is there: the server works out
  what the item is (its colour, its size) by itself. `rateChoicesFor(price,
fields)` gives one picker per name, `{ name, values, other }`; with `other`,
  offer "Other" and a text field. Send the choices as the line's
  `rateChoices: { "Ink colours": "2" }`, with those names only. They are part
  of what makes two lines the same line.
- Each option's price has its own `rate`, so read the chosen option's again
  when the option changes.
- `rate.extras`: choices that cost extra (a metallic ink).
  `choiceExtraText(price, field, label)` is "+$0.50" when the extra's
  `attribute` is the question's (`field.attribute`, the shop's attribute its
  choices come from, like "Ink") and its `values` have the choice's label,
  whatever their case. A question without `attribute` carries no extras.
  Nothing is sent for it,
  and the quote's `pricing.extras` says what was charged
  (`pricingExtrasText`).
- A rate worked out from cost has no amount per tier: `rateHasAmounts(rate)`
  is false and `RateTable` draws nothing.

### Options and swatches

`listing.optionDetails` says how to draw the options, one entry per
`optionNames`: each value in the order people read them (S, M, L, 2XL), with a
`colorHex` when it is a colour. `optionPickers(listing)` gives them ready to
draw: `{ name, swatches, values: [{ value, colorHex?, imageUrl? }] }`. A name
with any colour is drawn as swatches; a value without one shows the picture of
the first option that has it, or its text. Never decide by the name: "Shade"
may be a colour and "Color" plain text.

### Add-ons

`listing.addons` (empty on a card) are drawn under the options as checkboxes
with their "from" price; a `required` one is ticked and can't be unticked.
Add-ons that share a `requiredGroup` ("Print method") are drawn together under
that name, and the cart needs at least one of them. Each is its own cart line,
`{ listingId, priceId, quantity: 1, rateChoices?, size?, fields? }`
(`addonLine`), with `kind: "addon"`: its quantity is the server's (the
listing's items in the cart, on the quote line), so it has no quantity input.
Removing a listing's last item removes its add-ons.

An add-on can **ask its own questions** (`addon.fields`): the artwork, the
place, the inks. Draw them as you draw a line's form.

- A question with a `rateChoice` answers what the price asks, so it gets no
  picker and is left out of `rateChoices`. Quotes carry the answers that can
  change a price; names and files go with the checkout only. A taxed quote is
  refused (400 keyed `lines[i].fields.<key>`) while a required question with a
  `rateChoice` or an `attribute` has no answer, so `useCheckout` waits for it.
- A select whose choices have a `colorHex` is drawn as swatches with the label
  and `code` ("PMS 186 C") as text.
- Offer a size when the add-on, an option or a choice picked has a `maxSize`.
  `sizeQuestion(...)` says whether to, which sides, where to start
  (`defaultSize`) and how much room there is. A size is never turned round to
  make it fit.
- Two places are two lines of one add-on with different answers. One upload
  may answer several lines of a checkout (`uploadsIn`), so a logo on the front
  and the back is sent once.

`useListingSelection` gives `addons` (each with its `entries`, one per time it
is taken, and `addAnother()`), `addonGroups`, `asks`/`rateChoices`/
`setRateChoice`, `pickers`, `sizeQuestion` and `priceHint` (what is still
missing before there is a price). Its `add()` checks every form and adds the
item and its add-ons together (`cart.addMany`). Add-ons already in the cart
go on the new items too, so they aren't asked for twice.

### A quote has more lines than the cart

`quote.lines[i]` is the i-th line sent. After those come the rest of any
add-on charged apart on some of the items (a print that costs more on dark
shirts; `kind: "addon"`), then the setup fees (`kind: "setup"`). Each has
`addedFor`, the index of the line sent it belongs to (`0` is one: check for
`undefined`). A placed order's lines don't have it. The quote view sorts them:

- `view.amounts[i]` is what the cart's i-th line comes to, all its parts in it.
- `view.parts[i]` is a split add-on's parts, each with its quantity and amount,
  to draw under that with `quotedPartLabel` ("14 on Darks", "10 on the rest").
- `view.extraLines` has only the fees, to draw as rows of their own. The
  options of one listing share a fee, and its `addedFor` names just the one
  whose fee is the largest, so don't draw it as that size's alone.

An entry
of `*` means everything else; never show it as it is.

An order has at most 100 lines (`MAX_CART_LINES`), the server's own included,
so a cart under that can still be refused: a 400 keyed `lines` whose message
says so.

### Upgrading from 0.2

The API no longer takes or returns the old shape, so this is a breaking
release. TypeScript names every place to change.

| Was                                                                            | Is                                                                              |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| `rateColumn: "2"` on a line, `lineFromListing`, `addonLine`, `useListingQuote` | `rateChoices: { "Ink colours": "2" }`                                           |
| `rate.columns.by`, `.values[].value`                                           | `rate.columns.axes[]`, `.values[].at[]`; draw `rateChoicesFor(price)`           |
| `hasRateColumns(rate)`, `addonColumns(price)`                                  | `rateChoicesFor(price, fields)` (empty: nothing to ask)                         |
| `useListingSelection`'s `columns`, `column`, `setColumn`                       | `asks`, `rateChoices`, `setRateChoice(name, value)`                             |
| its `setAddonColumn(key, value)`, `addons[].columns`, `.column`                | `addons[].entries[]`, each with `asks`, `rateChoices`, `setRateChoice`          |
| `missingRequiredAddons()` returns lines                                        | returns `{ lines, toChoose }`: add `lines`, send the shopper to choose the rest |
| `pricing.column`, `.columnBy`                                                  | `pricing.choices[]`                                                             |
| `view.extraLines` may hold add-on lines                                        | fees only; add-on parts are in `view.parts`, their sum in `view.amounts`        |

- A cart saved in the browser by 0.2 loses its `rateColumn`, and its line asks
  again.
- `optionValues` takes `listing.optionDetails` as a third argument, for the
  listing's order.
- A custom `client` passed to `createCart` can have `getListing`, to fill in
  lines it never drew.
- `MAX_CART_LINES` is 100 (was 50). `StoreFailure` gains `checkoutReplaced`
  and `paymentInProgress`: a `switch` over `kind` should handle them.
- A shop can take cards through Square. Shoppers still pay on the hosted page
  (`checkoutUrl`), so nothing changes, but an order's `stripePublishableKey`
  and `stripeConnectAccountId` are empty there: don't take that for an error.
  A site with its own order page can use `order.paymentInProgress` to say
  "Confirming your payment" rather than "Not paid".

### Upgrading from 0.1

- `useCheckout` (and `<Checkout>`) no longer call `cart.clear()` after the
  checkout: the cart stays full until the order is placed, and the stored
  cart says when it was. A page that cleared the cart itself should stop.
- `cart.reload()` now returns a promise and asks the server too.
- `CartLine` gains `kind`, `required`, `fields`, `unavailable` and
  `expiredUploads`.
- `StoreFailure` gains `belowMinimum`, `addonRequired`, `priceUnavailable`
  and `cartOrdered`. A `switch` over `kind` should handle them.
- A quote has more lines than the cart: stop at `cart.lines.length`.
- `CheckoutRequest.lines` is optional in the generated type (it may be left
  out with `cartToken`); `checkoutRequest()` still sends it.

## Errors

Every non-2xx answer throws a `StoreApiError` with `status`, `code` (e.g.
`STORE_CLOSED`), `details`, and the `field` / `lineIndex` / `fieldKey` its
first detail names. No answer at all (offline, CORS) is `status: 0`. A
request cancelled by a newer one rejects with an `AbortError`
(`isAbortError(e)`).

`classifyError(err, { lineNames })` turns one into what to do. A refusal
with a `code` is classified by its code alone; an older server's refusal
without one is still told by its sentence.

| `kind`              | When                                                                 | What to do                                                                                                                                                                                                                                        |
| ------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `invalid`           | 400 naming a field or line (`FIELD_VALIDATION_ERROR`)                | show `message` by `field` / `lineIndex`; `lineSizes[i]` on a size input, `lineFields[i][key]` on a form field                                                                                                                                     |
| …`needsAddress`     | 400 `ADDRESS_REQUIRED` (keyed `shippingAddress`, `field: "address"`) | the chosen method delivers and no address came with it: **keep the shopper's choice** and ask for the address                                                                                                                                     |
| …`refetchShipping`  | 400 `DELIVERY_METHOD_UNAVAILABLE` / `STORE_HAS_NO_DELIVERY`          | the method no longer reaches this cart or address: drop the choice, ask for the options again                                                                                                                                                     |
| …`needsShipping`    | 400 `DELIVERY_METHOD_REQUIRED`                                       | `includeTax` was sent with no method at a store that delivers: quote without it until a method is chosen                                                                                                                                          |
| `closed`            | 400 `STORE_CLOSED`                                                   | the store has closed; stop the checkout                                                                                                                                                                                                           |
| `belowMinimum`      | 400 `BELOW_MINIMUM_QUANTITY` (keyed `lines[i].quantity`)             | say `message` beside line `lineIndex` ("Screen print needs at least 4 pieces, and the cart has 1": it names the add-on when the minimum is the add-on's); keep the cart                                                                           |
| `addonRequired`     | 400 `ADDON_REQUIRED` (keyed `lines`)                                 | an add-on is missing, or one of a group: `missingRequiredAddons` gives the `lines` to add (the hooks do) and what the shopper has `toChoose`                                                                                                      |
| `priceUnavailable`  | 400 `PRICE_UNAVAILABLE` (keyed `lines[i].priceId`)                   | the shop has to fix the price: offer only "Remove" on line `lineIndex`                                                                                                                                                                            |
| `cartOrdered`       | 409 `CART_ORDERED` (checkout, a stored cart's save)                  | an order was placed from the cart: forget it (`cart.discard()`)                                                                                                                                                                                   |
| `checkoutReplaced`  | 409 `CHECKOUT_REPLACED` (checkout)                                   | the cart was checked out twice at once (another tab); only its newest checkout can be paid. Keep the cart and let them try again                                                                                                                  |
| `paymentInProgress` | 409 `PAYMENT_IN_PROGRESS` (checkout)                                 | an earlier payment for this cart isn't confirmed yet, so they may have paid. Keep the cart and its token, say so, and let them press again (never by itself): the next answer is the same, `cartOrdered` (it was paid) or a new order (it wasn't) |
| `notTaking`         | 400 `STORE_NOT_TAKING_ORDERS` (checkout, a taxed quote, an upload)   | the shop can't take payment: no checkout. A quote without `includeTax` still prices the cart                                                                                                                                                      |
| `nothingToPay`      | 400 `NOTHING_TO_PAY` (checkout, a taxed quote)                       | a cart that comes to nothing; no checkout                                                                                                                                                                                                         |
| `tax`               | 503                                                                  | show subtotal and shipping, "Tax will be added at payment"; checkout may continue                                                                                                                                                                 |
| `rateLimited`       | 429 (any route)                                                      | "Too many requests just now. Try again in a moment." See [Rate limits](#rate-limits)                                                                                                                                                              |
| `missing`           | 404                                                                  | the store or a listing is gone                                                                                                                                                                                                                    |
| `network`           | no answer                                                            | offline or blocked                                                                                                                                                                                                                                |

Every code is exported as a constant, and all of them as `STORE_ERROR_CODES`:

| Code                          | Status | Where                                   | `classifyError` / `classifyReceiptError` |
| ----------------------------- | ------ | --------------------------------------- | ---------------------------------------- |
| `STORE_CLOSED`                | 400    | quote, shipping options, checkout       | `closed`                                 |
| `STORE_NOT_TAKING_ORDERS`     | 400    | checkout, taxed quote, upload           | `notTaking`                              |
| `NOTHING_TO_PAY`              | 400    | checkout, taxed quote                   | `nothingToPay`                           |
| `DELIVERY_METHOD_REQUIRED`    | 400    | checkout, taxed quote                   | `invalid`, `needsShipping`               |
| `DELIVERY_METHOD_UNAVAILABLE` | 400    | checkout, quote with a method           | `invalid`, `refetchShipping`             |
| `ADDRESS_REQUIRED`            | 400    | checkout, quote with a delivered method | `invalid`, `needsAddress`                |
| `STORE_HAS_NO_DELIVERY`       | 400    | checkout, quote with a method           | `invalid`, `refetchShipping`             |
| `BELOW_MINIMUM_QUANTITY`      | 400    | quote, checkout                         | `belowMinimum`                           |
| `ADDON_REQUIRED`              | 400    | quote, checkout                         | `addonRequired`                          |
| `PRICE_UNAVAILABLE`           | 400    | quote, checkout                         | `priceUnavailable`                       |
| `CART_ORDERED`                | 409    | checkout, stored cart save              | `cartOrdered`                            |
| `CHECKOUT_REPLACED`           | 409    | checkout                                | `checkoutReplaced`                       |
| `PAYMENT_IN_PROGRESS`         | 409    | checkout                                | `paymentInProgress`                      |
| `ORDER_NOT_PLACED`            | 409    | receipt                                 | `notPlaced`                              |

`FIELD_VALIDATION_ERROR` comes with `details` keyed `lines[i].size`,
`lines[i].fields.<key>`, `lines[i].rateChoices`, `email`, `shippingAddress`… The bodies are typed
from the spec: a 400 is `ValidationErrorBody` (`{error, code?, details?}`), a
429 `RateLimitedBody` (`{error, message}`), the receipt's 409
`ReceiptConflictBody`, a stored cart's or the checkout's 409
`ConflictErrorBody` (`{error, code}`, typed `ConflictErrorCode`); 404 and
500 are `{error}`.

**An address the shopper is still typing is never sent.** `useCheckout` and
`<Checkout>` ask for a delivery's taxed quote only once the address has a
street, a city and a state or postal code, and once the shipping options
have answered for it as typed now. The server would refuse a missing address
(`ADDRESS_REQUIRED`) or a partial one (`FIELD_VALIDATION_ERROR`), but each
refused taxed quote still counts against that quote's own rate limit.

The hooks and components already do all of this: refusals land on the line or
field they name, a half-typed size (`"4."`) stays as typed, an answer for an
older cart is never shown beside a changed one, and after a failed quote no
figures are shown until one succeeds.

## Receipts

The SDK downloads receipts; it doesn't send them. **To email receipts to
shoppers**, the organization builds a workflow in BookingButler: trigger
_Order placed_ (or _Order paid_), the action **Create order receipt** (which
files the PDF in the organization's library under the order's contact), then
_Send email_ with that step's file attached. Run again for the same order,
the action replaces the earlier file, so one current receipt is kept.

`GET /public/orders/{token}/receipt` answers the order's receipt as a PDF,
made as the order stands now (payments and refunds since included), in the
shop's branding. It exists once the order is placed: `paymentStatus` is
anything but `pending`, including an order placed with nothing charged and a
canceled one.

```tsx
"use client";
import { ReceiptLink } from "@bookingbutler/store/react";

// On your order page, with the order's public token (and the order, if you
// have it; without it the order is read by its token first).
<ReceiptLink token={token} order={order} />;
```

`<ReceiptLink>` draws nothing until the order is placed, is disabled while a
download is in flight (receipts have a limit of their own) and says a
refusal under the button. `useReceiptDownload({ token, order?, onDownload? })`
is the same without the markup.

Without React:

```ts
import {
  classifyReceiptError,
  receiptAvailable,
  saveReceipt,
} from "@bookingbutler/store";

if (receiptAvailable(order)) {
  try {
    const receipt = await client.downloadReceipt(token, {
      orderNumber: order.orderNumber,
    });
    saveReceipt(receipt); // { blob, filename }: a browser download
  } catch (err) {
    show(classifyReceiptError(err).message);
  }
}
```

`filename` is the server's (`Receipt-<orderNumber>.pdf`, from
`Content-Disposition`, which the API exposes to other origins), else
`Receipt-<orderNumber>.pdf` from the `orderNumber` you pass, else
`Receipt.pdf`. Errors are JSON `{error, code}`:

| Status | `classifyReceiptError(e).kind`   | Message                                                          |
| ------ | -------------------------------- | ---------------------------------------------------------------- |
| 404    | `missing`                        | "Receipt not found."                                             |
| 409    | `notPlaced` (`ORDER_NOT_PLACED`) | the checkout was never completed: don't offer it while `pending` |
| 429    | `rateLimited`                    | "Try again in a moment." (10 in a burst, then 1 per 10 s per IP) |
| 503    | `unavailable`                    | "The receipt couldn't be made just now. Try again in a moment."  |
| none   | `network`                        | offline or blocked                                               |

## Rate limits

Every public route is rate-limited per IP address, and a 429 can come from
any of them. Its body is `{error: "rate limit exceeded", message: "Too many
requests. Please try again later."}`. **There is no `Retry-After` header**:
the answer doesn't say how long to wait, so the SDK waits a few seconds.

| Route                                                 | Limit                                      |
| ----------------------------------------------------- | ------------------------------------------ |
| `POST /quote` with `includeTax` or `shippingMethodId` | 20 in a burst, then 1 every 5 s (its own)  |
| `POST /quote` sent as anything but `application/json` | counted against the taxed quote's limit    |
| `GET /orders/{token}/receipt`                         | 10 in a burst, then 1 every 10 s (its own) |
| `POST /carts`, `PUT /carts/{token}`                   | 60, refilled one a second (their own)      |
| the other store, order, upload and checkout routes    | their own per-IP limits                    |

What the SDK does about it:

- Every 429 classifies as `rateLimited` with "Too many requests just now.
  Try again in a moment." (`RATE_LIMITED_MESSAGE`); `err.serverMessage` keeps
  the server's sentence.
- The quoters (`createQuoter`, `createShippingQuoter`, and every hook built
  on them) treat a 429 as "not yet": they keep the last figures or options
  (`retrying: true`, and the quote view's `held`), ask again after
  `RATE_LIMIT_RETRY_MS` (5 s), and give up after `RATE_LIMIT_RETRIES` (3)
  tries, failing like any other refusal (with a "Try again" button). A
  change made while waiting is asked for instead, after the usual pause.
- `held` figures are for an older request: show them marked as updating
  (`<Checkout>` dims them, `data-state="updating"`), never as the current total.
- The taxed quote waits longer (`TAXED_QUOTE_DEBOUNCE_MS`, 800 ms), waits
  for the shipping options to answer the address as typed, and never asks
  twice for a request already answered. Every request body is sent as JSON.
- Uploads and receipts don't retry by themselves: their messages say to try
  again in a moment, and `<ReceiptLink>` allows one download at a time.

## API surface

```ts
// @bookingbutler/store
createStoreClient({ storeId, baseUrl?, fetch?, headers? }): StoreClient  // baseUrl defaults to DEFAULT_BASE_URL
  .getStore() .listListings(params) .getListing(id) .uploadFile(file)
  .getShippingOptions(body) .quote(body) .checkout(body) .getOrder(token)
  .createCart(body?) .getCart(token) .saveCart(token, body)   // stored carts
  .downloadReceipt(token, { orderNumber? }) → { blob, filename }
createCart({ storeId, client?, storage?, storageKey?, syncTabs?, saveDebounceMs?, retryMs? }): CartStore
  .getSnapshot() .subscribe(fn) .add(line) .addMany(lines) .setQuantity(i, n) .setSize(i, size)
  .setAnswers(i, answers) .setRateChoices(i, choices) .remove(i) .clear() .dispatch(action) .itemCount()
  .reload() .token() .discard() .flush()
cartFromStored(cart, storedLines)  CART_SAVE_DEBOUNCE_MS  CART_SAVE_RETRY_MS
createQuoter({ client, debounceMs?, reuseAnswers?, retryMs?, retries? }): Quoter
  // .update(cart, { checkout?, enabled? }) .view() .subscribe .refetch .cancel
createShippingQuoter({ client, retryMs?, retries? }): ShippingQuoter  // .update(cart, address)
shippingOptionsKey(cart, address)    // what ShippingState.answeredFor is compared with
QUOTE_DEBOUNCE_MS  TAXED_QUOTE_DEBOUNCE_MS  RATE_LIMIT_RETRY_MS  RATE_LIMIT_RETRIES
quoteRequest(cart, checkout?)  checkoutRequest(cart, contact, shipping?, { cartToken? })  checkoutLines(cart)
quotedLines(sent, quoted, lines)  quoteExtraLines(quote, cartLineCount)  // setup-fee rows
quotedParts(sent, quoted, lines)  quotedPartLabel(part, parts)  // an add-on charged apart
quotedAmounts(sent, quoted, lines)   // what each cart line comes to, parts included
lineFromListing({ listing, option, price, quantity, size, answers, rateChoices })
optionPickers(listing)  optionValues(names, options, optionDetails?)
rateChoicesFor(price, fields?)  defaultRateChoices(price, fields?)  choiceExtraText  pricingExtrasText
listingAddons(listing)  addonPrice(addon)  addonLine({ listing, addon, rateChoices, answers, size })
missingRequiredAddons(cartLines, listings)  isAddonLine(line)  completeLine(line, listing)
sizeNeeded(price)  sizeQuestion({ rate, sizeBasis, sizeUnit, maxSize, form, answers, draft })  uploadsIn(answers[])
StoreApiError  classifyError  isAbortError  uploadErrorMessage  createUploader  RATE_LIMITED_MESSAGE
receiptAvailable(order)  receiptFileName(contentDisposition, orderNumber?)  saveReceipt({ blob, filename })
classifyReceiptError
STORE_CLOSED  STORE_NOT_TAKING_ORDERS  NOTHING_TO_PAY  DELIVERY_METHOD_REQUIRED
DELIVERY_METHOD_UNAVAILABLE  ADDRESS_REQUIRED  STORE_HAS_NO_DELIVERY  BELOW_MINIMUM_QUANTITY
ADDON_REQUIRED  PRICE_UNAVAILABLE  CART_ORDERED  CHECKOUT_REPLACED
PAYMENT_IN_PROGRESS  ORDER_NOT_PLACED
STORE_ERROR_CODES  // all of them; type StoreErrorCode
formatMoney  priceText  formatRate  formatTier  formatSize  formatLinePricing
rateHasAmounts  minQuantityText  minItemMeasureText  setupFeeText
cardPriceText  paymentTermsText  quotedTermsText  shippingChargeText
addonTermsText  isQuotedLine  hasQuotedLines  isDeclinedLine  lineAmountText
payNowLines  waitingLines  holdsLines(quote)  cartLineGroups(view, lines)
lineAmountOf(line, { parts?, cents? })  // priced | listed | pending | declined | unavailable
checkoutMode(quote)  checkoutLabel(mode)  quoteTotalsNote(quote)  paysInParts(quote)
createCheckout({ client, cart }).submit(contact, shipping?)  linesAddedSince(sent, current)
safeHttpUrl(url)  PAY_NOW_LABEL  WAITING_LABEL
QUOTED_PRICE_TEXT  QUOTED_TOTALS_NOTE  DECLINED_LINE_TEXT  LISTED_AMOUNT_SUFFIX
isQuoteRequested(result)  QUOTE_REQUEST_LABEL  QUOTE_REQUEST_TERMS  QUOTE_REQUEST_TAX_TEXT
QUOTE_REQUESTED_TITLE  QUOTE_REQUESTED_TEXT
SizeDraft helpers: emptySizeDraft  sizeFromDraft  checkSizeDraft  sizeDraftFrom
redirectToCheckout(url)
// and every API type: Store, Listing, Price, Quote, QuoteLine, Order, OrderLine,
// QuoteRequested, CheckoutResult (Order | QuoteRequested), CheckoutOutcome
// (a shopper's line: no cost fields), ListingAddon, ListingOptionDetail, StoredCart,
// StoredCartLine, ValidationErrorBody, RateLimitedBody, ReceiptConflictBody,
// ConflictErrorBody, StoreErrorBody, LineKind, PriceKind, …
```

Types come from the backend's `swagger.json`, filtered to the public store
routes: `pnpm generate:types <path/to/swagger.json>` rewrites
`src/core/generated/openapi.ts` (the path, or `$BB_SWAGGER`, is required). It
fails if the spec lacks the error bodies or the public order line the SDK
types against.
This is a maintainers' step: the spec comes from the BookingButler backend.
Commit the result; a contract change then shows up as a type error.

## Development

```bash
pnpm install
pnpm typecheck
pnpm test        # vitest + jsdom
pnpm build       # tsup: ESM + CJS + .d.ts, and dist/styles.css
pnpm format
```

## Releasing

Automatic: [`publish.yml`](.github/workflows/publish.yml) tests every push to
`main`, then publishes the version in `package.json` if npm doesn't have it.
A push that leaves the version alone is only tested. To release:

1. `npm version patch|minor|major` on `main` (it commits and tags).
2. `git push --follow-tags`, then watch the repository's Actions tab.
3. Update the version in any page that pins it: a site gets the new one only
   when its own dependency is raised.

There is no npm token to keep. The package's settings on npmjs.com name this
repository and `publish.yml` as its trusted publisher, with `npm publish`
allowed. Renaming the file or the repository breaks that until it is changed
there too. A version can never be published twice, so a mistake is fixed by
releasing the next one.

## License

[MIT](LICENSE) © Market Leader Technologies
