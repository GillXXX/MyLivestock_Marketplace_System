// Looks for the details a farmer gave in the text read from a document.
// Matching is exact on purpose: a letter read wrong sends the document to
// MAO, but a different person's name must never pass.

const plain = (text) =>
  String(text || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase();

const words = (text) => plain(text).split(/[^A-Z0-9]+/).filter(Boolean);

// Every word of the name is there, ignoring titles and middle initials.
const hasName = (text, name) => {
  const wanted = words(name).filter((word) => word.length > 1 && !["DR", "DRA", "DOC", "DVM", "JR", "SR"].includes(word));
  const found = new Set(words(text));
  return wanted.length >= 2 && wanted.every((word) => found.has(word));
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

const hasPhrase = (text, phrase) => {
  const wanted = words(phrase).join(" ");
  return Boolean(wanted) && ` ${words(text).join(" ")} `.includes(` ${wanted} `);
};

const looksLikeId = (text) =>
  /PHILIPPINE|PILIPINAS|PHILSYS|PHILHEALTH|DRIVER|LICENSE|UMID|SOCIAL SECURITY|VOTER|POSTAL|PASSPORT|SENIOR CITIZEN|PROFESSIONAL/.test(
    plain(text)
  );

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
  hasNumber,
  hasDate,
  hasPhrase,
  hasAnimal,
  looksLikeId,
  looksLikeBarangayCertificate,
  looksLikeVhc,
  looksLikeOwnership,
};
