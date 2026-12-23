import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, setToken } from './lib/api';
import { inTelegram, tg } from './lib/telegram';
import { applyIcon, applyTheme } from './lib/theme';
import { imageUrl } from './lib/format';
import type { Product, StoreData } from './types';

interface Session {
  ready: boolean;
  /** Set inside Telegram once initData is verified. */
  user: { name: string; isAdmin: boolean } | null;
  customer: { phone: string; address: string } | null;
  error: string | null;
}

/** Key: "<productId>" or "<productId>|<size>|<colour>" when the product has choices. Value: quantity. */
type Cart = Record<string, number>;

export interface Choice {
  size?: string;
  color?: string;
}

export const lineKey = (productId: number, choice: Choice = {}) =>
  choice.size || choice.color ? `${productId}|${choice.size ?? ''}|${choice.color ?? ''}` : String(productId);

export interface CartLine {
  key: string;
  product: Product;
  qty: number;
  size: string;
  color: string;
}

interface AppState {
  data: StoreData | null;
  loadError: string | null;
  reload: () => void;
  session: Session;
  cart: Cart;
  /** Sets one cart line (a product id, or a line key from cartLines). */
  setQty: (key: number | string, qty: number) => void;
  /** Adds to the cart and shows the "added" note. */
  addToCart: (productId: number, qty?: number, choice?: Choice) => void;
  /** Units of this product in the cart, all sizes/colours together. */
  qtyOf: (productId: number) => number;
  lastAdded: { productId: number; at: number } | null;
  clearCart: () => void;
  cartLines: CartLine[];
  cartCount: number;
  subtotal: number;
}

const Context = createContext<AppState | null>(null);
const CART_KEY = 'cart:v1';

function readCart(): Cart {
  try {
    const parsed = JSON.parse(localStorage.getItem(CART_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<StoreData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [session, setSession] = useState<Session>({ ready: !inTelegram, user: null, customer: null, error: null });
  const [cart, setCart] = useState<Cart>(readCart);
  const [lastAdded, setLastAdded] = useState<AppState['lastAdded']>(null);

  const reload = useCallback(() => {
    setLoadError(null);
    api<StoreData>('/store')
      .then((next) => {
        setData(next);
        applyTheme(next.store);
        applyIcon(next.store.icon ? imageUrl(next.store.icon) : null);
        document.title = next.store.name;
      })
      .catch((error) => setLoadError(error.message));
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  useEffect(() => {
    if (!inTelegram || !tg) return;
    api<{ token: string; user: Session['user']; customer: Session['customer'] }>('/auth/telegram', {
      json: { initData: tg.initData },
    })
      .then(({ token, user, customer }) => {
        setToken(token);
        setSession({ ready: true, user, customer, error: null });
      })
      .catch((error) => setSession({ ready: true, user: null, customer: null, error: error.message }));
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(CART_KEY, JSON.stringify(cart));
    } catch {
      // Private mode or storage blocked: the cart still works for this visit.
    }
  }, [cart]);

  const setQty = useCallback((key: number | string, qty: number) => {
    setCart((current) => {
      const next = { ...current };
      if (qty <= 0) delete next[String(key)];
      else next[String(key)] = Math.min(qty, 50);
      return next;
    });
  }, []);

  const addToCart = useCallback((productId: number, qty = 1, choice: Choice = {}) => {
    const key = lineKey(productId, choice);
    setCart((current) => ({ ...current, [key]: Math.min((current[key] ?? 0) + qty, 50) }));
    setLastAdded({ productId, at: Date.now() });
  }, []);

  const qtyOf = useCallback(
    (productId: number) =>
      Object.entries(cart).reduce((n, [key, qty]) => (key.split('|')[0] === String(productId) ? n + qty : n), 0),
    [cart],
  );

  const clearCart = useCallback(() => setCart({}), []);

  const derived = useMemo(() => {
    const byId = new Map(data?.products.map((p) => [p.id, p]));
    const cartLines: CartLine[] = Object.entries(cart)
      .map(([key, qty]) => {
        const [id, size = '', color = ''] = key.split('|');
        return { key, product: byId.get(Number(id))!, qty, size, color };
      })
      .filter((line) => line.product);
    return {
      cartLines,
      cartCount: cartLines.reduce((n, line) => n + line.qty, 0),
      subtotal: cartLines.reduce((n, line) => n + line.qty * line.product.price, 0),
    };
  }, [cart, data]);

  const value = { data, loadError, reload, session, cart, setQty, addToCart, qtyOf, lastAdded, clearCart, ...derived };
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useApp() {
  const value = useContext(Context);
  if (!value) throw new Error('useApp outside AppProvider');
  return value;
}
