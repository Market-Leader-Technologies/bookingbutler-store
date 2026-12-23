import {
  applyCartAction,
  cartCurrency,
  cartFromStored,
  cartItemCount,
  checkoutLines,
  EMPTY_CART,
  sanitizeCart,
  type Cart,
  type CartAction,
  type CartLine,
  type CartResult,
} from "./cart";
import type { StoreClient } from "./client";
import { CART_ORDERED, HTTP, isStoreApiError } from "./errors";
import type { FieldDrafts } from "./fieldAnswers";
import { completeLine } from "./listing";
import type { RateChoices } from "./rateChoices";
import type { CurrencyCode, LineSize } from "./types";

/** The slice of `Storage` a cart needs; `localStorage` fits. */
export interface CartStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** How long after a change the stored cart is saved. */
export const CART_SAVE_DEBOUNCE_MS = 500;
/**
 * The wait before saving again after a 429. Saves have a limit of their own
 * (60, refilled one a second, per address) and the API sends no Retry-After.
 */
export const CART_SAVE_RETRY_MS = 5000;

export interface CreateCartOptions {
  storeId: string;
  /**
   * Where the cart is kept. Defaults to `window.localStorage`, looked up on
   * first use (never at import or creation), so the cart is SSR-safe. Pass
   * `null` for a cart that lives only in memory.
   */
  storage?: CartStorage | null;
  /** The storage key; defaults to `bookingbutler.cart.<storeId>`. */
  storageKey?: string;
  /** Follow changes another tab makes to the same cart. Default true. */
  syncTabs?: boolean;
  /**
   * The store's client. With it the cart is also kept on the server (a
   * stored cart): started on the first add, saved after each change, read
   * back on `reload()`, and emptied by the server once an order made from it
   * is placed. Without it, or without storage to keep the cart's token in,
   * the cart lives in the browser alone.
   *
   * With `getListing` too, a line that came without its listing's say about
   * it (`incomplete`) is filled in from the listing.
   */
  client?: Pick<StoreClient, "createCart" | "getCart" | "saveCart"> &
    Partial<Pick<StoreClient, "getListing">>;
  /** The pause after a change before it is saved. */
  saveDebounceMs?: number;
  /** The wait before saving again after a 429. */
  retryMs?: number;
}

export interface CartStore {
  readonly storeId: string;
  readonly storageKey: string;
  /** The current cart. The same object until something changes it. */
  getSnapshot(): Cart;
  /** Called after every change. Returns an unsubscribe function. */
  subscribe(listener: (cart: Cart) => void): () => void;
  /** Applies a change; the result says whether the rules allowed it. */
  dispatch(action: CartAction): CartResult;
  add(line: CartLine): CartResult;
  /** An item and its add-ons together: all of them go in, or none. */
  addMany(lines: CartLine[]): CartResult;
  setQuantity(index: number, quantity: number): CartResult;
  /** A new size for a line by size; `undefined` while it is half typed. */
  setSize(index: number, size: LineSize | undefined): CartResult;
  setAnswers(index: number, answers: FieldDrafts): CartResult;
  /** What the line's price asks, chosen again (`rateChoicesFor`). */
  setRateChoices(index: number, rateChoices: RateChoices): CartResult;
  remove(index: number): CartResult;
  /** The shopper emptied the cart (the stored cart is saved empty). */
  clear(): CartResult;
  /** How many items, for a badge. */
  itemCount(): number;
  currency(): CurrencyCode | undefined;
  /**
   * Read the cart again: storage, then the stored cart on the server. Call
   * it when the page mounts and on `pageshow` (back from the pay page).
   * `status: "ordered"` forgets the cart (it was paid for); `open` shows it
   * as the server has it.
   */
  reload(): Promise<void>;
  /** The stored cart's token, for checkout's `cartToken`; undefined without one. */
  token(): string | undefined;
  /**
   * Forget the stored cart and its lines without telling the server: an
   * order was placed from it (a 409 `CART_ORDERED`).
   */
  discard(): void;
  /** Save now whatever is waiting, and wait for it (before checkout). */
  flush(): Promise<void>;
  /**
   * Hold saves until the returned release is called; checkout holds them
   * while its request is out. A save sent then could reach a cart the
   * checkout has just finished, be refused (409 `CART_ORDERED`) and forget
   * what the shopper added meanwhile. Changes still apply and are stored;
   * they are saved on release. Releasing twice does nothing.
   */
  hold(): () => void;
}

