// На какие языки переводить речь говорящего:
// языки остальных участников комнаты, кроме моего, без повторов, не больше трёх.
const KNOWN = ['ru', 'tr', 'az', 'en'];

export function targetLangs(myLang, others) {
  const out = [];
  for (const o of others) {
    const l = o?.speech_lang;
    if (KNOWN.includes(l) && l !== myLang && !out.includes(l)) out.push(l);
  }
  return out.slice(0, 3);
}
