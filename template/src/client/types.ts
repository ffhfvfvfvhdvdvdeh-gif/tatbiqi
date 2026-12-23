import type { OrderStatus } from './lib/format';

export interface StoreInfo {
  name: string;
  tagline: string;
  logo: string | null;
  /** App icon / favicon uploaded by the owner. */
  icon: string | null;
  color: string;
  color2: string;
  bgColor: string;
  textColor: string;
  font: string;
  buttonStyle: string;
  currency: string;
  deliveryFee: number;
  freeShippingEnabled: boolean;
  /** With the offer on: 0 = free delivery for every order. */
  freeShippingOver: number;
  cityFees: { city: string; fee: number }[];
  /** Ready-to-show bar text computed by the server from the settings ('' = hidden). */
  announcement: string;
  whatsapp: string;
  socials: Record<string, string>;
  footerText: string;
  transferInfo: string;
  isOpen: boolean;
  botUsername: string | null;
  /** WhatsApp mode: the owner's number (digits) that receives the order after checkout. null = off. */
  orderWhatsapp: string | null;
  /** Referral programme labels when it is on. */
  referral: { friend: string; reward: string } | null;
}

export interface SaleStrip {
  id: number;
  name: string;
  text: string;
  label: string;
  /** unix seconds; null = no countdown */
  endsAt: number | null;
}

export interface Category {
  id: number;
  name: string;
  imageKey: string | null;
  sort: number;
}

export interface Banner {
  id: number;
  imageKey: string;
  title: string;
  subtitle: string;
  buttonText: string;
  link: string;
  sort: number;
}

export interface Product {
  id: number;
  categoryId: number | null;
  name: string;
  description: string;
  price: number;
  oldPrice: number | null;
  images: string[];
  available: boolean;
  createdAt: number;
  /** Running timed sale applied to `price` (oldPrice then holds the normal price). */
  saleId?: number | null;
  /** Optional choices the customer must pick before adding to the cart. */
  sizes?: string[];
  colors?: string[];
}

export interface StoreData {
  store: StoreInfo;
  serverNow: number;
  sales: SaleStrip[];
  categories: Category[];
  banners: Banner[];
  /** Product ids by units sold, most first. */
  bestSellers: number[];
  products: Product[];
}

export interface OrderItem {
  id: number;
  productId: number | null;
  name: string;
  price: number;
  qty: number;
  size?: string;
  color?: string;
}

export interface Order {
  id: number;
  token: string;
  status: OrderStatus;
  source: 'web' | 'telegram';
  name: string;
  phone: string;
  address: string;
  /** '' for orders placed before the city field existed. */
  city?: string;
  notes: string;
  payment: 'cod' | 'transfer';
  receiptKey?: string | null;
  telegramChatId?: string | null;
  subtotal: number;
  deliveryFee: number;
  total: number;
  promoName?: string;
  promoDiscount?: number;
  code?: string;
  codeDiscount?: number;
  createdAt: number;
  updatedAt: number;
}

export interface Quote {
  lines: { productId: number; name: string; basePrice: number; price: number; qty: number; promoId: number | null }[];
  baseSubtotal: number;
  subtotal: number;
  promoDiscount: number;
  promo: { id: number; name: string } | null;
  code: string;
  codeId: number | null;
  codeDiscount: number;
  codeError: string | null;
  deliveryFee: number;
  total: number;
}
