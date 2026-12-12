import { useEffect, useState } from 'react';
import { api } from '../../lib/api';

/** Workers AI state, from the server (never a key): see src/worker/combo/ai.ts → aiState(). */
export type AiState = 'on' | 'quota' | 'error' | 'local' | 'mock' | 'off';

/** The built-in add-ons. All ON by default with zero setup; the server only reports states, never a key or URL. */
export interface ComboStatus {
  ai: { state: AiState; textModel: string; visionModel: string; sttModel: string };
  /** Optional advanced overrides set by the seller (never asked of the shop owner). */
  overrides: { caimex: boolean; cohere: boolean; webhook: boolean };
  sheets: { enabled: boolean; statusUpdates: boolean };
  voice: { language: string };
  bot: { enabled: boolean };
  tv: { path: string };
}

/** Can the AI buttons be offered? (They still fall back gracefully when a call fails.) */
export const aiUsable = (s: ComboStatus | null) => !!s && (s.ai.state === 'on' || s.ai.state === 'mock' || s.ai.state === 'error' || s.overrides.caimex);

/** One plain Darija line per state, shown next to each AI feature. */
export function aiLine(state: AiState) {
  switch (state) {
    case 'on':
      return 'خدامة';
    case 'quota':
      return 'سالات الحصة ديال اليوم، غترجع غدا';
    case 'error':
      return 'خدامة، ولكن آخر مرة ما جاوبتش. غنعاودو بوحدنا';
    case 'local':
      return 'فالبيسي ما كتخدمش (خاصها Cloudflare). غتخدم بوحدها ملي يتنشر المتجر';
    case 'mock':
      return 'تجربة محلية (أجوبة وهمية)';
    default:
      return 'متوقفة: زيد "ai" فـ wrangler.jsonc وعاود النشر';
  }
}

let cached: ComboStatus | null = null;

export function useComboStatus() {
  const [status, setStatus] = useState<ComboStatus | null>(cached);
  useEffect(() => {
    api<ComboStatus>('/admin/combo/status').then((s) => {
      cached = s;
      setStatus(s);
    }, () => {});
  }, []);
  return status;
}
