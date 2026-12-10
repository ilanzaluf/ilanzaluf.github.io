/**
 * צד השרת של אתר הזיכרון. רץ בחינם בחשבון הגוגל של המשפחה.
 * תמונות נשמרות בתיקייה ב-Google Drive, זכרונות ונרות בגיליון הזה.
 *
 * התקנה חד-פעמית: מריצים את הפונקציה setup (בתפריט למעלה) ומאשרים הרשאות.
 * ביומן (Execution log) יופיע קוד הניהול. שומרים אותו.
 */

var SHEET_ITEMS = "items";
var SHEET_STATS = "stats";
var SHEET_SETTINGS = "settings";
// texts the family can edit from admin.html (limits in characters)
var SETTING_LIMITS = { name: 120, born: 40, died: 40, hebrewDates: 200, quote: 500, story: 30000, timeline: 8000, footer: 200,
                       coverFileId: 100, profileFileId: 100, coverPos: 4, profilePos: 4 };
var HEADERS = ["id", "type", "created", "name", "text", "fileId", "w", "h", "hidden", "device", "tokenHash"];
var MAX_IMAGE_B64 = 6 * 1024 * 1024;   // ~4.5MB after decoding; the site sends ~300KB
var MAX_TEXT = 3000;
var MAX_NAME = 60;
var MAX_VIDEO = 150 * 1024 * 1024;     // 150MB, about a minute and a half from a phone
var VIDEO_STOP_AT = 0.85;              // stop accepting videos when the account is 85% full
var PHOTO_STOP_AT = 0.98;              // and photos at 98%

// The Google Sheet that stores everything (works whether this script is inside the sheet or standalone)
var SHEET_ID = "1Z_kXooZxJN58ygtcWVaVOeJxTKHk1-Q4C-bA_PNqX3Y";
function ss_() { return SpreadsheetApp.getActive() || SpreadsheetApp.openById(SHEET_ID); }

function props_() { return PropertiesService.getScriptProperties(); }
function cache_() { return CacheService.getScriptCache(); }

function setup() {
  var ss = ss_();
  var items = ss.getSheetByName(SHEET_ITEMS) || ss.insertSheet(SHEET_ITEMS);
  if (items.getLastRow() === 0) {
    items.appendRow(HEADERS);
    items.setFrozenRows(1);
    items.getRange("C:C").setNumberFormat("0");
  }
  var stats = ss.getSheetByName(SHEET_STATS) || ss.insertSheet(SHEET_STATS);
  if (!stats.getRange("A1").getValue()) stats.getRange("A1:B1").setValues([["candles", 0]]);

  settingsSheet_();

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
      case "videoSession": return json_(videoSession_(b));
      case "addVideo": return json_(addVideo_(b));
      case "candle": return json_(candle_(b));
      case "checkKey": return json_({ ok: isAdmin_(b.key) });
      case "hide": return json_(hide_(b));
      case "selfDelete": return json_(selfDelete_(b));
      case "saveSettings": return json_(saveSettings_(b));
      case "setImage": return json_(setImage_(b));
      case "storage":
        if (!isAdmin_(b.key)) return json_({ ok: false, error: "auth" });
        return json_({ ok: true, used: DriveApp.getStorageUsed(), limit: DriveApp.getStorageLimit() });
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

  var sh = ss_().getSheetByName(SHEET_ITEMS);
  var rows = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, HEADERS.length).getValues() : [];
  var items = [];
  for (var i = rows.length - 1; i >= 0; i--) {   // newest first
    var r = rows[i];
    if (r[8] === true || String(r[8]).toUpperCase() === "TRUE") continue;
    items.push({ id: String(r[0]), type: r[1], created: Number(r[2]), name: String(r[3]), text: String(r[4]),
                 fileId: String(r[5] || ""), w: r[6], h: r[7] });
  }
  var out = { ok: true, items: items, candles: candles_(), settings: settings_() };
  var s = JSON.stringify(out);
  if (s.length < 90000) cache_().put("list", s, 120);
  return out;
}

