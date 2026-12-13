(function () {
  "use strict";

  var C = window.MEMORIAL || {};
  var API = (C.apiUrl || "").trim();
  var $ = function (s) { return document.querySelector(s); };
  var MAX_FILES = 10;

  /* ---------------- storage helpers (never throw) ---------------- */
  function getLS(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function setLS(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } }
  function deviceId() {
    var id = getLS("mem-device");
    if (!id) { id = Math.random().toString(36).slice(2) + Date.now().toString(36); setLS("mem-device", id); }
    return id;
  }

  /* ---------------- backend ---------------- */
  var backend = API ? {
    list: function () {
      return fetch(API + "?action=list&t=" + Date.now()).then(function (r) { return r.json(); });
    },
    post: function (body) {
      // text/plain keeps this a "simple" request (no CORS preflight) for Apps Script
      return fetch(API, { method: "POST", body: JSON.stringify(body) }).then(function (r) { return r.json(); });
    }
  } : demoBackend();

  // Local demo mode: used only until apiUrl is set, so the page can be tried before setup.
  var demoVideos = [];
  function demoBackend() {
    function load() { try { return JSON.parse(getLS("mem-demo") || "{}"); } catch (e) { return {}; } }
    function save(d) { setLS("mem-demo", JSON.stringify(d)); }
    function wait(v) { return new Promise(function (res) { setTimeout(function () { res(v); }, 250); }); }
    return {
      list: function () { var d = load(); return wait({ ok: true, items: demoVideos.concat(d.items || []), candles: d.candles || 0, settings: d.settings || {} }); },
      post: function (b) {
        var d = load(); d.items = d.items || [];
        if (b.action === "candle") { d.candles = (d.candles || 0) + 1; save(d); return wait({ ok: true, candles: d.candles }); }
        if (b.action === "add") {
          var it = { id: String(Date.now()), type: b.type, created: Date.now(), name: b.name, text: b.text };
          if (b.image) { it.url = "data:" + b.image.mime + ";base64," + b.image.data; it.w = b.image.w; it.h = b.image.h; }
          if (b.youtube) it.fileId = b.youtube;
          it.tok = "t" + it.id;
          d.items.unshift(it); save(d); return wait({ ok: true, id: it.id, token: it.tok });
        }
        if (b.action === "videoSession") return wait({ ok: true, demo: true });
        if (b.action === "addVideo") {
          // demo only: the video lives in this tab's memory until reload
          var vid = "v" + Date.now();
          demoVideos.unshift({ id: vid, type: "video", created: Date.now(), name: b.name, text: b.text, url: b.demoUrl });
          return wait({ ok: true, id: vid, token: "t" + vid });
        }
        if (b.action === "checkKey") return wait({ ok: true });
        if (b.action === "saveSettings") { d.settings = Object.assign(d.settings || {}, b.settings); save(d); return wait({ ok: true }); }
        if (b.action === "selfDelete") {
          if (b.token !== "t" + b.id) return wait({ ok: false, error: "auth" });
          demoVideos = demoVideos.filter(function (x) { return x.id !== b.id; });
          d.items = d.items.filter(function (x) { return x.id !== b.id; }); save(d); return wait({ ok: true });
        }
        if (b.action === "hide") { d.items = d.items.filter(function (x) { return x.id !== b.id; }); save(d); return wait({ ok: true }); }
        return wait({ ok: false, error: "bad" });
      }
    };
  }

  /* ---------------- images ---------------- */
  // Uploaded photos live in Google Drive. Try fast public URLs first, then ask the script for the bytes.
  function imgSources(item, size) {
    if (item.url) return [item.url];
    if (!item.fileId) return [];
    var id = encodeURIComponent(item.fileId);
    var list = [
      "https://lh3.googleusercontent.com/d/" + id + "=w" + size,
      "https://drive.google.com/thumbnail?id=" + id + "&sz=w" + size
    ];
    if (API) list.push("api:" + item.fileId);
    return list;
  }
  function setImg(img, sources) {
    var i = 0;
    img.classList.add("loading");
    img.onload = function () { img.classList.remove("loading"); };
    function next() {
      if (i >= sources.length) { img.classList.remove("loading"); img.style.visibility = "hidden"; return; } // e.g. video still processing: dark tile stays
      var s = sources[i++];
      if (s.indexOf("api:") === 0) {
        fetch(API + "?action=img&id=" + encodeURIComponent(s.slice(4)))
          .then(function (r) { return r.json(); })
          .then(function (j) { if (j.ok) img.src = "data:" + j.mime + ";base64," + j.data; })
          .catch(function () {});
      } else {
        img.src = s;
      }
    }
    img.onerror = next;
    next();
  }

  /* ---------------- render: texts ---------------- */
  // Texts start from content.js; the family can override them from admin.html (saved in the Sheet).
  function splitStory(t) { return String(t || "").split(/\n\s*\n/).map(function (x) { return x.trim(); }).filter(Boolean); }
  function parseTimeline(t) {
    return String(t || "").split("\n").map(function (line) {
      var m = line.trim().match(/^(.+?)\s*(?:\||\s[-–]\s)\s*(.+)$/);
      return m ? { year: m[1], text: m[2] } : (line.trim() ? { year: "", text: line.trim() } : null);
    }).filter(Boolean);
  }
  function merged(settings) {
    var c = Object.assign({}, C);
    Object.keys(settings || {}).forEach(function (k) {
      var v = settings[k];
      if (k === "story") c.story = splitStory(v);
      else if (k === "timeline") c.timeline = parseTimeline(v);
      else c[k] = v;
    });
    return c;
  }
  function applyTexts(c) {
    document.title = "לזכרו של " + (c.name || "");
    $("#name").textContent = c.name || "";
    $("#dates").textContent = [c.born, c.died].filter(Boolean).join(" – ");
    // digits-only years read left to right (1960 – 2026); Hebrew dates keep the page direction
    $("#dates").dir = /[א-ת]/.test($("#dates").textContent) ? "rtl" : "ltr";
    $("#hebdates").textContent = c.hebrewDates || "";
    $("#quote").textContent = c.quote || "";
    $("#footer").textContent = c.footer || "";
    applyHero(c);

    var story = $("#storyText"); story.innerHTML = "";
    (c.story || []).forEach(function (para) {
      var p = document.createElement("p"); p.textContent = para; story.appendChild(p);
    });

    var tl = c.timeline || [], list = $("#timelineList"); list.innerHTML = "";
    $("#t-timeline").hidden = !tl.length;
    tl.forEach(function (t) {
      var li = document.createElement("li");
      var y = document.createElement("div"); y.className = "year"; y.textContent = t.year;
      var p = document.createElement("p"); p.className = "ttext"; p.textContent = t.text;
      li.appendChild(y); li.appendChild(p); list.appendChild(li);
    });
  }
  // Cover (top) and portrait (circle): uploaded from admin.html, else content.js, else marble + initial.
  function heroSources(fileId, fallback, size) {
    return fileId ? imgSources({ fileId: fileId }, size) : (fallback ? [encodeURI(fallback)] : []);
  }
  function heroBg(el, sources, pos) {
    el.style.backgroundPosition = "center " + (pos === "" || pos == null ? 50 : Number(pos)) + "%";
    var k = sources.join(" ");
    if (el.dataset.src === k) return;
    el.dataset.src = k;
    if (!sources.length) { el.style.backgroundImage = ""; return; }
    var im = new Image();
    im.addEventListener("load", function () { if (el.dataset.src === k) el.style.backgroundImage = 'url("' + im.src + '")'; });
    setImg(im, sources);
  }
  function applyHero(c) {
    var ps = heroSources(c.profileFileId, C.profileImage, 600);
    heroBg($("#cover"), heroSources(c.coverFileId, C.coverImage, 2000), c.coverPos);
    heroBg($("#portrait"), ps, c.profilePos);
    $("#portrait").textContent = ps.length ? "" : (c.name || "").trim().charAt(0);
  }

  function applySettings(settings) {
    if (!settings) return;
    var key = JSON.stringify(settings);
    if (key === getLS("mem-settings")) return;      // already showing these
    setLS("mem-settings", key);
    applyTexts(merged(settings));
    var sel = document.querySelector('.tab[aria-selected="true"]');
    var want = (location.hash || "").slice(1);
    if (sel && sel.hidden) showTab("story", true);
    else if (want && sel && sel.dataset.tab !== want) showTab(want, false); // e.g. #timeline that only now exists
  }

  var savedSettings = null;
  try { savedSettings = JSON.parse(getLS("mem-settings") || "null"); } catch (e) { /* ignore */ }
  applyTexts(merged(savedSettings));   // last known texts, no flicker on repeat visits

  /* ---------------- tabs ---------------- */
  var tabs = Array.prototype.slice.call(document.querySelectorAll(".tab"));
  function showTab(name, push) {
    var found = tabs.some(function (t) { return t.dataset.tab === name && !t.hidden; });
    if (!found) name = "story";
    tabs.forEach(function (t) {
      var on = t.dataset.tab === name;
      t.setAttribute("aria-selected", on ? "true" : "false");
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.dataset.tab).hidden = !on;
      if (on && t.scrollIntoView) t.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    if (push) history.replaceState(null, "", name === "story" ? location.pathname + location.search : "#" + name);
  }
  tabs.forEach(function (t) {
    t.addEventListener("click", function () {
      showTab(t.dataset.tab, true);
      var nav = $(".tabs");
      if (nav.getBoundingClientRect().top < 0 || window.scrollY > nav.offsetTop) window.scrollTo({ top: nav.offsetTop, behavior: "smooth" });
    });
  });
  showTab((location.hash || "").slice(1), false);

  /* ---------------- toast ---------------- */
  var toastTimer;
  function toast(msg) {
    var t = $("#toast"); t.textContent = msg; t.classList.add("show");
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove("show"); }, 3200);
  }

  /* ---------------- dynamic data ---------------- */
  var gallery = []; // [{kind: image|drive|youtube, thumb:[...], big:[...], id, url, caption}]

  function caption(it) { return [it.text, it.name ? "שותף על ידי " + it.name : ""].filter(Boolean).join(" · "); }
  function ytId(s) {
    var m = String(s || "").match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/))([\w-]{11})/);
    return m ? m[1] : null;
  }

  function fmtDate(ms) {
    try { return new Date(Number(ms)).toLocaleDateString("he-IL", { day: "numeric", month: "long", year: "numeric" }); }
    catch (e) { return ""; }
  }

  function renderItems(items) {
    gallery = [];
    var grid = $("#grid"); grid.innerHTML = "";
    var list = $("#memoryList"); list.innerHTML = "";

    (C.photos || []).forEach(function (p) {
      gallery.push({ kind: "image", thumb: [p.src], big: [p.src], caption: p.caption || "" });
    });
    items.forEach(function (it) {
      if (it.type === "photo") {
        gallery.push({ kind: "image", item: it.id, thumb: imgSources(it, 500), big: imgSources(it, 1600), caption: caption(it) });
      } else if (it.type === "video") {
        var id = encodeURIComponent(it.fileId || "");
        gallery.push({ kind: "drive", item: it.id, id: it.fileId, url: it.url, caption: caption(it),
          thumb: it.fileId ? ["https://drive.google.com/thumbnail?id=" + id + "&sz=w500", "https://lh3.googleusercontent.com/d/" + id + "=w500"] : [] });
      } else if (it.type === "youtube" && /^[\w-]{11}$/.test(it.fileId || "")) {
        gallery.push({ kind: "youtube", item: it.id, id: it.fileId, caption: caption(it),
          thumb: ["https://i.ytimg.com/vi/" + it.fileId + "/hqdefault.jpg"] });
      }
    });
    gallery.forEach(function (g, i) {
      var b = document.createElement("button");
      b.type = "button"; b.setAttribute("aria-label", g.caption || (g.kind === "image" ? "תמונה " : "סרטון ") + (i + 1));
      var img = document.createElement("img"); img.alt = ""; img.loading = "lazy"; img.decoding = "async";
      if (g.thumb.length) setImg(img, g.thumb);
      b.appendChild(img);
      if (g.kind !== "image") {
        b.className = "is-video";
        var play = document.createElement("span"); play.className = "play"; b.appendChild(play);
      }
      b.addEventListener("click", function () { openLightbox(i); });
      grid.appendChild(b);
    });
    $("#gridEmpty").hidden = gallery.length > 0;

    var mems = items.filter(function (it) { return it.type === "memory"; });
    mems.forEach(function (it) {
      var card = document.createElement("article"); card.className = "memory";
      if (it.fileId || it.url) {
        var pb = document.createElement("button"); pb.type = "button"; pb.className = "pic"; pb.setAttribute("aria-label", "הגדלת התמונה");
        var pi = document.createElement("img"); pi.alt = ""; pi.loading = "lazy";
        setImg(pi, imgSources(it, 1000));
        pb.appendChild(pi);
        var big = imgSources(it, 1600);
        pb.addEventListener("click", function () { openSingle({ kind: "image", big: big, caption: it.name ? "שותף על ידי " + it.name : "" }); });
        card.appendChild(pb);
      }
      var p = document.createElement("p"); p.textContent = it.text || ""; card.appendChild(p);
      var who = document.createElement("div"); who.className = "who";
      var n = document.createElement("b"); n.textContent = it.name || "";
      var d = document.createElement("span"); d.textContent = fmtDate(it.created);
      who.appendChild(n); who.appendChild(d); card.appendChild(who);
      if (mine()[it.id]) {
        var del = document.createElement("button"); del.type = "button"; del.className = "self-del";
        del.textContent = "מחיקת הזיכרון ששיתפתי";
        del.addEventListener("click", function () { deleteMine(it.id, "הזיכרון"); });
        card.appendChild(del);
      }
      list.appendChild(card);
    });
    $("#memEmpty").hidden = mems.length > 0;
  }

  function refresh() {
    return backend.list().then(function (res) {
      if (!res || !res.ok) throw new Error("list");
      renderItems(res.items || []);
      setCount(res.candles);
      applySettings(res.settings || {});
    }).catch(function () {
      renderItems([]);
    });
  }

  /* ---------------- candle ---------------- */
  var candleBtn = $("#candleBtn");
  function setCount(n) { $("#candleCount").textContent = n ? Number(n).toLocaleString("he-IL") : ""; }
  function today() { return new Date().toISOString().slice(0, 10); }
  if (getLS("mem-candle") === today()) candleBtn.classList.add("lit");

  candleBtn.addEventListener("click", function () {
    if (getLS("mem-candle") === today()) { toast("הנר שלך דולק"); return; }
    candleBtn.classList.add("lit", "bump");
    setTimeout(function () { candleBtn.classList.remove("bump"); }, 600);
    setLS("mem-candle", today());
    backend.post({ action: "candle", device: deviceId() }).then(function (res) {
      if (res && res.ok) { setCount(res.candles); toast("הנר הודלק. תודה שבאת לזכור"); }
      else toast("הנר הודלק");
    }).catch(function () { toast("הנר הודלק"); });
  });

  /* ---------------- share ---------------- */
  $("#shareBtn").addEventListener("click", function () {
    var url = location.href.split("#")[0];
    var data = { title: document.title, url: url };
    if (navigator.share) { navigator.share(data).catch(function () {}); return; }
    if (navigator.clipboard) {
      navigator.clipboard.writeText(url).then(function () { toast("הקישור הועתק"); }, function () { prompt("העתיקו את הקישור:", url); });
    } else { prompt("העתיקו את הקישור:", url); }
  });

  /* ---------------- lightbox ---------------- */
  var lb = $("#lightbox"), lbMedia = $("#lbMedia"), lbIndex = 0, lbSingle = false;
  function showMedia(g) {
    lbMedia.innerHTML = ""; // also stops any video that was playing
    var el;
    if (g.kind === "image") {
      el = document.createElement("img"); el.alt = ""; setImg(el, g.big);
    } else if (g.kind === "drive" && g.url) {
      el = document.createElement("video"); el.src = g.url; el.controls = true; el.playsInline = true;
    } else {
      el = document.createElement("iframe");
      el.allow = "autoplay; encrypted-media; fullscreen; picture-in-picture";
      el.allowFullscreen = true;
      el.title = "סרטון";
      el.src = g.kind === "youtube"
        ? "https://www.youtube-nocookie.com/embed/" + encodeURIComponent(g.id) + "?rel=0&playsinline=1"
        : "https://drive.google.com/file/d/" + encodeURIComponent(g.id) + "/preview";
    }
    lbMedia.appendChild(el);
    $("#lbCap").textContent = g.caption || "";
    lbCurrent = g.item || null;
    $("#lbDel").hidden = !(g.item && mine()[g.item]);
  }
  function showLb() { if (gallery[lbIndex]) showMedia(gallery[lbIndex]); }
  function openLightbox(i) {
    lbIndex = i; lbSingle = false; $("#lbPrev").hidden = $("#lbNext").hidden = gallery.length < 2;
    showLb(); if (!lb.open) lb.showModal();
  }
  function openSingle(g) {
    lbSingle = true; $("#lbPrev").hidden = $("#lbNext").hidden = true;
    showMedia(g); if (!lb.open) lb.showModal();
  }
  lb.addEventListener("close", function () { lbMedia.innerHTML = ""; });
  var lbCurrent = null;
  $("#lbDel").addEventListener("click", function () { if (lbCurrent) deleteMine(lbCurrent, "הפריט"); });

  /* ---------------- deleting your own uploads ---------------- */
  // Each upload returns a secret token; this phone keeps it, so only the uploader sees a delete button.
  function mine() { try { return JSON.parse(getLS("mem-mine") || "{}"); } catch (e) { return {}; } }
  function remember(res) { if (res && res.id && res.token) { var m = mine(); m[res.id] = res.token; setLS("mem-mine", JSON.stringify(m)); } }
  function forget(id) { var m = mine(); delete m[id]; setLS("mem-mine", JSON.stringify(m)); }
  function deleteMine(id, what) {
    var tok = mine()[id]; if (!tok) return;
    if (!confirm("למחוק את " + what + " מהאתר? אי אפשר לבטל.")) return;
    backend.post({ action: "selfDelete", id: id, token: tok }).then(function (r) {
      if (r && r.ok) { forget(id); if (lb.open) lb.close(); toast("נמחק"); refresh(); }
      else toast("לא הצלחנו למחוק. נסו שוב בעוד רגע.");
    }).catch(function () { toast("לא הצלחנו למחוק. נסו שוב בעוד רגע."); });
  }
  function step(d) {
    if (lbSingle || gallery.length < 2) return;
    lbIndex = (lbIndex + d + gallery.length) % gallery.length; showLb();
  }
  // RTL: "prev" sits on the right, "next" on the left
  $("#lbPrev").addEventListener("click", function () { step(-1); });
  $("#lbNext").addEventListener("click", function () { step(1); });
  lb.addEventListener("keydown", function (e) {
    if (e.key === "ArrowLeft") step(1);
    if (e.key === "ArrowRight") step(-1);
  });
  var tx = null;
  lb.addEventListener("touchstart", function (e) { tx = e.touches[0].clientX; }, { passive: true });
  lb.addEventListener("touchend", function (e) {
    if (tx === null) return;
    var dx = e.changedTouches[0].clientX - tx; tx = null;
    if (Math.abs(dx) > 50) step(dx > 0 ? 1 : -1); // swipe right -> next (RTL reading)
  });
  lb.addEventListener("click", function (e) { if (e.target === lb || e.target.tagName === "FIGURE") lb.close(); });

  document.querySelectorAll("[data-close]").forEach(function (b) {
    b.addEventListener("click", function () { b.closest("dialog").close(); });
  });

  /* ---------------- add form ---------------- */
  var sheet = $("#sheet"), form = $("#addForm"), fileInput = $("#fileInput");
  var mode = "photo", openedAt = 0, busy = false;

  function msg(text, isErr) { var m = $("#formMsg"); m.textContent = text || ""; m.classList.toggle("err", !!isErr); }

  function openSheet(kind) {
    mode = kind; openedAt = Date.now(); form.reset(); $("#previews").innerHTML = ""; msg("");
    var photo = kind === "photo";
    $("#sheetTitle").textContent = photo ? "הוספת תמונות וסרטונים" : "שיתוף זיכרון";
    $("#fileLabel").innerHTML = photo ? "תמונות או סרטונים" : 'תמונה <span class="opt">(לא חובה)</span>';
    $("#fileHint").textContent = photo ? "עד " + MAX_FILES + " קבצים בבת אחת. סרטון: עד דקה וחצי." : "";
    fileInput.multiple = photo;
    fileInput.accept = photo ? "image/*,video/*" : "image/*";
    $("#ytField").hidden = !photo;
    $("#textLabel").innerHTML = photo ? 'כמה מילים <span class="opt">(לא חובה)</span>' : "הזיכרון שלכם";
    $("#textInput").maxLength = photo ? 300 : 3000;
    $("#textInput").rows = photo ? 2 : 6;
    $("#textInput").placeholder = photo ? "איפה, מתי, מי בתמונה…" : "סיפור, רגע, משפט שלו שנשאר איתכם…";
    sheet.showModal();
  }
  document.querySelectorAll("[data-open]").forEach(function (b) {
    b.addEventListener("click", function () { openSheet(b.dataset.open); });
  });
  sheet.addEventListener("click", function (e) { if (e.target === sheet && !busy) sheet.close(); });
  sheet.addEventListener("cancel", function (e) { if (busy) e.preventDefault(); });

  function isVideo(f) { return /^video\//.test(f.type) || /\.(mp4|mov|m4v|webm|3gp)$/i.test(f.name); }

  fileInput.addEventListener("change", function () {
    var box = $("#previews"); box.innerHTML = ""; msg("");
    var files = Array.prototype.slice.call(fileInput.files || []);
    if (files.length > MAX_FILES) msg("נבחרו " + files.length + " קבצים. יעלו רק " + MAX_FILES + " הראשונים.");
    files.slice(0, MAX_FILES).forEach(function (f) {
      if (isVideo(f)) { var v = document.createElement("span"); v.className = "vthumb"; v.textContent = "סרטון"; box.appendChild(v); return; }
      var u = URL.createObjectURL(f); var i = new Image(); i.src = u; i.alt = "";
      i.onload = function () { URL.revokeObjectURL(u); };
      i.onerror = function () { URL.revokeObjectURL(u); i.remove(); };
      box.appendChild(i);
    });
  });

  var MAX_VIDEO = 150 * 1024 * 1024, MAX_SECONDS = 95;
  // Reject long or huge videos on the phone, before anything is uploaded.
  function checkVideo(file) {
    if (file.size > MAX_VIDEO) return Promise.reject(new Error("vbig"));
    return new Promise(function (resolve, reject) {
      var u = URL.createObjectURL(file), v = document.createElement("video"), settled = false;
      function end(err) { if (settled) return; settled = true; URL.revokeObjectURL(u); err ? reject(err) : resolve(); }
      v.preload = "metadata"; v.muted = true;
      v.onloadedmetadata = function () { end(v.duration > MAX_SECONDS && isFinite(v.duration) ? new Error("vlong") : null); };
      v.onerror = function () { end(null); };   // can't read it here (e.g. codec): size limit still applies
      setTimeout(function () { end(null); }, 5000);
      v.src = u;
    });
  }

  // Videos go straight from the phone to Google Drive (see apps-script/Code.gs).
  function uploadVideo(file, base, onProgress) {
    var mime = file.type || "video/mp4";
    return checkVideo(file).then(function () {
      return backend.post(Object.assign({}, base, { action: "videoSession", size: file.size, mime: mime, origin: location.origin }));
    }).then(function (res) {
      if (!res || !res.ok) throw new Error((res && res.error) || "spam");
      if (res.demo) return backend.post(Object.assign({}, base, { action: "addVideo", demoUrl: URL.createObjectURL(file) }));
      return new Promise(function (resolve) {
        var x = new XMLHttpRequest();
        x.open("PUT", res.uploadUrl);
        x.upload.onprogress = function (e) { if (e.lengthComputable) onProgress(e.loaded / e.total); };
        x.onloadend = function () { resolve(); }; // the script checks with Drive whether it really arrived
        x.send(file);
      }).then(function () {
        return backend.post(Object.assign({}, base, { action: "addVideo", token: res.token }));
      });
    });
  }

  // Shrink photos on the phone before upload: max 1600px, JPEG. Keeps Drive tidy and uploads fast.
  function compress(file) {
    return new Promise(function (resolve, reject) {
      if (file.size > 40 * 1024 * 1024) return reject(new Error("big"));
      var u = URL.createObjectURL(file); var img = new Image();
      img.onload = function () {
        var w = img.naturalWidth, h = img.naturalHeight, s = Math.min(1, 1600 / Math.max(w, h));
        w = Math.round(w * s); h = Math.round(h * s);
        var cv = document.createElement("canvas"); cv.width = w; cv.height = h;
        var ctx = cv.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(u);
        var data = cv.toDataURL("image/jpeg", 0.82).split(",")[1];
        if (!data) return reject(new Error("read"));
        resolve({ data: data, mime: "image/jpeg", w: w, h: h });
      };
      img.onerror = function () { URL.revokeObjectURL(u); reject(new Error("read")); };
      img.src = u;
    });
  }

  var ERR = {
    rate: "היו הרבה העלאות בדקות האחרונות. נסו שוב בעוד כמה דקות.",
    big: "התמונה גדולה מדי.",
    read: "לא הצלחנו לקרוא את אחת התמונות. נסו תמונה אחרת.",
    type: "אפשר להעלות רק תמונות וסרטונים.",
    vbig: "הסרטון גדול מדי (עד 150MB). אפשר להעלות אותו ליוטיוב ולהדביק כאן קישור.",
    vlong: "הסרטון ארוך מדקה וחצי. אפשר לקצר אותו בטלפון, או להעלות ליוטיוב ולהדביק כאן קישור.",
    vfull: "אין כרגע מקום לסרטונים נוספים באתר. אפשר להעלות את הסרטון ליוטיוב ולהדביק כאן קישור.",
    full: "אין כרגע מקום לתמונות נוספות באתר.",
    vfail:"העלאת הסרטון לא הושלמה. נסו שוב, רצוי בוויי־פיי.",
    yt: "הקישור מיוטיוב לא נראה תקין.",
    text: "נא לכתוב כמה מילים.",
    nofile: "נא לבחור תמונה או סרטון, או להדביק קישור מיוטיוב.",
    spam: "משהו השתבש. נסו שוב בעוד רגע."
  };

  form.addEventListener("submit", function (e) {
    e.preventDefault(); if (busy) return;
    var name = $("#nameInput").value.trim().slice(0, 60);
    var text = $("#textInput").value.trim();
    var files = Array.prototype.slice.call(fileInput.files || []).slice(0, mode === "photo" ? MAX_FILES : 1);
    var ytRaw = mode === "photo" ? $("#ytInput").value.trim() : "";
    var yt = ytRaw ? ytId(ytRaw) : null;
    if (ytRaw && !yt) return msg(ERR.yt, true);
    if (mode === "photo" && !files.length && !yt) return msg(ERR.nofile, true);
    if (mode === "memory" && text.length < 2) return msg(ERR.text, true);
    if (mode === "memory" && files.some(isVideo)) return msg("לזיכרון אפשר לצרף תמונה. סרטונים מעלים בלשונית התמונות.", true);
    if (files.some(function (f) { return f.type && !/^(image|video)\//.test(f.type); })) return msg(ERR.type, true);

    var base = { action: "add", type: mode, name: name, text: text, hp: $("#hpInput").value, t: Date.now() - openedAt, device: deviceId() };
    busy = true; $("#submitBtn").disabled = true;

    var jobs = mode === "memory" ? [files[0] || null] : files.slice();
    if (yt) jobs.push("yt");
    var done = 0, failed = null;
    var chain = Promise.resolve();
    jobs.forEach(function (f, i) {
      chain = chain.then(function () {
        if (failed) return;
        var label = jobs.length > 1 ? "מעלה " + (i + 1) + " מתוך " + jobs.length : "שולח";
        msg(label + "…");
        var p;
        if (f === "yt") p = backend.post(Object.assign({}, base, { type: "youtube", youtube: yt }));
        else if (f && isVideo(f)) p = uploadVideo(f, base, function (r) { msg(label + " · סרטון " + Math.round(r * 100) + "%"); });
        else p = (f ? compress(f) : Promise.resolve(null)).then(function (image) {
          return backend.post(Object.assign({}, base, { image: image }));
        });
        return p.then(function (res) {
          if (res && res.ok) { done++; remember(res); } else failed = (res && res.error) || "spam";
        }).catch(function (err) { failed = (err && err.message) || "spam"; });
      });
    });
    chain.then(function () {
      busy = false; $("#submitBtn").disabled = false;
      if (done) {
        sheet.close();
        toast(mode === "memory" ? "הזיכרון נוסף. תודה ששיתפת" : (done > 1 ? done + " פריטים נוספו. תודה" : "נוסף לגלריה. תודה"));
        refresh();
      }
      if (failed) {
        var text2 = ERR[failed] || ERR.spam;
        if (done) toast(text2); else msg(text2, true);
      }
    });
  });

  refresh();
})();
