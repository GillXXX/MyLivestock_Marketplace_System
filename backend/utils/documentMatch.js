// Looks for the details a farmer gave in the text read from a document.
// Matching is exact on purpose: a letter read wrong sends the document to
// MAO, but a different person's name must never pass.

const plain = (text) =>
  String(text || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase();

const words = (text) => plain(text).split(/[^A-Z0-9]+/).filter(Boolean);

const SUFFIXES = ["JR", "SR", "II", "III", "IV"];
const nameWords = (name) => words(name).filter((word) => word.length > 1 && !["DR", "DRA", "DOC", "DVM"].includes(word));

// Every word of the name is there, "Jr." included, ignoring titles and
// middle initials.
const hasName = (text, name) => {
  const wanted = nameWords(name);
  const found = new Set(words(text));
  return wanted.filter((word) => !SUFFIXES.includes(word)).length >= 2 && wanted.every((word) => found.has(word));
};

// The name on a person's own ID: a Jr. or Sr. there that the account
// doesn't have is their father or son.
const hasOwnName = (text, name) => {
  const found = words(text);
  const wanted = nameWords(name);
  return hasName(text, name) && SUFFIXES.every((suffix) => wanted.includes(suffix) === found.includes(suffix));
};

// The words of the name next to each other, for a document that names
// other people too. A suffix beside it has to match as well.
const hasNameTogether = (text, name) => {
  const wanted = nameWords(name);
  if (wanted.filter((word) => !SUFFIXES.includes(word)).length < 2) return false;
  const found = words(text).filter((word) => word.length > 1);
  return found.some((_, i) => {
    const part = found.slice(i, i + wanted.length);
    if (!wanted.every((word) => part.includes(word))) return false;
    const next = found[i + wanted.length];
    return !SUFFIXES.includes(next) || wanted.includes(next);
  });
};

// The number as a whole, however it's spaced or dashed. Too short a number
// would match by accident.
const hasNumber = (text, number, { minLength = 4, leadingZeros = false } = {}) => {
  let chars = plain(number).replace(/[^A-Z0-9]/g, "");
  if (leadingZeros) chars = chars.replace(/^0+/, "");
  if (chars.length < minLength) return false;
  const pattern = [...chars].join("[ .\\-/]*");
  return new RegExp(`(^|[^A-Z0-9])${leadingZeros ? "0*" : ""}${pattern}($|[^A-Z0-9])`).test(plain(text));
};

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const FULL_MONTHS = [
  "JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE",
  "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER",
];

// date is YYYY-MM-DD. Accepts "January 5, 2026", "5 Jan 2026",
// "2026-01-05" and "01/05/2026" (month first, as written here).
const hasDate = (text, date) => {
  const [year, month, day] = String(date || "").split("-").map(Number);
  if (!year || !month || !day) return false;
  const name = `(?:${FULL_MONTHS[month - 1]}|${MONTHS[month - 1]}${month === 9 ? "T?" : ""})\\.?`;
  const d = `0?${day}(?:ST|ND|RD|TH)?`;
  const sep = "[ .,\\-/]*";
  const patterns = [
    `${name}${sep}${d}[ .,\\-/]+${year}`,
    `${d}${sep}(?:DAY OF )?${name}${sep}${year}`,
    `${year}[-/. ]+0?${month}[-/. ]+0?${day}`,
    `0?${month}[-/.]+0?${day}[-/.]+${year}`,
  ];
  return new RegExp(`(^|[^A-Z0-9])(?:${patterns.join("|")})($|[^A-Z0-9])`).test(plain(text));
};

// "Heads: 5", "No. of animals 5", "5 heads".
const hasHeadCount = (text, count) =>
  new RegExp(
    `(?:HEADS?|ANIMALS?|QUANTITY|QTY)[^A-Z0-9]{0,15}0*${Number(count)}(?![0-9])|(?:^|[^0-9.,])0*${Number(count)} *(?:HEADS?|ANIMALS?)`
  ).test(plain(text));

// Every full date in the text, as YYYY-MM-DD.
const findDates = (text) => {
  const t = plain(text);
  const found = [];
  const add = (y, m, d) => {
    const date = new Date(Date.UTC(y, m - 1, d));
    if (date.getUTCMonth() === m - 1 && date.getUTCDate() === Number(d)) found.push(date.toISOString().slice(0, 10));
  };
  const month = (name) => MONTHS.indexOf(name.slice(0, 3)) + 1;
  const names = "(JAN[A-Z]*|FEB[A-Z]*|MAR[A-Z]*|APR[A-Z]*|MAY|JUN[A-Z]*|JUL[A-Z]*|AUG[A-Z]*|SEP[A-Z]*|OCT[A-Z]*|NOV[A-Z]*|DEC[A-Z]*)";
  for (const x of t.matchAll(new RegExp(`${names}[ .]*(\\d{1,2})(?:ST|ND|RD|TH)?[ .,]+(\\d{4})`, "g"))) add(x[3], month(x[1]), x[2]);
  for (const x of t.matchAll(new RegExp(`(\\d{1,2})(?:ST|ND|RD|TH)? *(?:DAY OF )?${names}[ .,]*(\\d{4})`, "g"))) add(x[3], month(x[2]), x[1]);
  for (const x of t.matchAll(/\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/g)) add(x[1], x[2], x[3]);
  for (const x of t.matchAll(/\b(\d{1,2})[-/](\d{1,2})[-/](\d{4})\b/g)) add(x[3], x[1], x[2]);
  return found;
};

// Issued no earlier than `since`, so a date of birth doesn't count.
const isRecent = (text, since, today) => findDates(text).some((date) => date >= since && date <= today);

const hasPhrase = (text, phrase) => {
  const wanted = words(phrase).join(" ");
  return Boolean(wanted) && ` ${words(text).join(" ")} `.includes(` ${wanted} `);
};

// The Philippine government IDs the system can check: what's printed on the
// card, the number only that card has, and whether it always expires. A
// foreign passport or license isn't one, nor is a card showing only another
// card's number. Other valid IDs (postal, PRC, voter's, senior citizen)
// give none and go to MAO.
const PHILIPPINES = /REPUBLIKA NG PILIPINAS|REPUBLIC OF THE PHILIPPINES|P<PHL/;
const PHILIPPINE_IDS = [
  { title: /PHILIPPINE IDENTIFICATION|PAMBANSANG PAGKAKAKILANLAN|PHILSYS/, number: /\b\d{4}[- ]\d{4}[- ]\d{4}[- ]\d{4}\b/g },
  { title: /DRIVER'?S? LICEN[SC]E/, number: /\b[A-Z]\d{2}[- ]\d{2}[- ]\d{6}\b/g, national: true, expires: true },
  { title: /\bUMID\b|UNIFIED MULTI/, number: /\b\d{4}[- ]\d{7}[- ]\d\b/g, national: true },
  { title: /PASSPORT|PASAPORTE/, number: /\b[A-Z]\d{7}[A-Z]\b/g, national: true, expires: true },
  { title: /PHILHEALTH|PHILIPPINE HEALTH INSURANCE/, number: /\b\d{2}[- ]\d{9}[- ]\d\b/g },
  { title: /SOCIAL SECURITY SYSTEM/, number: /\b\d{2}[- ]\d{7}[- ]\d\b/g, national: true },
];

// A school or company card may mention PhilHealth or SSS too.
const isUnacceptedId = (text) =>
  /\bSTUDENT\b|\bSCHOOL I\.?D\b|\bCOMPANY I\.?D\b|\bEMPLOYEE (?:I\.?D|NO|NUMBER)\b/.test(plain(text));

const findPhilippineIds = (text) => {
  const t = plain(text);
  if (looksLikeBarangayCertificate(t) || isUnacceptedId(t)) return [];
  return PHILIPPINE_IDS.filter(
    (id) => id.title.test(t) && (!id.national || PHILIPPINES.test(t)) && t.match(id.number)
  );
};

const isPhilippineId = (text) => findPhilippineIds(text).length > 0;

const findIdNumbers = (text) => [
  ...new Set(
    findPhilippineIds(text).flatMap((id) => plain(text).match(id.number)).map((n) => n.replace(/[^A-Z0-9]/g, ""))
  ),
];

// A license or passport, and any ID that shows an expiry, needs a date that
// hasn't passed.
const isCurrentId = (text, today) =>
  (!findPhilippineIds(text).some((id) => id.expires) && !/EXPIR|VALID UNTIL|VALID THRU/.test(plain(text))) ||
  findDates(text).some((date) => date >= today);

const looksLikeBarangayCertificate = (text) =>
  /BARANGAY|BRGY/.test(plain(text)) && /CERTIF|CLEARANCE|RESIDENCY/.test(plain(text));

const looksLikeVhc = (text) => /VETERINAR/.test(plain(text)) && /HEALTH/.test(plain(text)) && /CERTIFICATE/.test(plain(text));

const looksLikeOwnership = (text) =>
  /OWNERSHIP|TRANSFER/.test(plain(text)) && /CATTLE|CARABAO|HORSE/.test(plain(text)) && /CERTIFICATE/.test(plain(text));

// Other words a certificate may use for the animal on the listing.
const ANIMAL_WORDS = {
  CATTLE: ["CATTLE", "COW", "BULL", "BAKA", "HEIFER", "CALF"],
  CARABAO: ["CARABAO", "BUFFALO", "KALABAW"],
  HORSE: ["HORSE", "KABAYO"],
  PIG: ["PIG", "PIGS", "SWINE", "HOG", "HOGS", "BABOY"],
  SWINE: ["SWINE", "PIG", "PIGS", "HOG", "HOGS", "BABOY", "PIGLET", "PIGLETS"],
  POULTRY: ["POULTRY", "CHICKEN", "CHICKENS", "MANOK", "FOWL"],
  GOAT: ["GOAT", "GOATS", "CAPRINE", "KANDING"],
  SHEEP: ["SHEEP", "OVINE"],
  CHICKEN: ["CHICKEN", "CHICKENS", "POULTRY", "MANOK"],
  DUCK: ["DUCK", "DUCKS", "POULTRY"],
};

const hasAnimal = (text, type) => {
  const key = plain(type).trim();
  const names = ANIMAL_WORDS[key] || ANIMAL_WORDS[key.replace(/S$/, "")] || [key];
  return names.some((name) => hasPhrase(text, name));
};

module.exports = {
  hasName,
  hasOwnName,
  hasNameTogether,
  hasNumber,
  hasDate,
  hasPhrase,
  hasHeadCount,
  isCurrentId,
  isRecent,
  findIdNumbers,
  hasAnimal,
  isPhilippineId,
  isUnacceptedId,
  looksLikeBarangayCertificate,
  looksLikeVhc,
  looksLikeOwnership,
};
