// Builds the in-app user manuals' screenshots and printable PDFs from
// src/data/userManuals.json (the same file the Help page reads).
//
//   1. Start the app locally (backend on :5000, frontend dev server on :3000)
//      with the sample data loaded (cd backend && npm run seed).
//   2. cd frontend && npm run manual            screenshots + PDFs
//      npm run manual -- --pdf-only             rebuild the PDFs only
//      npm run manual -- --only=buyer           one manual only
//
// For every figure it signs in as the figure's sample account, opens the
// page, performs the listed actions (open a modal, scroll, ...), then draws
// a numbered, labelled highlight box on the element each step points at
// and saves the screenshot to public/user-manual/screens. The PDFs are put
// together from the same text and screenshots, one per manual plus one
// all-users book (VOLT-User-Manual-All-Users.pdf) with every guide, in
// public/user-manual. Sign-in tokens are minted with the backend's
// JWT_SECRET, so this only works against your own local backend.
//
// Opening pages as the sample users marks their chats/notifications as
// read, like any visit would. Reseed for fresh badge counts.

const fs = require("fs");
const path = require("path");
const puppeteer = require("puppeteer-core");

const FRONTEND = path.resolve(__dirname, "..", "..");
const BACKEND = path.resolve(FRONTEND, "..", "backend");
const backendRequire = (name) => require(path.join(BACKEND, "node_modules", name));

backendRequire("dotenv").config({ path: path.join(BACKEND, ".env") });
const jwt = backendRequire("jsonwebtoken");
const mysql = backendRequire("mysql2/promise");

const MANUALS = require(path.join(FRONTEND, "src", "data", "userManuals.json"));
const OUT_DIR = path.join(FRONTEND, "public", "user-manual");
const SCREEN_DIR = path.join(OUT_DIR, "screens");

const APP_URL = process.env.MANUAL_APP_URL || "https://localhost:3000";
const API_URL = process.env.MANUAL_API_URL || "http://localhost:5000";
const VIEWPORT = { width: 1366, height: 800 };

const args = process.argv.slice(2);
const PDF_ONLY = args.includes("--pdf-only");
const ONLY = (args.find((a) => a.startsWith("--only=")) || "").split("=")[1];

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter(Boolean);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------- accounts

async function loadAccounts() {
  const db = await mysql.createConnection({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
  });

  const accounts = {};
  for (const [key, email] of Object.entries(MANUALS.accounts)) {
    const [[user]] = await db.query(
      "SELECT id, full_name, email, role FROM users WHERE email = ?",
      [email]
    );
    if (!user) {
      throw new Error(`Sample account ${email} not found — run "npm run seed" in backend first.`);
    }
    accounts[key] = {
      token: jwt.sign({ id: user.id, email: user.email, role: user.role }, process.env.JWT_SECRET, {
        expiresIn: "2h",
      }),
      user: {
        id: user.id,
        fullName: user.full_name,
        email: user.email,
        role: user.role,
        profileCompleted: true,
      },
    };
  }
  await db.end();
  return accounts;
}

// ---------------------------------------------------------------- in-page helpers

// Runs inside the page: finds a target described as {sel, text, nth}.
const FIND_TARGET = `
  window.__manualFind = function (t) {
    var list = Array.prototype.slice.call(document.querySelectorAll(t.sel));
    list = list.filter(function (el) {
      var r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return false;
      var s = getComputedStyle(el);
      return s.visibility !== "hidden" && s.display !== "none";
    });
    if (t.text) {
      var needle = t.text.toLowerCase();
      list = list.filter(function (el) {
        var label = (el.innerText || el.value || el.getAttribute("placeholder") ||
          el.getAttribute("aria-label") || el.getAttribute("title") || "").toLowerCase();
        return label.indexOf(needle) !== -1;
      });
      // Prefer the innermost match so "text" picks the button, not its card.
      list = list.filter(function (el) {
        return !list.some(function (other) { return other !== el && el.contains(other); });
      });
    }
    // Without an explicit nth, prefer a match that's actually on screen
    // (e.g. a map pin inside the visible map rather than the first in the DOM).
    if (t.nth == null) {
      var onScreen = list.filter(function (el) {
        var r = el.getBoundingClientRect();
        return r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth;
      });
      if (onScreen.length) return onScreen[0];
    }
    return list[t.nth || 0] || null;
  };
`;

