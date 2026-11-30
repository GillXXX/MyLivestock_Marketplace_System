// Reads the text of a photographed or scanned document with Tesseract, on
// this server: nothing is sent anywhere, and the text isn't stored.

const path = require("path");

const TIMEOUT_MS = 45 * 1000;
const IDLE_MS = 60 * 1000;
const MIN_LETTERS = 25;
const MIN_CONFIDENCE = 35;
// Text read the right way up; a page read upside down gives 30 to 55.
const SURE_CONFIDENCE = 75;

let worker = null;
let idleTimer = null;
let queue = Promise.resolve();

const stopWorker = async () => {
  clearTimeout(idleTimer);
  const stopping = worker;
  worker = null;
  if (stopping) await stopping.then((w) => w.terminate()).catch(() => {});
};

const getWorker = () => {
  if (!worker) {
    const { createWorker, OEM } = require("tesseract.js");
    worker = createWorker("eng", OEM.LSTM_ONLY, {
      // The language data installed with npm, so nothing is downloaded.
      langPath: path.join(path.dirname(require.resolve("@tesseract.js-data/eng/package.json")), "4.0.0_best_int"),
      cacheMethod: "none",
      errorHandler: (error) => console.error("OCR worker error:", error),
    });
  }
  return worker;
};

const recognize = async (file) => {
  const sharp = require("sharp");
  const image = await sharp(file)
    .rotate() // the way the phone was held
    .flatten({ background: "white" })
    .grayscale()
    .resize({ width: 2000, height: 2600, fit: "inside" })
    .normalise()
    .png()
    .toBuffer();

  // A photo taken sideways or upside down doesn't always say so, and read
  // that way it still gives letters, so the clearest reading is the one used.
  let best = null;
  const ocr = await getWorker();
  for (const angle of [0, 90, 270, 180]) {
    const { data } = await ocr.recognize(angle ? await sharp(image).rotate(angle).toBuffer() : image);
    const letters = (data.text.match(/[A-Za-z]/g) || []).length;
    if (letters < MIN_LETTERS || data.confidence < MIN_CONFIDENCE) continue;
    if (!best || data.confidence > best.confidence) best = { text: data.text, confidence: data.confidence };
    if (best.confidence >= SURE_CONFIDENCE) break;
  }
  return best ? { status: "read", text: best.text } : { status: "unreadable" };
};

const withTimeout = (promise) => {
  let timer;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error("Reading the document took too long")), TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

// { status: "read", text }, { status: "unreadable" } for a picture with
// nothing legible in it, or { status: "unavailable" } when it can't be read
// here (a PDF, a file in S3, or an error), which is never the farmer's fault.
// One document at a time, so several uploads can't use up the memory.
const readDocument = (file) => {
  if (!file || !/\.(jpe?g|png|webp)$/i.test(file)) return Promise.resolve({ status: "unavailable" });

  const job = queue.then(async () => {
    clearTimeout(idleTimer);
    try {
      return await withTimeout(recognize(file));
    } catch (error) {
      console.error("Read document error:", error.message || error);
      await stopWorker();
      return { status: "unavailable" };
    } finally {
      idleTimer = setTimeout(stopWorker, IDLE_MS);
      idleTimer.unref();
    }
  });
  queue = job;
  return job;
};

module.exports = { readDocument, stopWorker };