export const cartStorageKey = (storeId: string) =>
  `bookingbutler.cart.${storeId}`;

const defaultStorage = (): CartStorage | null => {
  try {
    return typeof window !== "undefined" && window.localStorage
      ? window.localStorage
      : null;
  } catch {
    // Blocked site data, sandboxed iframes: storage access itself throws.
    return null;
  }
};

const statusOf = (err: unknown) => (isStoreApiError(err) ? err.status : -1);

/**
 * A framework-free, observable cart for one store, kept in localStorage and,
 * given a `client`, on the server as a stored cart.
 *
 * Every change goes through `applyCartAction`, so the cart can never break a
 * rule checkout enforces (one currency, ≤100 lines, 1–999 of each); a refused
 * change returns `{ ok: false, refusal }` and leaves the cart as it was.
 * `getSnapshot`/`subscribe` fit React's `useSyncExternalStore` directly.
 *
 * The stored cart: the first add starts it (`POST /carts`) and its token is
 * kept in storage beside a copy of the lines (for drawing before the
 * network answers). Each change is saved after a pause, every line each
 * time, one request at a time. The cart in memory is the truth while the
 * shopper edits it: a failed or rate-limited save is tried again, never
 * shown as a lost cart. A cart the server no longer has (404) is started
 * again on the next change; one that was ordered is forgotten.
 */