function settingsSheet_() {
  var ss = ss_();
  var sh = ss.getSheetByName(SHEET_SETTINGS);
  if (!sh) { sh = ss.insertSheet(SHEET_SETTINGS); sh.appendRow(["key", "value"]); sh.setFrozenRows(1); }
  return sh;
}

function settings_() {
  var sh = settingsSheet_(), out = {};
  if (sh.getLastRow() < 2) return out;
  sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().forEach(function (r) {
    if (SETTING_LIMITS[r[0]]) out[r[0]] = String(r[1]);
  });
  return out;
}

function saveSettings_(b) {
  if (!isAdmin_(b.key)) return { ok: false, error: "auth" };
  return putSettings_(b.settings || {});
}

// Cover photo (top) and portrait (circle), uploaded from the admin page.
function setImage_(b) {
  if (!isAdmin_(b.key)) return { ok: false, error: "auth" };
  var slot = b.slot === "cover" ? "cover" : b.slot === "profile" ? "profile" : "";
  if (!slot) return { ok: false, error: "bad" };
  var upd = {};
  if (b.pos != null) upd[slot + "Pos"] = String(Math.max(0, Math.min(100, Math.round(Number(b.pos) || 0))));
  var oldId = settings_()[slot + "FileId"];
  if (b.remove || b.image) {
    var newId = "";
    if (b.image) {
      var img = b.image;
      if (["image/jpeg", "image/png", "image/webp"].indexOf(img.mime) < 0) return { ok: false, error: "type" };
      if (typeof img.data !== "string" || img.data.length > MAX_IMAGE_B64) return { ok: false, error: "big" };
      var bytes = Utilities.base64Decode(img.data);
      if (!looksLikeImage_(bytes)) return { ok: false, error: "type" };
      var file = DriveApp.getFolderById(props_().getProperty("FOLDER_ID"))
        .createFile(Utilities.newBlob(bytes, img.mime, slot + "-" + Date.now() + ".jpg"));
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      newId = file.getId();
    }
    upd[slot + "FileId"] = newId;
    if (oldId) { try { DriveApp.getFileById(oldId).setTrashed(true); } catch (err) {} }
  }
  var r = putSettings_(upd);
  r.fileId = upd[slot + "FileId"];
  return r;
}

function putSettings_(incoming) {
  var current = settings_();
  Object.keys(SETTING_LIMITS).forEach(function (k) {
    if (k in incoming) current[k] = String(incoming[k] == null ? "" : incoming[k]).replace(/\r/g, "").slice(0, SETTING_LIMITS[k]);
  });
  var rows = Object.keys(current).map(function (k) { return [k, safeCell_(current[k])]; });
  var sh = settingsSheet_();
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 2).clearContent();
    if (rows.length) sh.getRange(2, 1, rows.length, 2).setNumberFormat("@").setValues(rows);
  } finally { lock.releaseLock(); }
  cache_().remove("list");
  return { ok: true };
}

function candles_() {
  return Number(ss_().getSheetByName(SHEET_STATS).getRange("B1").getValue()) || 0;
}

