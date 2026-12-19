import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  Cart,
  Checkout,
  ListingDetail,
  ListingGrid,
  StoreProvider,
} from "@bookingbutler/store/react";
import { BASE, listing, shirt, STORE } from "../helpers";

/**
 * Next.js (Cache Components) fails the build of a page whose client
 * components read the clock or a random number while prerendering.
 */
describe("rendering on the server", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    ["Cart", <Cart />],
    ["Checkout", <Checkout />],
    ["ListingDetail", <ListingDetail listing={listing} />],
    ["ListingDetail with add-ons", <ListingDetail listing={shirt} />],
    [
      "ListingGrid",
      <ListingGrid initialData={{ listings: [listing], total: 1 } as never} />,
    ],
  ])("%s reads no clock and no random number", (_name, ui) => {
    const now = vi.spyOn(Date, "now");
    const random = vi.spyOn(Math, "random");
    const html = renderToString(
      <StoreProvider storeId={STORE} baseUrl={BASE}>
        {ui}
      </StoreProvider>
    );
    expect(html).not.toBe("");
    expect(now).not.toHaveBeenCalled();
    expect(random).not.toHaveBeenCalled();
  });
});