export function createCart(options: CreateCartOptions): CartStore {
  const {
    storeId,
    syncTabs = true,
    client,
    saveDebounceMs = CART_SAVE_DEBOUNCE_MS,
    retryMs = CART_SAVE_RETRY_MS,
  } = options;
  if (!storeId) throw new Error("createCart: storeId is required");
  const storageKey = options.storageKey ?? cartStorageKey(storeId);
  const listeners = new Set<(cart: Cart) => void>();
  let cart: Cart = EMPTY_CART;
  let cartToken: string | undefined;
  let loaded = false;
  let fetchedOnce = false;
  let detachStorage: (() => void) | undefined;
  /** Counts local changes, so a late `GET` never overwrites a newer edit. */
  let revision = 0;
  /** The lines the server last confirmed, as sent; null when unknown. */
  let savedKey: string | null = null;
  /**
   * The lines changed since the server last confirmed them. Kept in storage
   * too, so a change the page didn't get to save before it was left (a
   * reload, a new tab) is still the newest on the next load: sent then,
   * instead of being overwritten by the server's older copy.
   */
  let unsaved = false;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let saving: Promise<void> | null = null;
  let changedWhileSaving = false;
  let loading: Promise<void> | null = null;
  /** After a 429, no save goes before this time (ms since epoch). */
  let holdUntil = 0;
  /** Open `hold()`s; while any is, saves wait (`heldSave`). */
  let holds = 0;
  let heldSave = false;

  const storage = (): CartStorage | null =>
    options.storage === undefined ? defaultStorage() : options.storage;

  /** The server keeps the cart only where the browser can keep its token. */
  const synced = () => client != null && storage() != null;

  const read = (): { cart: Cart; token?: string; unsaved: boolean } => {
    try {
      const raw = storage()?.getItem(storageKey);
      if (!raw) return { cart: EMPTY_CART, unsaved: false };
      const parsed: unknown = JSON.parse(raw);
      const record =
        parsed && typeof parsed === "object"
          ? (parsed as { token?: unknown; unsaved?: unknown })
          : {};
      const token = typeof record.token === "string" ? record.token : undefined;
      return {
        cart: sanitizeCart(parsed),
        ...(token ? { token } : {}),
        unsaved: record.unsaved === true,
      };
    } catch {
      return { cart: EMPTY_CART, unsaved: false };
    }
  };

  const write = () => {
    try {
      const s = storage();
      if (!s) return;
      if (cart.lines.length === 0 && !cartToken) s.removeItem(storageKey);
      else
        s.setItem(
          storageKey,
          JSON.stringify({
            ...(cartToken ? { token: cartToken } : {}),
            lines: cart.lines,
            ...(unsaved ? { unsaved: true } : {}),
          })
        );
    } catch {
      // Full or blocked storage: the cart still works for this visit.
    }
  };

  const emit = () => {
    for (const listener of [...listeners]) listener(cart);
  };

  const ensureLoaded = () => {
    if (loaded) return;
    // On a server there is nothing to read yet; try again in the browser.
    if (options.storage === undefined && typeof window === "undefined") return;
    loaded = true;
    const stored = read();
    cart = stored.cart;
    cartToken = stored.token;
    unsaved = stored.unsaved;
  };

  const linesKey = (c: Cart) => JSON.stringify(checkoutLines(c));

  /** The cart is finished (ordered): no token, no lines. */
  const forget = () => {
    if (saveTimer !== undefined) clearTimeout(saveTimer);
    saveTimer = undefined;
    cartToken = undefined;
    savedKey = null;
    unsaved = false;
    revision += 1;
    const changed = cart.lines.length > 0;
    cart = EMPTY_CART;
    write();
    if (changed) emit();
  };

  /** The server no longer has the cart: keep the lines, start anew on the next change. */
  const lost = () => {
    cartToken = undefined;
    savedKey = null;
    unsaved = cart.lines.length > 0;
    write();
  };

  const scheduleSave = (wait = saveDebounceMs) => {
    if (!synced()) return;
    if (holds > 0) {
      heldSave = true;
      return;
    }
    if (saveTimer !== undefined) clearTimeout(saveTimer);
    wait = Math.max(wait, holdUntil - Date.now());
    saveTimer = setTimeout(() => {
      saveTimer = undefined;
      void save();
    }, wait);
  };

  const save = (): Promise<void> => {
    if (holds > 0) {
      heldSave = true;
      return Promise.resolve();
    }
    if (saving) {
      changedWhileSaving = true;
      return saving;
    }
    if (!client || !synced()) return Promise.resolve();
    const key = linesKey(cart);
    if (cartToken ? key === savedKey : cart.lines.length === 0) {
      if (unsaved) {
        unsaved = false;
        write();
      }
      return Promise.resolve();
    }
    const body = { lines: checkoutLines(cart) };
    const token = cartToken;
    changedWhileSaving = false;
    let retry = false;
    saving = (
      token ? client.saveCart(token, body) : client.createCart(body)
    ).then(
      (res) => {
        if (cartToken !== token) return;
        if (!token && res.token) cartToken = res.token;
        savedKey = key;
        // Confirmed, unless the cart changed while the save was out.
        unsaved = linesKey(cart) !== key;
        write();
      },
      (err: unknown) => {
        if (cartToken !== token) return;
        const status = statusOf(err);
        if (status === HTTP.NOT_FOUND) lost();
        else if (
          status === HTTP.CONFLICT &&
          isStoreApiError(err) &&
          err.code === CART_ORDERED
        )
          forget();
        else if (status === HTTP.TOO_MANY_REQUESTS) {
          retry = true;
          holdUntil = Date.now() + retryMs;
        }
        // Anything else (offline, a 5xx): the next change tries again.
      }
    );
    return saving.finally(() => {
      saving = null;
      if (retry) scheduleSave(retryMs);
      else if (changedWhileSaving) scheduleSave(0);
    });
  };

  /** `GET` the stored cart and show it, unless the shopper changed it meanwhile. */
  const fetchStored = (): Promise<void> => {
    if (loading) return loading;
    if (!client || !synced()) return Promise.resolve();
    if (!cartToken) {
      // Lines the server never got (the page was left before the cart was
      // started): start it now.
      if (unsaved && saveTimer === undefined && !saving) scheduleSave(0);
      return Promise.resolve();
    }
    const token = cartToken;
    const rev = revision;
    loading = client
      .getCart(token)
      .then(
        (res) => {
          if (cartToken !== token) return;
          if (res.status === "ordered") {
            forget();
            return;
          }
          // Local edits since are newer, and on their way to the server.
          if (revision !== rev || saving || saveTimer !== undefined) return;
          // A change this browser made but never saved (the page was left
          // first) is newer than the server's copy: send it instead.
          if (unsaved) {
            scheduleSave(0);
            return;
          }
          const next = cartFromStored(cart, res.lines ?? []);
          savedKey = linesKey(next);
          if (JSON.stringify(next) === JSON.stringify(cart)) return;
          cart = next;
          write();
          emit();
          describe();
        },
        (err: unknown) => {
          if (cartToken === token && statusOf(err) === HTTP.NOT_FOUND) lost();
          // Anything else: keep the local copy and ask again next time.
        }
      )
      .finally(() => {
        loading = null;
      });
    return loading;
  };

  /** Listings read for incomplete lines, so one that can't help isn't read again. */
  const described = new Set<string>();

  /** Fill in the lines that came without what their listing says about them. */
  const describe = () => {
    if (!client?.getListing) return;
    const ids = new Set(
      cart.lines.filter((l) => l.incomplete).map((l) => l.listingId)
    );
    for (const id of ids) {
      if (described.has(id)) continue;
      described.add(id);
      client.getListing(id).then(
        (listing) => {
          const lines = cart.lines.map((l) =>
            l.incomplete ? completeLine(l, listing) : l
          );
          if (lines.every((l, i) => l === cart.lines[i])) return;
          cart = sanitizeCart({ lines });
          revision += 1;
          unsaved = true;
          write();
          emit();
          scheduleSave();
        },
        // Not shown any more, or offline: the line stays as it is.
        () => {}
      );
    }
  };

  const attachStorageEvents = () => {
    if (!syncTabs || detachStorage || typeof window === "undefined") return;
    if (options.storage === null) return;
    const onStorage = (e: StorageEvent) => {
      if (e.key !== null && e.key !== storageKey) return;
      const next = read();
      cartToken = next.token;
      if (JSON.stringify(next.cart) === JSON.stringify(cart)) return;
      // Another tab changed it, and saves it itself (or, if it is closed
      // first, the next load does: the change stays marked unsaved).
      cart = next.cart;
      savedKey = linesKey(cart);
      unsaved = false;
      emit();
    };
    window.addEventListener("storage", onStorage);
    detachStorage = () => window.removeEventListener("storage", onStorage);
  };

  const dispatch = (action: CartAction): CartResult => {
    ensureLoaded();
    const result = applyCartAction(cart, action);
    if (result.ok && result.cart !== cart) {
      cart = result.cart;
      revision += 1;
      if (synced()) unsaved = true;
      write();
      emit();
      scheduleSave();
    }
    return result;
  };

  return {
    storeId,
    storageKey,
    getSnapshot() {
      ensureLoaded();
      return cart;
    },
    subscribe(listener) {
      ensureLoaded();
      listeners.add(listener);
      attachStorageEvents();
      if (!fetchedOnce && loaded) {
        fetchedOnce = true;
        void fetchStored();
        describe();
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          detachStorage?.();
          detachStorage = undefined;
        }
      };
    },
    dispatch,
    add: (line) => dispatch({ type: "add", line }),
    addMany: (lines) => dispatch({ type: "addMany", lines }),
    setQuantity: (index, quantity) =>
      dispatch({ type: "setQuantity", index, quantity }),
    setSize: (index, size) => dispatch({ type: "setSize", index, size }),
    setAnswers: (index, answers) =>
      dispatch({ type: "setAnswers", index, answers }),
    setRateChoices: (index, rateChoices) =>
      dispatch({ type: "setRateChoices", index, rateChoices }),
    remove: (index) => dispatch({ type: "remove", index }),
    clear: () => dispatch({ type: "clear" }),
    itemCount: () => {
      ensureLoaded();
      return cartItemCount(cart);
    },
    currency: () => {
      ensureLoaded();
      return cartCurrency(cart);
    },
    reload() {
      // While a change waits to be saved, the cart in memory is newer than
      // storage (which already holds it) and the server (which will).
      // A cart in memory alone has nothing to read back.
      if (saveTimer === undefined && !saving && storage() != null) {
        loaded = false;
        const before = cart;
        ensureLoaded();
        if (JSON.stringify(before) !== JSON.stringify(cart)) {
          revision += 1;
          emit();
        }
      } else ensureLoaded();
      fetchedOnce = true;
      if (loaded) describe();
      return fetchStored();
    },
    token: () => {
      ensureLoaded();
      return cartToken;
    },
    discard: () => {
      ensureLoaded();
      forget();
    },
    async flush() {
      ensureLoaded();
      if (saveTimer !== undefined) {
        clearTimeout(saveTimer);
        saveTimer = undefined;
        await save();
      }
      while (saving) await saving;
      if (saveTimer !== undefined) {
        clearTimeout(saveTimer);
        saveTimer = undefined;
        await save();
      }
    },
    hold() {
      holds += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        holds -= 1;
        if (holds === 0 && heldSave) {
          heldSave = false;
          scheduleSave(0);
        }
      };
    },
  };
}
