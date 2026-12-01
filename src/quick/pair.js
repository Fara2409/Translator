// Пара языков быстрого перевода: [мой язык, язык собеседника].
// Перевод идёт в обе стороны, поэтому переводчиков два — по одному на каждый язык пары.
const KNOWN = ['ru', 'tr', 'az', 'en'];

export function quickTargets(pair) {
  const out = [];
  for (const l of pair) if (KNOWN.includes(l) && !out.includes(l)) out.push(l);
  return out;
}

export const swapPair = ([a, b]) => [b, a];

// По умолчанию: мой язык → азербайджанский (а для азербайджанского — русский).
export function defaultPair(myLang) {
  const other = { ru: 'az', az: 'ru', tr: 'ru', en: 'az' }[myLang] || 'az';
  return [KNOWN.includes(myLang) ? myLang : 'ru', other];
}