async function runAction(page, action) {
  if (action.wait) {
    await sleep(action.wait);
    return;
  }
  if (action.eval) {
    // Run a snippet in the page, e.g. to preload router state.
    await page.evaluate(action.eval);
    return;
  }
  if (action.reload) {
    await page.reload({ waitUntil: "networkidle2", timeout: 60000 });
    await sleep(action.after || 1500);
    await hideNoise(page);
    return;
  }

  const target = action.click || action.scroll || action.type || action.hover || action.select;
  const handle = await page.waitForFunction((t) => window.__manualFind(t), { timeout: 8000 }, target)
    .catch(() => null);
  const el = handle && handle.asElement();
  if (!el) throw new Error(`action target not found: ${JSON.stringify(target)}`);

  if (action.click) {
    await el.evaluate((node) => node.scrollIntoView({ block: "center", behavior: "instant" }));
    await el.click();
    await sleep(action.after || 900);
  } else if (action.scroll) {
    const offset = action.offset ?? 90;
    await el.evaluate((node, off) => {
      // Put the element `off` px below the top of whichever ancestor actually
      // scrolls (else the window) in one move, so a short page that can't
      // scroll that far stops at its bottom instead of bouncing back to 0.
      let parent = node.parentElement;
      while (parent && parent !== document.body) {
        const style = getComputedStyle(parent);
        if (/(auto|scroll)/.test(style.overflowY) && parent.scrollHeight > parent.clientHeight) {
          const delta = node.getBoundingClientRect().top - parent.getBoundingClientRect().top;
          parent.scrollTop += delta - off;
          return;
        }
        parent = parent.parentElement;
      }
      window.scrollBy(0, node.getBoundingClientRect().top - off);
    }, offset);
    await sleep(action.after || 600);
  } else if (action.type) {
    await el.click({ clickCount: 3 });
    await el.type(action.value || "", { delay: 10 });
    await sleep(action.after || 500);
  } else if (action.select) {
    // Choose an option in a <select> (by its value or text), as a user would.
    await el.evaluate((node, value) => {
      const option = [...node.options].find((o) => o.value === value || o.text === value);
      if (!option) throw new Error(`no option "${value}"`);
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
      setter.call(node, option.value);
      node.dispatchEvent(new Event("change", { bubbles: true }));
    }, action.value);
    await sleep(action.after || 700);
  } else if (action.hover) {
    await el.hover();
    await sleep(action.after || 400);
  }
}

// Draws the numbered highlight boxes and labels. Returns the targets that
// couldn't be found or are off screen, so the build can report them.
async function annotate(page, steps) {
  const marks = steps
    .map((step, index) => (step.target ? { ...step.target, n: index + 1 } : null))
    .filter(Boolean);

  return page.evaluate((marks) => {
    const layer = document.createElement("div");
    layer.id = "manual-annotations";
    layer.style.cssText = "position:fixed;inset:0;z-index:2147483647;pointer-events:none;font-family:Inter,'Segoe UI',Arial,sans-serif;";
    document.body.appendChild(layer);

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const missing = [];
    const placed = [];

    const overlaps = (a, b) =>
      a.left < b.left + b.width && a.left + a.width > b.left && a.top < b.top + b.height && a.top + a.height > b.top;

    // Pass 1: find every target and work out its highlight box.
    const found = [];
    marks.forEach((mark) => {
      const el = window.__manualFind(mark);
      if (!el) {
        missing.push(`#${mark.n} ${mark.sel}${mark.text ? ` ("${mark.text}")` : ""} not found`);
        return;
      }
      const r = el.getBoundingClientRect();
      const pad = mark.pad ?? 5;
      const box = {
        left: Math.max(3, r.left - pad),
        top: Math.max(3, r.top - pad),
        right: Math.min(vw - 3, r.right + pad),
        bottom: Math.min(vh - 3, r.bottom + pad),
      };
      if (box.bottom <= box.top + 6 || box.right <= box.left + 6 || r.top > vh || r.bottom < 0) {
        missing.push(`#${mark.n} ${mark.sel} is off screen`);
        return;
      }
      found.push({ mark, box });
    });

    const asRect = (b) => ({ left: b.left, top: b.top, width: b.right - b.left, height: b.bottom - b.top });

    // Pass 2: draw them, keeping each label clear of other labels and boxes.
    found.forEach(({ mark, box }) => {
      const otherBoxes = found.filter((f) => f.mark !== mark).map((f) => asRect(f.box));

      const outline = document.createElement("div");
      outline.style.cssText = `position:absolute;left:${box.left}px;top:${box.top}px;width:${box.right - box.left}px;height:${box.bottom - box.top}px;border:3px solid #f59e0b;border-radius:10px;background:rgba(245,158,11,0.10);box-shadow:0 0 0 4px rgba(245,158,11,0.28),0 0 18px rgba(245,158,11,0.45);box-sizing:border-box;`;
      layer.appendChild(outline);

      // Badge + label pill, kept together, placed around the box.
      const tag = document.createElement("div");
      tag.style.cssText = "position:absolute;display:flex;align-items:center;gap:6px;white-space:nowrap;";
      tag.innerHTML =
        `<span style="width:28px;height:28px;border-radius:50%;background:#dc2626;color:#fff;font-weight:800;font-size:15px;display:flex;align-items:center;justify-content:center;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.35);flex:none;">${mark.n}</span>` +
        (mark.label
          ? `<span style="background:#111827;color:#fff;font-weight:700;font-size:13px;padding:5px 10px;border-radius:999px;border:2px solid #f59e0b;box-shadow:0 2px 8px rgba(0,0,0,.35);">${mark.label}</span>`
          : "");
      layer.appendChild(tag);
      const tw = tag.offsetWidth;
      const th = tag.offsetHeight;

      const clampX = (x) => Math.min(Math.max(4, x), vw - tw - 4);
      const clampY = (y) => Math.min(Math.max(4, y), vh - th - 4);
      // Beside a tall box (a menu, a map), sit near its top, not its middle.
      const midY = box.bottom - box.top > 140 ? box.top + 10 : (box.top + box.bottom) / 2 - th / 2;
      const candidates = {
        above: { left: clampX(box.left - 10), top: box.top - th - 6 },
        below: { left: clampX(box.left - 10), top: box.bottom + 6 },
        right: { left: box.right + 8, top: clampY(midY) },
        left: { left: box.left - tw - 8, top: clampY(midY) },
        inside: { left: clampX(box.left + 6), top: clampY(box.top + 6) },
      };
      const fits = (c) => c.top >= 2 && c.left >= 2 && c.top + th <= vh - 2 && c.left + tw <= vw - 2;
      const order = mark.labelPos
        ? [mark.labelPos, "above", "below", "right", "left", "inside"]
        : ["above", "below", "right", "left", "inside"];

      const free = (c, avoidBoxes) => {
        const rect = { left: c.left, top: c.top, width: tw, height: th };
        return (
          fits(c) &&
          !placed.some((p) => overlaps(p, rect)) &&
          (!avoidBoxes || !otherBoxes.some((b) => overlaps(b, rect)))
        );
      };
      const spot =
        candidates[order.find((name) => free(candidates[name], true))] ||
        candidates[order.find((name) => free(candidates[name], false))] ||
        candidates[order.find((name) => fits(candidates[name])) || "inside"];

      tag.style.left = `${spot.left}px`;
      tag.style.top = `${spot.top}px`;
      placed.push({ left: spot.left, top: spot.top, width: tw, height: th });
    });

    return missing;
  }, marks);
}

