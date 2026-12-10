/**
 * צד השרת של אתר הזיכרון. רץ בחינם בחשבון הגוגל של המשפחה.
 * תמונות נשמרות בתיקייה ב-Google Drive, זכרונות ונרות בגיליון הזה.
 *
 * התקנה חד-פעמית: מריצים את הפונקציה setup (בתפריט למעלה) ומאשרים הרשאות.
 * ביומן (Execution log) יופיע קוד הניהול. שומרים אותו.
 */

var SHEET_ITEMS = "items";
var SHEET_STATS = "stats";
var HEADERS = ["id", "type", "created", "name", "text", "fileId", "w", "h", "hidden", "device"];
var MAX_IMAGE_B64 = 6 * 1024 * 1024;   // ~4.5MB after decoding; the site sends ~300KB
var MAX_TEXT = 3000;
var MAX_NAME = 60;

function props_() { return PropertiesService.getScriptProperties(); }
function cache_() { return CacheService.getScriptCache(); }

function setup() {
  var ss = SpreadsheetApp.getActive();
  var items = ss.getSheetByName(SHEET_ITEMS) || ss.insertSheet(SHEET_ITEMS);
  if (items.getLastRow() === 0) {
    items.appendRow(HEADERS);
    items.setFrozenRows(1);
    items.getRange("C:C").setNumberFormat("0");
  }
  var stats = ss.getSheetByName(SHEET_STATS) || ss.insertSheet(SHEET_STATS);
  if (!stats.getRange("A1").getValue()) stats.getRange("A1:B1").setValues([["candles", 0]]);

  var p = props_();
  if (!p.getProperty("FOLDER_ID")) {
    var folder = DriveApp.createFolder("אתר לזכרו - תמונות שהועלו");
    p.setProperty("FOLDER_ID", folder.getId());
  }
  if (!p.getProperty("ADMIN_KEY")) {
    p.setProperty("ADMIN_KEY", Utilities.getUuid().replace(/-/g, "").slice(0, 12));
  }
  Logger.log("ההתקנה הסתיימה. קוד הניהול: " + p.getProperty("ADMIN_KEY"));
}

/* ------------------------------------------------------------------ */

function doGet(e) {
  var a = (e && e.parameter && e.parameter.action) || "";
  try {
    if (a === "list") return json_(list_());
    if (a === "img") return json_(img_(e.parameter.id));
    return json_({ ok: true });
  } catch (err) {
    return json_({ ok: false, error: "server" });
  }
}

function doPost(e) {
  var b;
  try { b = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: "bad" }); }
  try {
    switch (b.action) {
      case "add": return json_(add_(b));
      case "candle": return json_(candle_(b));
      case "checkKey": return json_({ ok: isAdmin_(b.key) });
      case "hide": return json_(hide_(b));
    }
    return json_({ ok: false, error: "bad" });
  } catch (err) {
    return json_({ ok: false, error: "server" });
  }
}

/* ------------------------------------------------------------------ */

function list_() {
  var cached = cache_().get("list");
  if (cached) return JSON.parse(cached);

  var sh = SpreadsheetApp.getActive().getSheetByName(SHEET_ITEMS);
  var rows = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, HEADERS.length).getValues() : [];
  var items = [];
  for (var i = rows.length - 1; i >= 0; i--) {   // newest first
    var r = rows[i];
    if (r[8] === true || String(r[8]).toUpperCase() === "TRUE") continue;
    items.push({ id: String(r[0]), type: r[1], created: Number(r[2]), name: String(r[3]), text: String(r[4]),
                 fileId: String(r[5] || ""), w: r[6], h: r[7] });
  }
  var out = { ok: true, items: items, candles: candles_() };
  var s = JSON.stringify(out);
  if (s.length < 90000) cache_().put("list", s, 120);
  return out;
}

function candles_() {
  return Number(SpreadsheetApp.getActive().getSheetByName(SHEET_STATS).getRange("B1").getValue()) || 0;
}

