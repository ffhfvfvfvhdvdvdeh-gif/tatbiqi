import { api } from './api';
import { inTelegram, tg } from './telegram';

export type ExportKind = 'orders' | 'customers';
export type ExportFormat = 'csv' | 'xlsx';

/**
 * One-click export: the server gives a one-time link (5 minutes), then the browser downloads it as a normal file.
 * A plain link works in every browser, on phones, and in Telegram (Bot API 8.0 downloadFile), where blob downloads fail.
 */
export async function downloadExport(kind: ExportKind, format: ExportFormat, period: string) {
  const { url, fileName } = await api<{ url: string; fileName: string }>('/admin/analytics/export-link', {
    json: { kind, format, period, tz: new Date().getTimezoneOffset() },
  });
  const absolute = new URL(url, location.origin).toString();
  if (inTelegram && tg?.downloadFile && tg.isVersionAtLeast('8.0')) {
    tg.downloadFile({ url: absolute, file_name: fileName });
    return;
  }
  const link = document.createElement('a');
  link.href = absolute;
  link.download = fileName;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
}