// Real (non-sample) farmer and buyer accounts in the local database. The
// manuals are public, so these people must never appear in a screenshot:
// any API row that names one of them is dropped before the page sees it.
let PRIVATE_PEOPLE = [];

async function loadPrivatePeople() {
  const db = await mysql.createConnection({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
  });
  const sampleEmails = Object.values(MANUALS.accounts).map((e) => e.toLowerCase());
  const [rows] = await db.query(
    "SELECT email, full_name, phone FROM users WHERE role IN ('farmer', 'buyer') AND email NOT LIKE ?",
    [`%@${SAMPLE_DOMAIN}`]
  );
  await db.end();
  PRIVATE_PEOPLE = rows
    .filter((r) => !sampleEmails.includes(String(r.email).toLowerCase()))
    .flatMap((r) => [r.email, r.full_name, r.phone])
    .map((v) => String(v || "").trim().toLowerCase())
    .filter((v) => v.length >= 5);
}

const SAMPLE_DOMAIN = "seed.herdmarket.test";

const mentionsPrivate = (row) =>
  Object.values(row).some((v) => {
    if (typeof v !== "string") return false;
    const s = v.toLowerCase();
    return PRIVATE_PEOPLE.some((p) => s.includes(p));
  });

// Drops every object in every array that names a private person.
function scrub(value) {
  if (Array.isArray(value)) {
    return value
      .filter((item) => !(item && typeof item === "object" && !Array.isArray(item) && mentionsPrivate(item)))
      .map(scrub);
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrub(v)]));
  }
  return value;
}

// Answers the app's API calls through here: every response is scrubbed of
// private people, and the listed ones get some fields replaced, so a screen
// can be shown in a state the sample data isn't in (e.g. a farmer who hasn't
// submitted documents yet).
async function applyPatches(page, patches) {
  patches = patches || [];
  await page.setRequestInterception(true);
  page.on("request", async (request) => {
    const url = new URL(request.url());
    if (request.method() !== "GET" || !url.pathname.startsWith("/api/")) {
      request.continue();
      return;
    }
    const patch = patches.find((p) => url.pathname === p.url);
    try {
      const headers = { ...request.headers() };
      delete headers.host;
      const res = await fetch(`${API_URL}${url.pathname}${url.search}`, { headers });
      const type = res.headers.get("content-type") || "";
      if (!type.includes("application/json")) {
        request.respond({ status: res.status, contentType: type, body: Buffer.from(await res.arrayBuffer()) });
        return;
      }
      let data = scrub(await res.json());
      if (patch && !Array.isArray(data)) data = { ...data, ...patch.set };
      request.respond({ status: res.status, contentType: "application/json", body: JSON.stringify(data) });
    } catch (error) {
      request.continue();
    }
  });
}

