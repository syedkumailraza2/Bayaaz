// Clean up Roman Urdu lyrics so they read (and get searched) the way people
// actually type them.
//
// Some source sites use a transliteration scheme with capitals for retroflex
// or nasal sounds ("ghuT", "aaKhri", "meiN", "hAi"). Nobody searches like
// that, so Google never matches those lines. We lowercase any word with a
// capital in the middle (keeping a leading capital), and swap a short list of
// unambiguous spellings for the common ones ("kay" → "ke", "say" → "se").
//
// Only Latin-script text is touched; Urdu / Hindi script passes through.

// Unambiguous variant → common spelling. Keep this list conservative: only
// words that never mean anything else in a kalaam.
const SPELLINGS = {
  kay: 'ke',
  kae: 'ke',
  say: 'se',
  sae: 'se',
  nay: 'ne',
  pae: 'pe',
  hein: 'hain',
  maera: 'mera',
  maeri: 'meri',
  maere: 'mere',
  mujhae: 'mujhe',
  apnae: 'apne',
};

const matchCase = (orig, word) =>
  /^[A-Z]/.test(orig) ? word.charAt(0).toUpperCase() + word.slice(1) : word;

function fixWord(w) {
  let out = w;
  // Izafat glued on as a capital E: "MidhatE" → "Midhat e".
  const izafat = out.match(/^([A-Za-z]*[a-z])E$/);
  if (izafat) return `${fixWord(izafat[1])} e`;
  // A capital after the first letter in a word that isn't ALL CAPS →
  // scheme capitals ("ghuT", "POochiye", "meiN"), not a name.
  if (/[a-z]/.test(out) && /[A-Z]/.test(out.slice(1))) out = matchCase(out, out.toLowerCase());
  const swap = SPELLINGS[out.toLowerCase()];
  return swap ? matchCase(out, swap) : out;
}

/** One line of lyrics. */
function normalizeLine(line) {
  return String(line).replace(/[A-Za-z]+/g, fixWord);
}

/** Stanzas `[{ stanzaNumber, lines }]` → cleaned copy (same shape). */
function normalizeContent(content) {
  return (content || []).map((s) => ({ ...s, lines: (s.lines || []).map(normalizeLine) }));
}

module.exports = { normalizeLine, normalizeContent, SPELLINGS };
