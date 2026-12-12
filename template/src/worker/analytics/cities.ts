// Pure helpers (no Worker APIs, no runtime imports) so `node --test` can load them.

/** Main Moroccan cities with the spellings people type (Arabic, French, Darija nicknames). First item = label shown. */
export const MOROCCAN_CITIES: [string, ...string[]][] = [
  ['الدار البيضاء', 'الدارالبيضاء', 'البيضاء', 'كازا', 'كازابلانكا', 'casablanca', 'casa', 'dar el beida', 'darbeida'],
  ['الرباط', 'rabat'],
  ['سلا', 'sale', 'salé', 'sla'],
  ['القنيطرة', 'قنيطرة', 'kenitra', 'kénitra', 'knitra'],
  ['تمارة', 'temara', 'témara'],
  ['المحمدية', 'mohammedia', 'mohammadia'],
  ['فاس', 'fes', 'fès', 'fez'],
  ['مكناس', 'meknes', 'meknès'],
  ['طنجة', 'tanger', 'tangier', 'tanja'],
  ['تطوان', 'tetouan', 'tétouan', 'tetuan'],
  ['مراكش', 'marrakech', 'marrakesh', 'mrakech'],
  ['أكادير', 'اكادير', 'agadir'],
  ['وجدة', 'oujda'],
  ['الناظور', 'nador'],
  ['الجديدة', 'el jadida', 'eljadida', 'jadida'],
  ['آسفي', 'اسفي', 'safi'],
  ['بني ملال', 'beni mellal', 'béni mellal'],
  ['خريبكة', 'khouribga'],
  ['سطات', 'settat'],
  ['برشيد', 'berrechid'],
  ['العرائش', 'larache'],
  ['القصر الكبير', 'ksar el kebir', 'ksar kbir'],
  ['تازة', 'taza'],
  ['الحسيمة', 'al hoceima', 'alhoceima', 'hoceima'],
  ['الخميسات', 'khemisset'],
  ['سيدي قاسم', 'sidi kacem'],
  ['سيدي سليمان', 'sidi slimane'],
  ['سيدي يحيى الغرب', 'sidi yahya', 'sidi yahia'],
  ['مشرع بلقصيري', 'mechra bel ksiri', 'mechraa bel ksiri'],
  ['سوق الأربعاء', 'سوق الاربعاء', 'souk larbaa', 'souk el arbaa'],
  ['المهدية', 'mehdia', 'mehdya'],
  ['الصويرة', 'essaouira'],
  ['ورزازات', 'ouarzazate'],
  ['الرشيدية', 'errachidia'],
  ['كلميم', 'guelmim'],
  ['العيون', 'laayoune', 'laâyoune'],
  ['الداخلة', 'dakhla'],
  ['إنزكان', 'انزكان', 'inezgane'],
  ['تيزنيت', 'tiznit'],
  ['بركان', 'berkane'],
  ['تاوريرت', 'taourirt'],
  ['إفران', 'افران', 'ifrane'],
  ['الفنيدق', 'fnideq'],
  ['المضيق', "m'diq", 'mdiq'],
  ['بوزنيقة', 'bouznika'],
];

/** The list offered in the Moroccan checkout (the order shown to customers), «أخرى» is added by the form. */
export const CHECKOUT_CITIES_MA = MOROCCAN_CITIES.map(([label]) => label);

const normalize = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // é -> e
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[\u064B-\u0652\u0640]/g, '') // harakat, tatweel
    .replace(/\s+/g, ' ')
    .trim();

const ALIASES: { label: string; alias: string }[] = MOROCCAN_CITIES.flatMap(([label, ...rest]) =>
  [label, ...rest].map((alias) => ({ label, alias: normalize(alias) })),
).sort((a, b) => b.alias.length - a.alias.length); // longest first: "سيدي يحيى الغرب" before "يحيى"

const isLatin = (s: string) => /^[a-z' .-]+$/.test(s);

/** The canonical label for a city typed any way ("Kénitra", "قنيطرة" -> "القنيطرة"), or the text as typed. */
export function canonicalCity(raw: string) {
  const n = normalize(raw);
  if (!n) return '';
  const hit = ALIASES.find((a) => a.alias === n);
  return hit ? hit.label : raw.trim();
}

/**
 * Best guess of the city for orders placed before the city field existed.
 * 1) a known Moroccan city anywhere in the address; 2) the checkout's own format "City، حي ...، details" -> first part
 * when it is short and has no digits; 3) empty (shown as «غير معروفة»).
 */
export function inferCity(address: string) {
  const text = ` ${normalize(address).replace(/[،,;:/\-()]/g, ' ')} `;
  for (const { label, alias } of ALIASES) {
    const escaped = alias.replace(/[.'*+?^${}()|[\]\\]/g, '\\$&');
    // Latin: whole word. Arabic: whole word, also with a glued preposition (فالقنيطرة، بسلا، والرباط).
    const pattern = isLatin(alias) ? `[^a-z]${escaped}[^a-z]` : `\\s(?:[وبفل]|ال)?${escaped}\\s`;
    if (new RegExp(pattern).test(text)) return label;
  }
  const first = address.split(/[،,\n]/)[0]?.trim() ?? '';
  if (first && first.length <= 30 && !/\d/.test(first) && first.split(/\s+/).length <= 3 && !/^(حي|زنقة|شارع|rue|av|bd)\b/i.test(first)) {
    return first.replace(/^مدينة\s+/, '');
  }
  return '';
}