// ---------------------------------------------------------------- screenshots

async function captureFigure(browser, accounts, figure) {
  const page = await browser.newPage();
  await page.setViewport({ ...VIEWPORT, ...(figure.viewport || {}) });
  await page.evaluateOnNewDocument(FIND_TARGET);

  const account = figure.as ? accounts[figure.as] : null;
  if (figure.as && !account) throw new Error(`unknown account "${figure.as}"`);

  // Seed localStorage on the app's origin before the real page loads.
  await page.goto(`${APP_URL}/privacy`, { waitUntil: "domcontentloaded" });
  await page.evaluate((acc) => {
    localStorage.clear();
    if (acc) {
      localStorage.setItem("token", acc.token);
      localStorage.setItem("user", JSON.stringify(acc.user));
    }
  }, account);

  await applyPatches(page, figure.patch);
  // "{id:farmer}" in a URL becomes that sample account's user id.
  const url = figure.url.replace(/\{id:(\w+)\}/g, (_, key) => accounts[key].user.id);
  await page.goto(`${APP_URL}${url}`, { waitUntil: "networkidle2", timeout: 60000 });
  await sleep(figure.settle || 1500);

  await hideNoise(page);

  for (const action of figure.actions || []) {
    await runAction(page, action);
  }

  const missing = await annotate(page, figure.steps);
  const file = path.join(SCREEN_DIR, `${figure.id}.jpg`);
  await page.screenshot({ path: file, type: "jpeg", quality: 84 });
  await page.close();
  return missing;
}

// Hide things that shouldn't be in a manual screenshot.
async function hideNoise(page) {
  await page.addStyleTag({
    content: `
      html, body { scroll-behavior: auto !important; }
      .connection-status, #webpack-dev-server-client-overlay { display: none !important; }
      *, *::before, *::after { animation-duration: 0s !important; animation-delay: 0s !important; transition: none !important; caret-color: transparent !important; }
    `,
  });
}

// ---------------------------------------------------------------- PDF

const escapeHtml = (text) =>
  String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

// **bold** and *italic* in the manual text, same as the Help page renders it.
const richText = (text) =>
  escapeHtml(text)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>");

const imageData = (file) =>
  fs.existsSync(file) ? `data:image/jpeg;base64,${fs.readFileSync(file).toString("base64")}` : "";

const DOC = MANUALS.document || {};

function manualSections(manualKey, edition) {
  const manual = MANUALS.manuals[manualKey];
  return manual.sections.filter((section) => !(edition.hide || []).includes(section.id));
}

// "Farmer Guide" -> "Farmer"
const roleName = (edition) => edition.title.replace(/\s*Guide$/i, "");

const LEGEND_HTML = `<div class="legend">In every picture, a highlighted box <span class="box"></span> with a numbered badge <span class="badge">1</span> and a short label points to the part you will use. The steps below the picture use the same numbers, in the order you will use them.</div>`;

function blockHtml(block, ctx) {
  const list = (items) => `<ul class="bullets">${items.map((i) => `<li>${richText(i)}</li>`).join("")}</ul>`;
  switch (block.type) {
    case "h":
      return `<h3>${richText(block.text)}</h3>`;
    case "p":
      return `<p class="para">${richText(block.text)}</p>`;
    case "list":
      return list(block.items);
    case "legend":
      return LEGEND_HTML;
    case "table":
      return `<table class="tbl"><thead><tr>${block.head.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr></thead><tbody>${block.rows
        .map((r) => `<tr>${r.map((c) => `<td>${richText(c)}</td>`).join("")}</tr>`)
        .join("")}</tbody></table>`;
    case "flow":
      return `<ol class="flow">${block.steps
        .map(
          (s, i) => `<li><span class="flow-num">${i + 1}</span><div><span class="flow-who">${escapeHtml(s.who)}</span><strong>${escapeHtml(
            s.title
          )}</strong><p>${richText(s.text)}</p></div></li>`
        )
        .join("")}</ol>`;
    case "faq":
      return `<div class="faq">${block.items
        .map((f) => `<div class="faq-item"><p class="q">${richText(f.q)}</p><p>${richText(f.a)}</p></div>`)
        .join("")}</div>`;
    case "account": {
      const a = ctx.account;
      if (!a) return "";
      return `<div class="account"><p class="account-title">Your account: ${escapeHtml(ctx.role)}</p>
        <p class="account-label">Who uses it</p><p>${richText(a.who)}</p>
        <p class="account-label">What this account can do</p>${list(a.can)}
        <p class="account-label">Where to find it in the menu</p>${list(a.where)}</div>`;
    }
    default:
      return "";
  }
}

