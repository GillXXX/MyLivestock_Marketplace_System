// Where uploaded files are kept on disk (when S3 isn't configured).
//
// On Hostinger every zip deploy replaces the whole app folder (it runs from
// .../hbuilds/...), which used to delete every uploaded photo and document.
// So there the files live in ~/volt-storage, outside the app folder, and
// survive redeploys. STORAGE_DIR overrides the location; locally it is the
// backend folder, as before (backend/uploads, backend/uploads-private).

const fs = require("fs");
const os = require("os");
const path = require("path");

const APP_DIR = path.resolve(__dirname, "..");
const isHostingerBuild = APP_DIR.split(path.sep).includes("hbuilds");

const STORAGE_DIR = process.env.STORAGE_DIR
  ? path.resolve(process.env.STORAGE_DIR)
  : isHostingerBuild
  ? path.join(os.homedir(), "volt-storage")
  : APP_DIR;

const PUBLIC_UPLOAD_DIR = path.join(STORAGE_DIR, "uploads");
const PRIVATE_UPLOAD_DIR = path.join(STORAGE_DIR, "uploads-private");

// Files shipped inside the app folder (a deploy zip may carry photos to put
// back) are copied into storage once; a file already there is never
// overwritten. Nothing happens when storage is the app folder itself.
const restoreBundledFiles = () => {
  if (STORAGE_DIR === APP_DIR) return 0;
  let copied = 0;
  for (const [from, to] of [
    [path.join(APP_DIR, "uploads"), PUBLIC_UPLOAD_DIR],
    [path.join(APP_DIR, "uploads-private"), PRIVATE_UPLOAD_DIR],
  ]) {
    if (!fs.existsSync(from)) continue;
    fs.mkdirSync(to, { recursive: true });
    for (const name of fs.readdirSync(from)) {
      const target = path.join(to, name);
      if (fs.existsSync(target) || !fs.statSync(path.join(from, name)).isFile()) continue;
      fs.copyFileSync(path.join(from, name), target);
      copied += 1;
    }
  }
  return copied;
};

const prepareStorage = () => {
  fs.mkdirSync(PUBLIC_UPLOAD_DIR, { recursive: true });
  fs.mkdirSync(PRIVATE_UPLOAD_DIR, { recursive: true });
  const copied = restoreBundledFiles();
  console.log(`Uploads are stored in ${STORAGE_DIR}${copied ? ` (${copied} file(s) restored from the deploy)` : ""}`);
};

module.exports = { STORAGE_DIR, PUBLIC_UPLOAD_DIR, PRIVATE_UPLOAD_DIR, prepareStorage };