function add_(b) {
  if (b.hp) return { ok: false, error: "spam" };              // honeypot field was filled -> bot
  if (Number(b.t) < 1500) return { ok: false, error: "spam" }; // form sent faster than a human can
  var type = ["photo", "memory", "youtube"].indexOf(b.type) >= 0 ? b.type : "";
  if (!type) return { ok: false, error: "bad" };
  if (type === "youtube" && !/^[\w-]{11}$/.test(String(b.youtube || ""))) return { ok: false, error: "yt" };

  var name = clean_(b.name, MAX_NAME);
  var text = clean_(b.text, type === "photo" ? 300 : MAX_TEXT);
  if (type === "memory" && text.length < 2) return { ok: false, error: "text" };
  if (type === "photo" && !b.image) return { ok: false, error: "nofile" };

  // Rate limits: per device and for the whole site
  var device = String(b.device || "").slice(0, 40);
  if (!hit_("d:" + device, 25, 600)) return { ok: false, error: "rate" };
  if (!hit_("all", 80, 600)) return { ok: false, error: "rate" };

  var fileId = type === "youtube" ? String(b.youtube) : "", w = "", h = "";
  if (b.image && type !== "youtube") {
    var img = b.image;
    if (["image/jpeg", "image/png", "image/webp"].indexOf(img.mime) < 0) return { ok: false, error: "type" };
    if (typeof img.data !== "string" || img.data.length > MAX_IMAGE_B64) return { ok: false, error: "big" };
    var bytes = Utilities.base64Decode(img.data);
    if (!looksLikeImage_(bytes)) return { ok: false, error: "type" };
    if (DriveApp.getStorageUsed() + bytes.length > DriveApp.getStorageLimit() * PHOTO_STOP_AT) return { ok: false, error: "full" };
    var folder = DriveApp.getFolderById(props_().getProperty("FOLDER_ID"));
    var file = folder.createFile(Utilities.newBlob(bytes, img.mime, "upload-" + Date.now() + ".jpg"));
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    fileId = file.getId();
    w = Number(img.w) || ""; h = Number(img.h) || "";
  }

  var added = appendItem_(type, name, text, fileId, w, h, device);
  return { ok: true, id: added.id, token: added.token };
}

function appendItem_(type, name, text, fileId, w, h, device) {
  var id = Utilities.getUuid();
  var token = Utilities.getUuid().replace(/-/g, ""); // lets the uploader's own phone delete it later
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    ss_().getSheetByName(SHEET_ITEMS)
      .appendRow([id, type, Date.now(), safeCell_(name), safeCell_(text), fileId, w, h, false, device, sha_(token)]);
  } finally { lock.releaseLock(); }
  cache_().remove("list");
  return { id: id, token: token };
}

/*
 * Videos are too big to pass through this script, so the phone uploads them straight to Drive:
 * 1. videoSession_: we open a Drive "resumable upload" for one file in our folder and hand the phone its address.
 * 2. the phone sends the video to that address.
 * 3. addVideo_: we ask Drive whether the upload finished, check the file, and publish it.
 */
function videoSession_(b) {
  if (b.hp || Number(b.t) < 1500) return { ok: false, error: "spam" };
  var size = Number(b.size), mime = String(b.mime || "");
  if (!(size > 0) || size > MAX_VIDEO) return { ok: false, error: "vbig" };
  if (!/^video\/[\w.+-]+$/.test(mime)) return { ok: false, error: "type" };
  var device = String(b.device || "").slice(0, 40);
  if (!hit_("v:" + device, 6, 600) || !hit_("vall", 25, 600)) return { ok: false, error: "rate" };
  // Keep the last 15% of the account for photos: once it's that full, videos go to YouTube links instead.
  if (DriveApp.getStorageUsed() + size > DriveApp.getStorageLimit() * VIDEO_STOP_AT) return { ok: false, error: "vfull" };

  var headers = {
    Authorization: "Bearer " + ScriptApp.getOAuthToken(),
    "X-Upload-Content-Type": mime,
    "X-Upload-Content-Length": String(size)
  };
  var origin = String(b.origin || "");
  if (/^https?:\/\/[\w.-]+(:\d+)?$/.test(origin)) headers.Origin = origin; // lets the browser upload from the site
  var res = UrlFetchApp.fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable", {
    method: "post",
    contentType: "application/json; charset=UTF-8",
    payload: JSON.stringify({ name: "video-" + Date.now(), mimeType: mime, parents: [props_().getProperty("FOLDER_ID")] }),
    headers: headers,
    muteHttpExceptions: true
  });
  var h = res.getAllHeaders();
  var url = h.Location || h.location;
  if (res.getResponseCode() !== 200 || !url) return { ok: false, error: "server" };
  var token = Utilities.getUuid();
  cache_().put("vs:" + token, JSON.stringify({ url: url, size: size, device: device }), 21600);
  return { ok: true, uploadUrl: url, token: token };
}

