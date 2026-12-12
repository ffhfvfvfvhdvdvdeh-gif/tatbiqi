// Applies the owner's look (settings → «الألوان والخط») to the whole app, live, without a redeploy.
// Colours become CSS variables read by styles.css; text on top of a colour is picked for contrast automatically.

export interface ThemeInput {
  color: string;
  color2?: string;
  bgColor?: string;
  textColor?: string;
  font?: string;
  buttonStyle?: string;
}

/** Bundled Arabic-safe fonts (no external request). Keys are stored in the settings. */
export const FONTS: Record<string, { label: string; family: string }> = {
  plex: { label: 'IBM Plex Sans Arabic', family: "'IBM Plex Sans Arabic'" },
  cairo: { label: 'Cairo', family: "'Cairo'" },
  tajawal: { label: 'Tajawal', family: "'Tajawal'" },
  almarai: { label: 'Almarai', family: "'Almarai'" },
};

export const BUTTON_RADIUS: Record<string, string> = { rounded: '12px', pill: '999px', square: '4px' };

const HEX = /^#[0-9a-f]{6}$/i;
const pick = (value: string | undefined, fallback: string) => (value && HEX.test(value) ? value : fallback);

/** CSS variables for a theme (also used by the live preview in the settings, scoped to one box). */
export function themeVars(t: ThemeInput): Record<string, string> {
  const brand = pick(t.color, '#0f5c4d');
  const secondary = pick(t.color2, '#16181c');
  const paper = pick(t.bgColor, '#f5f5f6');
  const ink = pick(t.textColor, '#1d1f24');
  const dark = luminance(paper) < 0.25;
  return {
    '--brand': brand,
    '--on-brand': onColor(brand),
    '--secondary': secondary,
    '--on-secondary': onColor(secondary),
    '--paper': paper,
    '--ink': ink,
    '--card': dark ? `color-mix(in oklab, ${paper} 88%, white)` : '#ffffff',
    '--muted': `color-mix(in oklab, ${ink} 62%, ${paper})`,
    '--line': `color-mix(in oklab, ${ink} 12%, ${paper})`,
    '--font': `${(FONTS[t.font ?? 'plex'] ?? FONTS.plex).family}, system-ui, sans-serif`,
    '--btn-radius': BUTTON_RADIUS[t.buttonStyle ?? 'rounded'] ?? BUTTON_RADIUS.rounded,
  };
}

export function applyTheme(t: ThemeInput) {
  const root = document.documentElement;
  for (const [key, value] of Object.entries(themeVars(t))) root.style.setProperty(key, value);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', pick(t.bgColor, '#ffffff'));
}

/** Kept for older callers: only the main colour. */
export function applyBrand(hex: string) {
  applyTheme({ color: hex });
}

/** The owner's app icon as the browser tab icon and the iPhone home-screen icon. */
export function applyIcon(src: string | null) {
  if (!src) return;
  for (const rel of ['icon', 'apple-touch-icon']) {
    let link = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
    if (!link) {
      link = document.createElement('link');
      link.rel = rel;
      document.head.appendChild(link);
    }
    link.href = src;
    link.removeAttribute('type');
  }
}

export const onColor = (hex: string) => (luminance(hex) > 0.45 ? '#261c16' : '#ffffff');

export function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