// One guide's PDF.
function pdfHtml(manualKey, edition) {
  const role = roleName(edition);
  return bookHtml({
    title: edition.title,
    accountCovered: role,
    promise: `A complete step-by-step guide for the ${role} account, with pictures and numbered instructions for every feature.`,
    parts: [{ manualKey, edition }],
  });
}

// Every account in one printable book: Farmer, Buyer, then MAO Staff and
// Administrator together. The MAO Staff guide is the Administrator guide
// minus a few sections, so those sections are labelled instead of printed twice.
const ALL_USERS_PDF = "VOLT-User-Manual-All-Users.pdf";

function allUsersHtml() {
  const admin = MANUALS.manuals.admin;
  const staff = admin.editions.find((e) => e.key === "mao_staff");
  const onlyFor = {};
  ((staff && staff.hide) || []).forEach((id) => (onlyFor[id] = "Administrator only"));
  return bookHtml({
    title: "All Users Guide",
    accountCovered: "Farmer, Buyer, MAO Staff and Administrator",
    promise:
      "The complete step-by-step guide for every VOLT account (farmers, buyers, MAO staff and administrators) in one printable book, with pictures and numbered instructions for every feature.",
    parts: [
      { manualKey: "farmer", edition: MANUALS.manuals.farmer.editions[0], title: "Farmer Guide" },
      { manualKey: "buyer", edition: MANUALS.manuals.buyer.editions[0], title: "Buyer Guide" },
      {
        manualKey: "admin",
        edition: admin.editions.find((e) => e.key === "admin") || admin.editions[0],
        title: "MAO Staff & Administrator Guide",
        onlyFor,
      },
    ],
  });
}

