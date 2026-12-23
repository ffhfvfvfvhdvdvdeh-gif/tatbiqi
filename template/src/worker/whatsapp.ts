/**
 * WhatsApp mode: the order is saved in the shop's own dashboard first, then the customer's phone opens
 * WhatsApp (https://wa.me/<owner>?text=…) with the order already written. Nothing is sent by the server:
 * the customer presses «Send» in their own WhatsApp, so no API, no account and no cost.
 * https://faq.whatsapp.com/5913398998672934 (click-to-chat links)
 */
import type { Env } from './env';

export interface WaOrder {
  id: number;
  name: string;
  phone: string;
  city: string;
  address: string;
  notes: string;
  payment: 'cod' | 'transfer';
  subtotal: number;
  deliveryFee: number;
  total: number;
  promoDiscount?: number;
  promoName?: string;
  code?: string;
  codeDiscount?: number;
  status?: string;
}

export interface WaItem {
  name: string;
  price: number;
  qty: number;
  size?: string;
  color?: string;
}

/** Digits only (Arabic-Indic digits converted), without + or a leading 00. Empty when it doesn't look like a number. */
export function waDigits(raw: string | undefined | null): string {
  const latin = String(raw ?? '').replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x660));
  let digits = latin.replace(/\D/g, '').replace(/^00/, '');
  // A Moroccan number typed the local way (06…/07…/05…) becomes 2126…
  if (/^0[5-7]\d{8}$/.test(digits)) digits = `212${digits.slice(1)}`;
  return digits.length >= 8 && digits.length <= 15 ? digits : '';
}

/** The owner's number when WhatsApp mode is on, otherwise ''. */
export const orderNumber = (env: Env) => waDigits(env.WHATSAPP_ORDER_NUMBER);

export const waLink = (digits: string, text: string) => `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;

/** +2126XXXXXXXX → 06XXXXXXXX, the way people in Morocco read and dial it. */
export const localPhone = (phone: string) => (/^\+?212[5-7]\d{8}$/.test(phone) ? `0${phone.replace(/^\+?212/, '')}` : phone);

/** The checkout writes "city، حي …، street": the city already has its own line. */
const addressWithoutCity = (order: WaOrder) =>
  order.city && order.address.startsWith(`${order.city}، `) ? order.address.slice(order.city.length + 2) : order.address;

const options = (item: WaItem) =>
  [item.size && `المقاس: ${item.size}`, item.color && `اللون: ${item.color}`, `الكمية: ${item.qty}`].filter(Boolean).join(' | ');

/** The message the customer sends to the shop owner. Plain lines, one fact per line, easy to read on a phone. */
export function ownerMessage(order: WaOrder, items: WaItem[], opts: { shopName: string; currency: string; origin: string }) {
  const cur = opts.currency;
  const lines = items.flatMap((item, i) => [`${i + 1}. ${item.name}`, `   ${options(item)}`, `   الثمن: ${item.price * item.qty} ${cur}`]);
  return [
    `السلام عليكم، بغيت نأكد هاد الطلب من ${opts.shopName}:`,
    '',
    `*طلب رقم #${order.id}*`,
    '',
    `الاسم: ${order.name}`,
    `الهاتف: ${localPhone(order.phone)}`,
    `المدينة: ${order.city || '-'}`,
    `العنوان: ${addressWithoutCity(order)}`,
    '',
    '*المنتجات:*',
    ...lines,
    '',
    ...(order.promoDiscount ? [`التخفيض (${order.promoName || 'عرض'}): داخل الثمن`] : []),
    ...(order.codeDiscount ? [`الكود ${order.code}: -${order.codeDiscount} ${cur}`] : []),
    `التوصيل: ${order.deliveryFee ? `${order.deliveryFee} ${cur}` : 'مجاني'}`,
    `*المجموع: ${order.total} ${cur}*`,
    `الدفع: ${order.payment === 'cod' ? 'عند الاستلام (COD)' : 'تحويل بنكي'}`,
    ...(order.notes ? ['', `ملاحظة: ${order.notes}`] : []),
    '',
    `رابط الطلب: ${opts.origin}/admin/orders/${order.id}`,
  ].join('\n');
}

/** «راسل الزبون»: a ready Darija message from the owner to the customer, depending on the order's status. */
export function customerMessage(order: WaOrder, items: WaItem[], opts: { shopName: string; currency: string }) {
  const cur = opts.currency;
  const list = items.map((item) => `- ${item.name}${item.size ? ` (${item.size}` : ''}${item.color ? `${item.size ? '، ' : ' ('}${item.color}` : ''}${item.size || item.color ? ')' : ''} × ${item.qty}`);
  const head = `السلام عليكم ${order.name}، معاك ${opts.shopName}.`;
  const summary = [...list, `المجموع: ${order.total} ${cur}${order.payment === 'cod' ? ' (الخلاص عند الاستلام)' : ''}`];
  if (order.status === 'cancelled') {
    return [head, `سمح لينا، الطلب ديالك رقم #${order.id} تلغى.`, 'إلا بغيتي تعاود تطلب ولا عندك شي سؤال، حنا هنا. شكراً على التفهم.'].join('\n');
  }
  if (order.status === 'confirmed' || order.status === 'shipping') {
    return [head, `الطلب ديالك رقم #${order.id} تأكد ✅`, '', ...summary, '', `غادي يوصلك لـ ${order.city || 'العنوان ديالك'} قريب إن شاء الله، والموزع غادي يعيط ليك قبل ما يوصل.`, 'شكراً على الثقة.'].join('\n');
  }
  return [head, `توصلنا بالطلب ديالك رقم #${order.id}:`, '', ...summary, '', `واش نأكدو ليك الطلب ونصيفطوه لـ ${order.city || 'العنوان ديالك'}؟ جاوبنا بـ «نعم» باش نأكدوه.`, 'شكراً على الثقة.'].join('\n');
}
