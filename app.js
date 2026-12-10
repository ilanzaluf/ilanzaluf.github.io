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
  function demoBackend() {
    function load() { try { return JSON.parse(getLS("mem-demo") || "{}"); } catch (e) { return {}; } }
    function save(d) { setLS("mem-demo", JSON.stringify(d)); }
    function wait(v) { return new Promise(function (res) { setTimeout(function () { res(v); }, 250); }); }
    return {
      list: function () { var d = load(); return wait({ ok: true, items: d.items || [], candles: d.candles || 0 }); },
      post: function (b) {
        var d = load(); d.items = d.items || [];
        if (b.action === "candle") { d.candles = (d.candles || 0) + 1; save(d); return wait({ ok: true, candles: d.candles }); }
        if (b.action === "add") {
          var it = { id: String(Date.now()), type: b.type, created: Date.now(), name: b.name, text: b.text };
          if (b.image) { it.url = "data:" + b.image.mime + ";base64," + b.image.data; it.w = b.image.w; it.h = b.image.h; }
          d.items.unshift(it); save(d); return wait({ ok: true, item: it });
        }
        if (b.action === "checkKey") return wait({ ok: true });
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
      if (i >= sources.length) { img.classList.remove("loading"); return; }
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

  /* ---------------- render: static content ---------------- */
  document.title = "לזכרו של " + (C.name || "");
  $("#name").textContent = C.name || "";
  $("#dates").textContent = [C.born, C.died].filter(Boolean).join(" – ");
  $("#hebdates").textContent = C.hebrewDates || "";
  $("#quote").textContent = C.quote || "";
  $("#footer").textContent = C.footer || "";
  if (C.coverImage) $("#cover").style.backgroundImage = "url('" + encodeURI(C.coverImage) + "')";
  if (C.profileImage) $("#portrait").style.backgroundImage = "url('" + encodeURI(C.profileImage) + "')";
  else $("#portrait").textContent = (C.name || "").trim().charAt(0);

  (C.story || []).forEach(function (para) {
    var p = document.createElement("p"); p.textContent = para; $("#storyText").appendChild(p);
  });

  var tl = C.timeline || [];
  if (tl.length) {
    $("#t-timeline").hidden = false;
    tl.forEach(function (t) {
      var li = document.createElement("li");
      var y = document.createElement("div"); y.className = "year"; y.textContent = t.year;
      var p = document.createElement("p"); p.className = "ttext"; p.textContent = t.text;
      li.appendChild(y); li.appendChild(p); $("#timelineList").appendChild(li);
    });
  }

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
  var gallery = []; // [{sources:[...], big:[...], caption}]

  function fmtDate(ms) {
    try { return new Date(Number(ms)).toLocaleDateString("he-IL", { day: "numeric", month: "long", year: "numeric" }); }
    catch (e) { return ""; }
  }

  function renderItems(items) {
    gallery = [];
    var grid = $("#grid"); grid.innerHTML = "";
    var list = $("#memoryList"); list.innerHTML = "";

    (C.photos || []).forEach(function (p) {
      gallery.push({ thumb: [p.src], big: [p.src], caption: p.caption || "" });
    });
    items.forEach(function (it) {
      if (it.type === "photo") {
        gallery.push({
          thumb: imgSources(it, 500), big: imgSources(it, 1600),
          caption: [it.text, it.name ? "שותף על ידי " + it.name : ""].filter(Boolean).join(" · ")
        });
      }
    });
    gallery.forEach(function (g, i) {
      var b = document.createElement("button");
      b.type = "button"; b.setAttribute("aria-label", g.caption || "תמונה " + (i + 1));
      var img = document.createElement("img"); img.alt = ""; img.loading = "lazy"; img.decoding = "async";
      setImg(img, g.thumb);
      b.appendChild(img);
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
        pb.addEventListener("click", function () { openSingle(big, it.name ? "שותף על ידי " + it.name : ""); });
        card.appendChild(pb);
      }
      var p = document.createElement("p"); p.textContent = it.text || ""; card.appendChild(p);
      var who = document.createElement("div"); who.className = "who";
      var n = document.createElement("b"); n.textContent = it.name || "";
      var d = document.createElement("span"); d.textContent = fmtDate(it.created);
      who.appendChild(n); who.appendChild(d); card.appendChild(who);
      list.appendChild(card);
    });
    $("#memEmpty").hidden = mems.length > 0;
  }

  function refresh() {
    return backend.list().then(function (res) {
      if (!res || !res.ok) throw new Error("list");
      renderItems(res.items || []);
      setCount(res.candles);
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
  var lb = $("#lightbox"), lbImg = $("#lbImg"), lbIndex = 0, lbSingle = false;
  function showLb() {
    var g = gallery[lbIndex]; if (!g) return;
    lbImg.removeAttribute("src"); setImg(lbImg, g.big);
    $("#lbCap").textContent = g.caption || "";
  }
  function openLightbox(i) {
    lbIndex = i; lbSingle = false; $("#lbPrev").hidden = $("#lbNext").hidden = gallery.length < 2;
    showLb(); if (!lb.open) lb.showModal();
  }
  function openSingle(sources, caption) {
    lbSingle = true; $("#lbPrev").hidden = $("#lbNext").hidden = true;
    lbImg.removeAttribute("src"); setImg(lbImg, sources); $("#lbCap").textContent = caption || "";
    if (!lb.open) lb.showModal();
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
    $("#sheetTitle").textContent = photo ? "הוספת תמונות" : "שיתוף זיכרון";
    $("#fileLabel").innerHTML = photo ? "תמונות" : 'תמונה <span class="opt">(לא חובה)</span>';
    $("#fileHint").textContent = photo ? "אפשר לבחור עד " + MAX_FILES + " תמונות בבת אחת" : "";
    fileInput.multiple = photo;
    $("#textLabel").innerHTML = photo ? 'כמה מילים על התמונה <span class="opt">(לא חובה)</span>' : "הזיכרון שלכם";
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

  fileInput.addEventListener("change", function () {
    var box = $("#previews"); box.innerHTML = ""; msg("");
    var files = Array.prototype.slice.call(fileInput.files || []);
    if (files.length > MAX_FILES) msg("נבחרו " + files.length + " תמונות. יעלו רק " + MAX_FILES + " הראשונות.");
    files.slice(0, MAX_FILES).forEach(function (f) {
      var u = URL.createObjectURL(f); var i = new Image(); i.src = u; i.alt = "";
      i.onload = function () { URL.revokeObjectURL(u); };
      i.onerror = function () { URL.revokeObjectURL(u); i.remove(); };
      box.appendChild(i);
    });
  });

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
    type: "אפשר להעלות רק תמונות.",
    text: "נא לכתוב כמה מילים.",
    nofile: "נא לבחור תמונה.",
    spam: "משהו השתבש. נסו שוב בעוד רגע."
  };

  form.addEventListener("submit", function (e) {
    e.preventDefault(); if (busy) return;
    var name = $("#nameInput").value.trim().slice(0, 60);
    var text = $("#textInput").value.trim();
    var files = Array.prototype.slice.call(fileInput.files || []).slice(0, mode === "photo" ? MAX_FILES : 1);
    if (mode === "photo" && !files.length) return msg(ERR.nofile, true);
    if (mode === "memory" && text.length < 2) return msg(ERR.text, true);
    if (files.some(function (f) { return f.type && f.type.indexOf("image/") !== 0; })) return msg(ERR.type, true);

    var base = { action: "add", type: mode, name: name, text: text, hp: $("#hpInput").value, t: Date.now() - openedAt, device: deviceId() };
    busy = true; $("#submitBtn").disabled = true;

    var jobs = mode === "memory" ? [files[0] || null] : files;
    var done = 0, failed = null;
    var chain = Promise.resolve();
    jobs.forEach(function (f, i) {
      chain = chain.then(function () {
        if (failed) return;
        msg(jobs.length > 1 ? "מעלה " + (i + 1) + " מתוך " + jobs.length + "…" : "שולח…");
        var p = f ? compress(f) : Promise.resolve(null);
        return p.then(function (image) {
          var body = Object.assign({}, base, { image: image });
          if (mode === "photo" && i > 0) body.text = text; // same caption for the batch
          return backend.post(body);
        }).then(function (res) {
          if (res && res.ok) done++; else failed = (res && res.error) || "spam";
        }).catch(function (err) { failed = (err && err.message) || "spam"; });
      });
    });
    chain.then(function () {
      busy = false; $("#submitBtn").disabled = false;
      if (done) {
        sheet.close();
        toast(mode === "memory" ? "הזיכרון נוסף. תודה ששיתפת" : (done > 1 ? done + " תמונות נוספו. תודה" : "התמונה נוספה. תודה"));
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