// A book of one or more guides. With more than one, each guide is a "Part"
// with its own title page; sections are numbered within the part and
// figures through the whole book.
function bookHtml({ title, accountCovered, promise, parts: partList }) {
  const multi = partList.length > 1;
  const edition = { title };
  const role = accountCovered;
  const logo = `data:image/png;base64,${fs
    .readFileSync(path.join(FRONTEND, "src", "assets", "logo.png"))
    .toString("base64")}`;
  const version = DOC.version || MANUALS.version;
  const date = DOC.date || new Date().toLocaleDateString("en-PH", { year: "numeric", month: "long", day: "numeric" });

  const parts = partList.map((part, p) => {
    const manual = MANUALS.manuals[part.manualKey];
    return {
      ...part,
      n: p + 1,
      intro: part.edition.intro || manual.intro,
      sections: manualSections(part.manualKey, part.edition),
      ctx: { role: roleName(part.edition), account: part.edition.account || manual.account },
    };
  });

  const tocList = (sections) =>
    `<ol class="toc">${sections
      .map((s, i) => `<li><span class="toc-n">${i + 1}.</span> ${escapeHtml(s.title)}</li>`)
      .join("")}</ol>`;
  const toc = multi
    ? parts
        .map(
          (part, p) =>
            `<p class="toc-part${p === 0 ? " first" : ""}">Part ${part.n}. ${escapeHtml(part.title)}</p>${tocList(part.sections)}`
        )
        .join("")
    : tocList(parts[0].sections);

  let figureNo = 0;
  const partBody = ({ sections, ctx, n, onlyFor = {} }) => sections
    .map((section, i) => {
      const label = onlyFor[section.id];
      const only = label && !section.title.toLowerCase().includes(label.toLowerCase()) ? `<span class="only">${escapeHtml(label)}</span>` : "";
      const blocks = (section.blocks || []).map((b) => blockHtml(b, ctx)).join("");
      const figures = (section.figures || [])
        .map((figure) => {
          figureNo += 1;
          const steps = figure.steps
            .map(
              (step, n) => `
              <li class="${step.target ? "" : "plain"}">
                <span class="step-num">${n + 1}</span>
                <span class="step-text">${richText(step.text)}</span>
              </li>`
            )
            .join("");
          return `
            <div class="figure${figure.phone ? " phone" : ""}">
              <div class="shot"><img src="${imageData(path.join(SCREEN_DIR, `${figure.id}.jpg`))}" />
              <p class="caption"><strong>Figure ${figureNo}.</strong> ${richText(figure.caption || section.title + ".")} The numbers match the steps below.</p></div>
              <p class="steps-title">Steps</p>
              <ol class="steps">${steps}</ol>
            </div>`;
        })
        .join("");
      const tips = (section.tips || []).length
        ? `<div class="tips"><strong>Good to know</strong><ul>${section.tips.map((t) => `<li>${richText(t)}</li>`).join("")}</ul></div>`
        : "";
      return `
        <section class="${i === 0 ? "first" : ""}">
          <p class="kicker">${multi ? `Part ${n} · ` : ""}Section ${i + 1}</p>
          <h2>${i + 1}. ${escapeHtml(section.title)}${only}</h2>
          <p class="summary">${richText(section.summary)}</p>
          ${section.where ? `<p class="where"><strong>Where to find it:</strong> ${richText(section.where)}</p>` : ""}
          ${blocks}
          ${figures}
          ${tips}
        </section>`;
    })
    .join("");

  const body = parts
    .map((part) =>
      multi
        ? `<div class="part"><p class="part-n">PART ${part.n}</p><h1>${escapeHtml(part.title)}</h1><p>${escapeHtml(
            part.intro || ""
          )}</p></div>${partBody(part)}`
        : partBody(part)
    )
    .join("");

  const info = [
    ["Title", `${DOC.system || "VOLT"}: User Manual (${edition.title})`],
    ["Version", version],
    ["Date", date],
    ["Developed by", DOC.developer || ""],
    ["Beneficiary", DOC.beneficiary || ""],
    ["Account covered", role],
    ["Language", DOC.language || "English"],
    ["Format", DOC.format || "A4 portrait"],
  ]
    .map(([k, v]) => `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`)
    .join("");

  return `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: "Segoe UI", Inter, Arial, sans-serif; color: #111827; font-size: 10.5pt; line-height: 1.5; }
    .cover { height: 255mm; display: flex; flex-direction: column; justify-content: space-between; padding: 14mm 4mm 4mm; page-break-after: always; text-align: center; }
    .cover img { width: 96px; height: 96px; margin: 0 auto 10px; display: block; }
    .cover .org { font-size: 10pt; letter-spacing: .14em; text-transform: uppercase; color: #667085; font-weight: 700; }
    .cover .um { font-size: 13pt; letter-spacing: .3em; color: #b7832f; font-weight: 800; margin: 26mm 0 4px; }
    .cover h1 { font-size: 34pt; line-height: 1.1; color: #0f3d2e; margin: 4px 0 6px; }
    .cover .sys { font-size: 14pt; color: #0f3d2e; font-weight: 700; margin: 0 0 4px; }
    .cover .tag { font-size: 11pt; color: #475467; margin: 0 auto; max-width: 150mm; }
    .cover .band { height: 8px; border-radius: 6px; background: linear-gradient(90deg, #0f3d2e, #d7a24d); width: 90mm; margin: 14px auto; }
    .cover .promise { font-size: 11.5pt; color: #344054; font-style: italic; max-width: 150mm; margin: 0 auto; }
    .cover .meta { font-size: 10.5pt; color: #344054; }
    .cover .meta strong { color: #0f3d2e; }
    .front { page-break-after: always; }
    .front h2 { margin-top: 0; }
    .front p { color: #344054; }
    .info { width: 100%; border-collapse: collapse; margin: 6px 0 16px; font-size: 10pt; }
    .info th { text-align: left; width: 42mm; color: #0f3d2e; padding: 6px 8px; background: #f4f1ea; border: 1px solid #e8e2d4; }
    .info td { padding: 6px 8px; border: 1px solid #e8e2d4; }
    .copy { font-size: 9.5pt; color: #475467; border-top: 1px solid #e8e2d4; padding-top: 10px; margin-top: 18px; }
    .toc-card { border: 1px solid #e3e8e5; border-radius: 12px; padding: 14px 18px; }
    .toc-card h2 { font-size: 15pt; margin: 0 0 8px; }
    .toc { list-style: none; padding: 0; margin: 0; columns: 2; column-gap: 16mm; }
    .toc li { padding: 4px 0; font-size: 11pt; color: #0f5132; break-inside: avoid; }
    .toc-n { color: #111827; }
    .legend { margin: 8px 0 10px; padding: 10px 14px; border-radius: 10px; background: #fff7e6; border: 1px solid #f3d9a4; font-size: 10pt; }
    .legend .badge { display: inline-flex; width: 18px; height: 18px; border-radius: 50%; background: #dc2626; color: #fff; align-items: center; justify-content: center; font-weight: 800; font-size: 8.5pt; vertical-align: middle; }
    .legend .box { display: inline-block; width: 24px; height: 13px; border: 2px solid #f59e0b; border-radius: 4px; background: rgba(245,158,11,.12); vertical-align: middle; }
    section { margin-top: 10mm; }
    section.first { margin-top: 0; }
    .kicker { text-transform: uppercase; letter-spacing: .12em; font-size: 8pt; font-weight: 700; color: #b7832f; margin: 0; }
    h2 { font-size: 17pt; color: #0f3d2e; margin: 2px 0 6px; page-break-after: avoid; }
    h3 { font-size: 12pt; color: #0f3d2e; margin: 12px 0 4px; page-break-after: avoid; }
    .summary { color: #344054; margin: 0 0 6px; }
    .para { margin: 0 0 8px; }
    .where { font-size: 10pt; background: #f4f1ea; border-radius: 8px; padding: 6px 10px; margin: 0 0 10px; }
    .bullets { margin: 4px 0 10px; padding-left: 18px; }
    .bullets li { margin: 0 0 3px; }
    .tbl { width: 100%; border-collapse: collapse; font-size: 9.5pt; margin: 6px 0 12px; }
    .tbl th { background: #0f3d2e; color: #fff; text-align: left; padding: 6px 8px; }
    .tbl td { border-bottom: 1px solid #e8e2d4; padding: 6px 8px; vertical-align: top; }
    .tbl td:first-child { font-weight: 700; color: #0f3d2e; white-space: nowrap; }
    .tbl tr { page-break-inside: avoid; }
    .account { border: 2px solid #0f3d2e; border-radius: 12px; padding: 10px 16px; margin: 8px 0; page-break-inside: avoid; }
    .account-title { font-size: 12.5pt; font-weight: 800; color: #0f3d2e; margin: 0 0 4px; }
    .account-label { font-weight: 700; color: #b7832f; margin: 8px 0 2px; font-size: 9.5pt; text-transform: uppercase; letter-spacing: .06em; }
    .account p { margin: 0; }
    .flow { list-style: none; padding: 0; margin: 6px 0 10px; }
    .flow li { display: flex; gap: 12px; padding: 8px 0; border-bottom: 1px dashed #e8e2d4; page-break-inside: avoid; }
    .flow-num { width: 26px; height: 26px; border-radius: 50%; background: #0f3d2e; color: #fff; font-weight: 800; display: inline-flex; align-items: center; justify-content: center; flex: none; }
    .flow-who { display: inline-block; font-size: 8pt; font-weight: 800; color: #b7832f; text-transform: uppercase; letter-spacing: .08em; margin-right: 8px; }
    .flow p { margin: 2px 0 0; color: #344054; }
    .faq-item { padding: 8px 0; border-bottom: 1px dashed #e8e2d4; page-break-inside: avoid; }
    .faq-item p { margin: 0; color: #344054; }
    .faq-item .q { font-weight: 800; color: #0f3d2e; margin-bottom: 2px; }
    .figure { margin: 0 0 12px; }
    .shot { page-break-inside: avoid; }
    .figure img { width: 100%; border: 1px solid #d0d5dd; border-radius: 8px; display: block; }
    .figure.phone img { width: 62mm; margin: 0 auto; }
    .figure.phone .caption { text-align: center; }
    .caption { font-size: 9.5pt; color: #475467; margin: 5px 0 4px; }
    .steps-title { font-weight: 800; color: #0f3d2e; margin: 6px 0 4px; font-size: 10pt; page-break-after: avoid; }
    .steps { list-style: none; padding: 0; margin: 0; }
    .steps li { display: flex; gap: 10px; align-items: flex-start; margin: 0 0 6px; page-break-inside: avoid; }
    .step-num { width: 22px; height: 22px; border-radius: 50%; background: #dc2626; color: #fff; font-weight: 800; font-size: 9.5pt; display: inline-flex; align-items: center; justify-content: center; flex: none; margin-top: 1px; }
    .steps li.plain .step-num { background: #0f3d2e; }
    .tips { background: #eaf5ef; border-left: 4px solid #0f3d2e; border-radius: 6px; padding: 8px 14px; font-size: 10pt; page-break-inside: avoid; margin-top: 4px; }
    .tips ul { margin: 4px 0 0; padding-left: 18px; }
    .part { page-break-before: always; page-break-after: always; height: 240mm; display: flex; flex-direction: column; justify-content: center; text-align: center; }
    .part .part-n { font-size: 12pt; letter-spacing: .3em; color: #b7832f; font-weight: 800; margin: 0; }
    .part h1 { font-size: 30pt; color: #0f3d2e; margin: 6px 0 10px; }
    .part p { font-size: 11.5pt; color: #344054; max-width: 140mm; margin: 0 auto; }
    .toc-part { font-weight: 800; color: #0f3d2e; font-size: 12pt; margin: 12px 0 4px; }
    .toc-part.first { margin-top: 0; }
    .toc-card.compact .toc li { padding: 1px 0; font-size: 10pt; }
    .only { display: inline-block; font-size: 8pt; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: #fff; background: #b7832f; border-radius: 4px; padding: 1px 6px; margin-left: 6px; vertical-align: middle; }
  </style></head><body>
    <div class="cover">
      <div>
        <img src="${logo}" />
        <div class="org">${escapeHtml(DOC.beneficiary || "")}</div>
        <div class="um">USER MANUAL</div>
        <h1>${escapeHtml(edition.title)}</h1>
        <p class="sys">${escapeHtml(DOC.system || "VOLT")}</p>
        <p class="tag">${escapeHtml(DOC.tagline || "")}</p>
        <div class="band"></div>
        <p class="promise">${escapeHtml(promise)}</p>
      </div>
      <div class="meta">Version ${escapeHtml(version)} · ${escapeHtml(date)}<br/>Designed and developed by <strong>${escapeHtml(DOC.developer || "")}</strong></div>
    </div>

    <div class="front">
      <h2>Copyright</h2>
      <p>${escapeHtml(DOC.copyright || "")}</p>
      <p>${escapeHtml(DOC.sampleNote || "")}</p>
      <h2 style="margin-top:14px">Document information</h2>
      <table class="info">${info}</table>
      <p class="copy">Copyright © ${new Date().getFullYear()} ${escapeHtml(DOC.developer || "")}. All rights reserved.</p>
    </div>

    <div class="front">
      <div class="toc-card${multi ? " compact" : ""}">
        <h2>Contents</h2>
        ${toc}
      </div>
      ${LEGEND_HTML}
    </div>
    ${body}
  </body></html>`;
}