function addVideo_(b) {
  var raw = cache_().get("vs:" + String(b.token || ""));
  if (!raw) return { ok: false, error: "spam" };
  var s = JSON.parse(raw);
  // Ask Drive for the upload's status; when complete it answers with the new file.
  var res = UrlFetchApp.fetch(s.url, {
    method: "put", headers: { "Content-Range": "bytes */" + s.size }, muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200 && res.getResponseCode() !== 201) return { ok: false, error: "vfail" };
  var fileId = JSON.parse(res.getContentText()).id;
  var file = DriveApp.getFileById(fileId);
  if (file.getSize() > MAX_VIDEO || file.getMimeType().indexOf("video/") !== 0) {
    file.setTrashed(true);
    return { ok: false, error: "type" };
  }
  cache_().remove("vs:" + b.token);   // a token publishes one video only
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  var added = appendItem_("video", clean_(b.name, MAX_NAME), clean_(b.text, 300), fileId, "", "", s.device);
  return { ok: true, id: added.id, token: added.token };
}

function candle_(b) {
  if (!hit_("c:" + String(b.device || "").slice(0, 40), 5, 3600)) return { ok: true, candles: candles_() };
  if (!hit_("call", 300, 600)) return { ok: true, candles: candles_() };
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var cell = ss_().getSheetByName(SHEET_STATS).getRange("B1");
    var n = (Number(cell.getValue()) || 0) + 1;
    cell.setValue(n);
  } finally { lock.releaseLock(); }
  cache_().remove("list");
  return { ok: true, candles: n };
}

// The person who uploaded something can remove it from the same phone (the phone keeps a secret token).
function selfDelete_(b) {
  if (!b.token || !hit_("self-del", 60, 600)) return { ok: false, error: "auth" };
  return removeItem_(b.id, function (row) { return String(row[10]) === sha_(b.token); });
}

function hide_(b) {
  if (!isAdmin_(b.key)) return { ok: false, error: "auth" };
  return removeItem_(b.id, function () { return true; });
}

function removeItem_(itemId, allowed) {
  var sh = ss_().getSheetByName(SHEET_ITEMS);
  var last = sh.getLastRow();
  if (last < 2) return { ok: false, error: "missing" };
  var ids = sh.getRange(2, 1, last - 1, HEADERS.length).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(itemId)) {
      if (!allowed(ids[i])) return { ok: false, error: "auth" };
      sh.getRange(i + 2, 9).setValue(true);
      var fileId = sh.getRange(i + 2, 6).getValue();
      var type = sh.getRange(i + 2, 2).getValue();
      if (fileId && type !== "youtube") { try { DriveApp.getFileById(fileId).setTrashed(true); } catch (err) {} }
      cache_().remove("list");
      return { ok: true };
    }
  }
  return { ok: false, error: "missing" };
}

// Fallback for viewers whose browser cannot load the Drive image directly.
function img_(id) {
  var sh = ss_().getSheetByName(SHEET_ITEMS);
  if (!id) return { ok: false };
  var st = settings_();
  if (String(id) === st.coverFileId || String(id) === st.profileFileId) {
    var hb = DriveApp.getFileById(id).getBlob();
    return { ok: true, mime: hb.getContentType(), data: Utilities.base64Encode(hb.getBytes()) };
  }
  var found = sh.getRange("F:F").createTextFinder(String(id)).matchEntireCell(true).findNext();
  if (!found) return { ok: false };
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

function sha_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s))
    .map(function (x) { return ((x + 256) % 256).toString(16).padStart(2, "0"); }).join("");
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