function add_(b) {
  if (b.hp) return { ok: false, error: "spam" };              // honeypot field was filled -> bot
  if (Number(b.t) < 1500) return { ok: false, error: "spam" }; // form sent faster than a human can
  var type = b.type === "photo" ? "photo" : b.type === "memory" ? "memory" : "";
  if (!type) return { ok: false, error: "bad" };

  var name = clean_(b.name, MAX_NAME);
  var text = clean_(b.text, type === "photo" ? 300 : MAX_TEXT);
  if (type === "memory" && text.length < 2) return { ok: false, error: "text" };
  if (type === "photo" && !b.image) return { ok: false, error: "nofile" };

  // Rate limits: per device and for the whole site
  var device = String(b.device || "").slice(0, 40);
  if (!hit_("d:" + device, 25, 600)) return { ok: false, error: "rate" };
  if (!hit_("all", 80, 600)) return { ok: false, error: "rate" };

  var fileId = "", w = "", h = "";
  if (b.image) {
    var img = b.image;
    if (["image/jpeg", "image/png", "image/webp"].indexOf(img.mime) < 0) return { ok: false, error: "type" };
    if (typeof img.data !== "string" || img.data.length > MAX_IMAGE_B64) return { ok: false, error: "big" };
    var bytes = Utilities.base64Decode(img.data);
    if (!looksLikeImage_(bytes)) return { ok: false, error: "type" };
    var folder = DriveApp.getFolderById(props_().getProperty("FOLDER_ID"));
    var file = folder.createFile(Utilities.newBlob(bytes, img.mime, "upload-" + Date.now() + ".jpg"));
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    fileId = file.getId();
    w = Number(img.w) || ""; h = Number(img.h) || "";
  }

  var id = Utilities.getUuid();
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    SpreadsheetApp.getActive().getSheetByName(SHEET_ITEMS)
      .appendRow([id, type, Date.now(), safeCell_(name), safeCell_(text), fileId, w, h, false, device]);
  } finally { lock.releaseLock(); }
  cache_().remove("list");
  return { ok: true, id: id };
}

function candle_(b) {
  if (!hit_("c:" + String(b.device || "").slice(0, 40), 5, 3600)) return { ok: true, candles: candles_() };
  if (!hit_("call", 300, 600)) return { ok: true, candles: candles_() };
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var cell = SpreadsheetApp.getActive().getSheetByName(SHEET_STATS).getRange("B1");
    var n = (Number(cell.getValue()) || 0) + 1;
    cell.setValue(n);
  } finally { lock.releaseLock(); }
  cache_().remove("list");
  return { ok: true, candles: n };
}

function hide_(b) {
  if (!isAdmin_(b.key)) return { ok: false, error: "auth" };
  var sh = SpreadsheetApp.getActive().getSheetByName(SHEET_ITEMS);
  var last = sh.getLastRow();
  if (last < 2) return { ok: false, error: "missing" };
  var ids = sh.getRange(2, 1, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(b.id)) {
      sh.getRange(i + 2, 9).setValue(true);
      var fileId = sh.getRange(i + 2, 6).getValue();
      if (fileId) { try { DriveApp.getFileById(fileId).setTrashed(true); } catch (err) {} }
      cache_().remove("list");
      return { ok: true };
    }
  }
  return { ok: false, error: "missing" };
}

// Fallback for viewers whose browser cannot load the Drive image directly.
function img_(id) {
  var sh = SpreadsheetApp.getActive().getSheetByName(SHEET_ITEMS);
  var found = sh.getRange("F:F").createTextFinder(String(id)).matchEntireCell(true).findNext();
  if (!found || !id) return { ok: false };
  if (sh.getRange(found.getRow(), 9).getValue() === true) return { ok: false };
  var blob = DriveApp.getFileById(id).getBlob();
  return { ok: true, mime: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) };
}

/* ------------------------------------------------------------------ */

function isAdmin_(key) {
  var real = props_().getProperty("ADMIN_KEY");
  if (!key || !real) return false;
  if (!hit_("admin-try", 30, 600)) return false;
  return String(key) === real;
}

function hit_(key, limit, seconds) {
  var c = cache_();
  var n = Number(c.get("rl:" + key) || 0) + 1;
  c.put("rl:" + key, String(n), seconds);
  return n <= limit;
}

function clean_(s, max) {
  return String(s == null ? "" : s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, max);
}

// stop text like "=IMPORTXML(...)" from becoming a spreadsheet formula
function safeCell_(s) { return /^[=+\-@]/.test(s) ? "'" + s : s; }

function looksLikeImage_(bytes) {
  if (bytes.length < 12) return false;
  var b0 = bytes[0] & 255, b1 = bytes[1] & 255, b2 = bytes[2] & 255, b3 = bytes[3] & 255;
  if (b0 === 0xFF && b1 === 0xD8) return true;                              // JPEG
  if (b0 === 0x89 && b1 === 0x50 && b2 === 0x4E && b3 === 0x47) return true; // PNG
  if (b0 === 0x52 && b1 === 0x49 && b2 === 0x46 && b3 === 0x46) return true; // RIFF (WebP)
  return false;
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