async function buildPdfs(browser) {
  const books = [];
  for (const [manualKey, manual] of Object.entries(MANUALS.manuals)) {
    if (ONLY && ONLY !== manualKey) continue;
    for (const edition of manual.editions) books.push({ edition, html: () => pdfHtml(manualKey, edition) });
  }
  // The all-users book is rebuilt with any run, since it holds every guide.
  books.push({ edition: { title: "All Users Guide", pdf: ALL_USERS_PDF }, html: allUsersHtml });

  for (const { edition, html } of books) {
    const page = await browser.newPage();
    await page.setContent(html(), { waitUntil: "load" });
    const file = path.join(OUT_DIR, edition.pdf);
    await page.pdf({
      path: file,
      format: "A4",
      printBackground: true,
      margin: { top: "16mm", bottom: "18mm", left: "16mm", right: "16mm" },
      displayHeaderFooter: true,
      headerTemplate: `<div style="width:100%;font-size:8px;color:#667085;padding:0 16mm;display:flex;justify-content:space-between;font-family:Segoe UI,Arial,sans-serif;"><span>VOLT User Manual · ${escapeHtml(edition.title)}</span><span>Version ${escapeHtml(DOC.version || MANUALS.version)}</span></div>`,
      footerTemplate: `<div style="width:100%;font-size:8px;color:#667085;padding:0 16mm;display:flex;justify-content:space-between;font-family:Segoe UI,Arial,sans-serif;"><span>${escapeHtml(DOC.system || "VOLT")}</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`,
    });
    await page.close();
    console.log(`PDF  ${path.relative(FRONTEND, file)} (${Math.round(fs.statSync(file).size / 1024)} KB)`);
  }
}

