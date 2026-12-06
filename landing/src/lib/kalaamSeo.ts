// Text and links that help a kalaam page match what people search for:
// alternate spellings of the title, a short factual intro, and related
// kalaams for internal links. Pure functions of the kalaam + public index.
import { CATEGORY_INFO, joinNames, type Kalaam, type KalaamIndexItem } from "@/lib/api";

// Roman Urdu words people spell several ways. The first spelling is the one
// most often searched; titles are rewritten with it to make an alternate.
const SPELLING_GROUPS = [
  ["mein", "me", "main", "mai", "men"],
  ["hai", "he", "hay"],
  ["ke", "kay", "ky"],
  ["se", "say"],
  ["ne", "nay"],
  ["hussain", "husain", "hussein", "husayn"],
  ["zehra", "zahra", "zahara"],
  ["sakina", "sakeena", "sakinah"],
  ["maula", "mola", "moula", "mawla"],
  ["abbas", "abas"],
  ["karbala", "karbobala", "karbla"],
  ["matam", "maatam"],
  ["noha", "nauha", "nouha"],
];
const COMMON = new Map<string, string>();
for (const [first, ...rest] of SPELLING_GROUPS) for (const w of rest) COMMON.set(w, first);

const titleCase = (s: string) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9؀-ۿऀ-ॿ ]+/g, " ").replace(/\s+/g, " ").trim();

/**
 * Other ways people type this kalaam's name: the title with the most-searched
 * spellings, and the opening line when it differs from the title (people
 * often search the first line). At most 3, none equal to the title.
 */
export function alternateTitles(k: Kalaam): string[] {
  const seen = new Set([norm(k.title)]);
  const out: string[] = [];
  const add = (s: string) => {
    const n = norm(s);
    if (n.length < 6 || seen.has(n)) return;
    seen.add(n);
    out.push(s);
  };
  add(titleCase(k.title.toLowerCase().replace(/[a-z]+/g, (w) => COMMON.get(w) ?? w)));
  // Opening line, without list numbering ("1) …") or trailing punctuation.
  const first = k.content[0]?.lines[0]
    ?.replace(/^\W*\d+\s*[).:-]\s*/, "")
    .replace(/[,.!?؛،]+$/, "")
    .trim();
  if (first && /[a-z]/i.test(first) && first.length <= 90) {
    add(titleCase(first.toLowerCase()));
    add(titleCase(first.toLowerCase().replace(/[a-z]+/g, (w) => COMMON.get(w) ?? w)));
  }
  return out.slice(0, 3);
}

// Where each kind of kalaam is recited.
const OCCASION: Record<string, string> = {
  nauha: "majlis and matam",
  marsiya: "majlis",
  qasida: "mehfil and jashn",
  qata: "majlis and mehfil",
};

/** One or two factual sentences about the kalaam, from its own data. */
export function introText(k: Kalaam): string {
  const label = (CATEGORY_INFO[k.category]?.label ?? "Kalaam").toLowerCase();
  const reciters = joinNames(k.reciters);
  const shayars = joinNames(k.shayars) || k.poet || "";
  const people = [reciters && `recited by ${reciters}`, shayars && `written by ${shayars}`]
    .filter(Boolean)
    .join(" and ");
  const scripts = [
    "Roman Urdu",
    k.contentUrdu?.length ? "Urdu" : null,
    k.contentHindi?.length ? "Hindi" : null,
  ].filter(Boolean) as string[];
  const scriptText =
    scripts.length > 1 ? `${scripts.slice(0, -1).join(", ")} and ${scripts.at(-1)}` : scripts[0];
  const stanzas = k.content.length;
  return [
    `“${k.title}” is a ${label}${people ? ` ${people}` : ""}.`,
    `Read the full lyrics below in ${scriptText} — ${stanzas} ${stanzas === 1 ? "stanza" : "stanzas"}, laid out for recitation in ${OCCASION[k.category] ?? "majlis"}${
      k.referenceAudio?.url ? ", with the recitation to listen along" : ""
    }.`,
  ].join(" ");
}

const STOP = new Set([
  "a", "e", "o", "ya", "ka", "ki", "ke", "ko", "se", "hai", "hain", "he", "mein", "me", "main", "par", "pe",
  "ne", "na", "nahi", "ho", "to", "bhi", "aur", "yeh", "ye", "wo", "woh", "jo", "the", "as", "s", "lyrics",
  "noha", "nauha", "manqabat", "qasida", "marsiya", "new", "mera", "meri", "mere", "tera", "teri", "tere",
]);
const words = (s: string) =>
  new Set(norm(s).split(" ").map((w) => COMMON.get(w) ?? w).filter((w) => w.length > 2 && !STOP.has(w)));

const keyOf = (p: { slug: string }) => p.slug;

/**
 * Internal links for the bottom of a kalaam page:
 *  - `byPerson`: more from the first reciter (else shayar), any category;
 *  - `similar`: same category, ranked by shared people and title words.
 */
export function relatedKalaams(k: Kalaam, index: KalaamIndexItem[], limit = 8) {
  const id = k._id;
  const others = index.filter((x) => x.id !== id);
  const person = k.reciters?.[0] ?? k.shayars?.[0] ?? null;
  const has = (x: KalaamIndexItem, slug: string) =>
    [...(x.reciters ?? []), ...(x.shayars ?? [])].some((p) => keyOf(p) === slug);

  const byPerson = person ? others.filter((x) => has(x, person.slug)).slice(0, limit) : [];
  const taken = new Set(byPerson.map((x) => x.id));

  const mine = words(k.title);
  const myPeople = new Set([...(k.reciters ?? []), ...(k.shayars ?? [])].map(keyOf));
  const similar = others
    .filter((x) => x.category === k.category && !taken.has(x.id))
    .map((x) => {
      let score = 0;
      for (const w of words(x.title)) if (mine.has(w)) score += 2;
      for (const p of [...(x.reciters ?? []), ...(x.shayars ?? [])]) if (myPeople.has(keyOf(p))) score += 1;
      return { x, score };
    })
    .sort((a, b) => b.score - a.score || (a.x.updatedAt < b.x.updatedAt ? 1 : -1))
    .slice(0, limit)
    .map((r) => r.x);

  return { person, byPerson, similar };
}
