/**
 * Free path for "orders -> Google Sheet" with no Zapier/Make account: a Google Apps Script web app.
 * 1. Create a Google Sheet. Extensions -> Apps Script. Paste this file. Change KEY below to any long random text.
 * 2. Deploy -> New deployment -> type "Web app" -> Execute as: Me -> Who has access: Anyone -> Deploy -> copy the URL.
 * 3. In the shop: ORDERS_WEBHOOK_URL = <that URL>?key=<the same KEY>   (npx wrangler secret put ORDERS_WEBHOOK_URL)
 * New orders become new rows; with ORDERS_WEBHOOK_STATUS_UPDATES=1 the "status" cell of the same order is updated.
 * (Apps Script cannot read request headers, so the secret travels in the ?key= part of the URL instead of X-Webhook-Secret.)
 */
const KEY = 'change-me-to-a-long-random-text';
const SHEET = 'Orders';
const COLUMNS = ['order_id', 'date', 'status', 'customer', 'phone', 'city', 'address', 'items_text', 'items_count',
  'subtotal', 'delivery_fee', 'total', 'currency', 'payment', 'source', 'notes', 'admin_url'];

function doPost(e) {
  if (!e || !e.parameter || e.parameter.key !== KEY) return reply({ ok: false, error: 'forbidden' });
  const order = JSON.parse(e.postData.contents);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const book = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = book.getSheetByName(SHEET) || book.insertSheet(SHEET);
    if (sheet.getLastRow() === 0) sheet.appendRow(COLUMNS);
    if (order.event === 'order.status_changed') {
      const ids = sheet.getRange(2, 1, Math.max(sheet.getLastRow() - 1, 1), 1).getValues();
      for (let i = 0; i < ids.length; i++) {
        if (String(ids[i][0]) === String(order.order_id)) {
          sheet.getRange(i + 2, COLUMNS.indexOf('status') + 1).setValue(order.status);
          return reply({ ok: true, updated: order.order_id });
        }
      }
    }
    sheet.appendRow(COLUMNS.map((c) => (order[c] === undefined ? '' : order[c])));
    return reply({ ok: true });
  } finally {
    lock.releaseLock();
  }
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