// ---------------------------------------------------------------- main

(async () => {
  const executablePath = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
  if (!executablePath) throw new Error("Chrome/Edge not found — set CHROME_PATH.");

  fs.mkdirSync(SCREEN_DIR, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath,
    args: ["--ignore-certificate-errors", "--font-render-hinting=none"],
    defaultViewport: VIEWPORT,
  });

  let problems = 0;
  try {
    if (!PDF_ONLY) {
      const accounts = await loadAccounts();
      await loadPrivatePeople();
      console.log(`hiding ${PRIVATE_PEOPLE.length} private name/email/phone values from screenshots`);
      const seen = new Set();
      for (const [manualKey, manual] of Object.entries(MANUALS.manuals)) {
        if (ONLY && ONLY !== manualKey) continue;
        for (const section of manual.sections) {
          for (const figure of section.figures || []) {
            if (seen.has(figure.id)) continue; // shared figures are captured once
            seen.add(figure.id);
            try {
              const missing = await captureFigure(browser, accounts, figure);
              console.log(`shot ${figure.id}${missing.length ? "  ⚠ " + missing.join("; ") : ""}`);
              problems += missing.length;
            } catch (error) {
              problems += 1;
              console.log(`shot ${figure.id}  ✖ ${error.message}`);
            }
          }
        }
      }
    }
    await buildPdfs(browser);
  } finally {
    await browser.close();
  }

  if (problems) {
    console.log(`\n${problems} callout(s) need attention — see ⚠/✖ above.`);
    process.exitCode = 1;
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
