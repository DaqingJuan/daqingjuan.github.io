// ==UserScript==
// @name         NPC 商店行情標籤
// @namespace    neopets-npc-price-tag
// @version      6.9.6
// @description  NPC 商店、隱密塔、閣樓、圓頂屋車庫拍賣、雪地車庫拍賣，以及廚房／雪精靈／食人樹／Jhudora 等索禮任務頁：物品圖片左上角顯示 itemdb 市價與利潤；NPC 商店頁另有搶貨清單與補貨監視器：背景盯貨，白名單／利潤達標商品補貨時提醒並自動打開購買視窗。純顯示行情請用「物品行情顯示」
// @match        https://www.neopets.com/objects.phtml*
// @match        https://www.neopets.com/faerieland/hiddentower938.phtml*
// @match        https://www.neopets.com/halloween/garage.phtml*
// @match        https://www.neopets.com/winter/igloo.phtml*
// @match        https://www.neopets.com/winter/igloo2.phtml*
// @match        https://www.neopets.com/island/kitchen.phtml*
// @match        https://www.neopets.com/winter/snowfaerie.phtml*
// @match        https://www.neopets.com/halloween/esophagor.phtml*
// @match        https://www.neopets.com/halloween/witchtower.phtml*
// @match        https://www.neopets.com/space/coincidence.phtml*
// @match        https://www.neopets.com/medieval/earthfaerie.phtml*
// @match        https://www.neopets.com/faerieland/darkfaerie.phtml*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      itemdb.com.br
// @run-at       document-end
// @downloadURL  https://daqingjuan.github.io/neopets/scripts/npc-price-tag.user.js
// @updateURL    https://daqingjuan.github.io/neopets/scripts/npc-price-tag.user.js
// ==/UserScript==
//
// v6.9.6：
//   - 按 Yes 後視窗先收掉時，最多等 15 秒讓議價頁出來，期間不重搶、不盯貨。
//   - 你自己按了 Yes，腳本不再跟著按一次；改點別件後，不會寫進上一筆戰報。
//   - itemdb 回 429 後 5 分鐘內不再查價（所有分頁共用），也不改打備用網址。
//
// v6.9.5：
//   - 模式快選調整為：純白名單、百萬以上、50萬以上、10萬以上、手動(Q)。
//   - 新增「自訂利潤 NP」輸入框（填寫數字按 Enter 或套用即以自訂門檻篩選，清空或設 0 則回到快選檔位；純白名單與手動模式不影響）。
//   - 修復戰報總耗時計算：若缺商店前段時間，改以 yes / ready 作為起點。
//   - 確認修復 esc 函式 HTML 實體跳脫字面值語法錯誤。

(() => {
  "use strict";

  const PROFIT_GOOD = 10000;
  const MODE_MIN = { wl: null, "1m": 1000000, "500k": 500000, "100k": 100000, manual: 100000 };
  const PROFIT_HOT = 500000;
  const CACHE_MS = 60 * 60 * 1000;
  const STALE_MAX_MS = 7 * 24 * 60 * 60 * 1000;
  const HOTKEY = "q";
  const CACHE_KEY = "npt-cache-v1";
  const PREF_KEY = "npt-prefs-v3";
  const WL_KEY = "npt-whitelist-v4";
  const HOT_KEY = "npt-hot-v1";
  const MIN_KEY = "npt-deals-min-v1";
  const HOT_MIN_GAIN = 1000000;
  const HOT_TTL = 12 * 60 * 60 * 1000;
  const IS_SHOP = /\/objects\.phtml/.test(location.pathname);

  let memCache = (() => {
    try { return JSON.parse(GM_getValue(CACHE_KEY, "{}")) || {}; } catch { return {}; }
  })();
  let cacheSaveTimer = null, lastDiskMerge = Date.now();
  const mergeFromDisk = () => {
    const now = Date.now();
    lastDiskMerge = now;
    try {
      const disk = JSON.parse(GM_getValue(CACHE_KEY, "{}")) || {};
      for (const k in disk) {
        if (disk[k] && now - disk[k].t <= STALE_MAX_MS && (!memCache[k] || disk[k].t > memCache[k].t)) {
          memCache[k] = disk[k];
        }
      }
    } catch {}
  };
  const loadCache = () => { if (Date.now() - lastDiskMerge > 30000) mergeFromDisk(); return memCache; };
  const flushCache = () => {
    if (!cacheSaveTimer) return;
    clearTimeout(cacheSaveTimer);
    cacheSaveTimer = null;
    mergeFromDisk();
    try { GM_setValue(CACHE_KEY, JSON.stringify(memCache)); } catch {}
  };
  const saveCache = (c) => {
    if (c !== memCache) Object.assign(memCache, c);
    clearTimeout(cacheSaveTimer);
    cacheSaveTimer = setTimeout(flushCache, 1000);
  };
  window.addEventListener("pagehide", flushCache);

  const prefs = Object.assign({ focusMode: true, hideHts: false, soundAlert: true, mode: "wl", customMin: 0 },
    (() => { try { return JSON.parse(GM_getValue(PREF_KEY, "{}")); } catch { return {}; } })());
  if (!(prefs.mode in MODE_MIN)) prefs.mode = "100k";
  const savePrefs = () => { try { GM_setValue(PREF_KEY, JSON.stringify(prefs)); } catch {} };

  const activeMinProfit = () => {
    if (prefs.mode === "wl") return null;
    if (prefs.mode !== "manual" && Number(prefs.customMin) > 0) return Math.floor(Number(prefs.customMin));
    return prefs.mode in MODE_MIN ? MODE_MIN[prefs.mode] : PROFIT_GOOD;
  };

  const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  let whitelist = (() => {
    try { const v = JSON.parse(GM_getValue(WL_KEY, "null")); if (Array.isArray(v)) return v; } catch {}
    return [];
  })();
  const buildWlRank = (list) => {
    const m = new Map();
    list.forEach((x, i) => {
      const k = norm(x);
      if (k && !m.has(k)) m.set(k, i);
    });
    return m;
  };
  let wlSet = new Set(whitelist.map(norm).filter(Boolean));
  let wlRank = buildWlRank(whitelist);
  const isWl = (name) => IS_SHOP && wlSet.has(norm(name));
  const saveWl = (list) => {
    whitelist = list.map((x) => x.trim()).filter(Boolean);
    wlSet = new Set(whitelist.map(norm).filter(Boolean));
    wlRank = buildWlRank(whitelist);
    try { GM_setValue(WL_KEY, JSON.stringify(whitelist)); } catch {}
  };

  const hotStore = (() => {
    try { return JSON.parse(GM_getValue(HOT_KEY, "{}")) || {}; } catch { return {}; }
  })();
  let hotSaveTimer = null;
  const pruneHot = () => {
    const now = Date.now();
    for (const k in hotStore) if (!hotStore[k] || now - hotStore[k].t > STALE_MAX_MS) delete hotStore[k];
  };
  pruneHot();
  const hotEntry = (name) => {
    const e = hotStore[norm(name)];
    return e && !e.del && Date.now() - e.t <= STALE_MAX_MS ? e : null;
  };
  const saveHot = () => {
    clearTimeout(hotSaveTimer);
    hotSaveTimer = setTimeout(() => {
      try {
        const disk = JSON.parse(GM_getValue(HOT_KEY, "{}")) || {};
        for (const k in disk) if (disk[k] && (!hotStore[k] || disk[k].t > hotStore[k].t)) hotStore[k] = disk[k];
      } catch {}
      pruneHot();
      try { GM_setValue(HOT_KEY, JSON.stringify(hotStore)); } catch {}
    }, 1000);
  };
  function learnHot(name, v, t, gain) {
    if (!IS_SHOP || v == null || !name) return;
    const k = norm(name);
    const e = hotStore[k];
    if (e && !e.del) {
      if (t > e.t) { e.v = v; e.t = t; saveHot(); }
    } else if (gain != null && gain >= HOT_MIN_GAIN) {
      hotStore[k] = { name, v, t };
      saveHot();
    }
  }
  function parseWlText(text) {
    const wl = [], hot = [];
    for (const raw of String(text || "").split("\n")) {
      const line = raw.trim();
      if (!line) continue;
      const m = line.match(/^(.+?)\s*[|｜]\s*([\d,]+)\s*$/);
      if (m) hot.push({ name: m[1].trim(), v: +m[2].replace(/,/g, "") });
      else wl.push(line);
    }
    return { wl, hot };
  }

  const PENDING_KEY = "npt-pending-hit";
  let suppressAlert = false, pendingKind = null;
  try {
    const p = JSON.parse(sessionStorage.getItem(PENDING_KEY) || "null");
    if (p && Date.now() - p.t < 120000) pendingKind = p.k || "wl";
    sessionStorage.removeItem(PENDING_KEY);
  } catch {}
  try {
    const nav = performance.getEntriesByType("navigation")[0];
    if (pendingKind === null && nav && nav.type === "back_forward" && Date.now() - (+sessionStorage.getItem("npt-last-grab") || 0) < 600000) pendingKind = "profit";
  } catch {}

  const alerted = new Set();
  let actx = null;
  function ensureAudio() {
    try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === "suspended") actx.resume(); } catch {}
  }
  ["pointerdown", "keydown"].forEach((ev) => window.addEventListener(ev, ensureAudio, { once: true, capture: true }));
  function ding(rounds) {
    ensureAudio();
    if (!actx) return;
    for (let r = 0; r < rounds; r++) {
      [[r * 0.9, 1319], [r * 0.9 + 0.32, 988]].forEach(([t, f]) => {
        const o = actx.createOscillator(), g = actx.createGain();
        const t0 = actx.currentTime + t;
        o.type = "sine"; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(0.07, t0 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.6);
        o.connect(g); g.connect(actx.destination);
        o.start(t0); o.stop(t0 + 0.65);
      });
    }
  }
  const alertTone = (wl) => { if (prefs.soundAlert) ding(wl ? 2 : 1); };
  let titleTimer = null;
  function flashTitle(msg) {
    if (titleTimer) return;
    const orig = document.title;
    const text = "🔴 " + (msg || "有貨！");
    let on = false;
    titleTimer = setInterval(() => { on = !on; document.title = on ? text + " " + orig : orig; }, 600);
    const stop = () => { clearInterval(titleTimer); titleTimer = null; document.title = orig; };
    window.addEventListener("focus", stop, { once: true });
    document.addEventListener("pointerdown", stop, { once: true });
  }
  const WARN = "⚠ 市價是 itemdb 的參考價，可能有延遲，買賣前請再到商店精靈自行確認。";

  const zh = (n) =>
    n >= 1e8 ? (n / 1e8).toFixed(n >= 1e9 ? 0 : 1).replace(/\.0$/, "") + "億"
    : n >= 1e4 ? (n / 1e4).toFixed(n >= 1e5 ? 0 : 1).replace(/\.0$/, "") + "萬"
    : n.toLocaleString("en-US");
  const imgIdOf = (s) => {
    const m = String(s || "").match(/\/items\/([^/"')?]+?)\.(gif|png|jpg)/i);
    return m ? m[1] : null;
  };
  const num = (s) => +String(s || "0").replace(/[^\d]/g, "") || 0;
  const esc = (s) => String(s || "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));

  function wrapImg(img) {
    if (img.parentElement.classList.contains("npt-wrap")) return img.parentElement;
    const w = document.createElement("span");
    w.className = "npt-wrap";
    img.parentNode.insertBefore(w, img);
    w.appendChild(img);
    return w;
  }

  function anchorImg(img) {
    const prev = img.previousElementSibling;
    if (prev && prev.classList.contains("npt-anchor")) return prev;
    const a = document.createElement("span");
    a.className = "npt-anchor npt-wrap";
    img.parentNode.insertBefore(a, img);
    return a;
  }

  const QUEST_PATH = /\/(island\/kitchen|winter\/snowfaerie|halloween\/esophagor|halloween\/witchtower|space\/coincidence|medieval\/earthfaerie|faerieland\/darkfaerie)\.phtml/;
  const questName = (d) => {
    const c = d.cloneNode(true);
    c.querySelectorAll(".npt-tag, .npt-note").forEach((x) => x.remove());
    return (c.querySelector("p")?.textContent || c.textContent).replace(/[^\x20-\x7E]+/g, " ").replace(/\s+/g, " ").trim();
  };
  function collectQuest() {
    if (!QUEST_PATH.test(location.pathname)) return null;
    const out = [];
    document.querySelectorAll(".ingredient-grid > div").forEach((d) => {
      const img = d.querySelector("img");
      if (!img) return;
      out.push({ el: wrapImg(img), name: questName(d), img: imgIdOf(img.src), shopPrice: 0, priced: false, quest: true });
    });
    if (/darkfaerie/.test(location.pathname)) {
      const m = document.body.innerText.match(/Where is my (.+?)\?/);
      const img = m && [...document.querySelectorAll("img")].find((i) =>
        /images\.neopets\.com\/items\//.test(i.src) && !i.closest(".sh-dock, .sh-tile, .npt-note, .search-helper") && i.getBoundingClientRect().width >= 30);
      if (img) {
        const el = anchorImg(img);
        out.push({ el, name: m[1].trim(), img: imgIdOf(img.src), shopPrice: 0, priced: false, quest: true });
        setTimeout(() => { if (!document.querySelector(".search-helper")) addQuestLinks(el, m[1].trim()); }, 2000);
      }
    }
    if (!out.length && !/darkfaerie/.test(location.pathname)) {
      for (const c of collectGeneric()) {
        if (!c.name) continue;
        out.push({ ...c, shopPrice: 0, priced: false, quest: true });
        addQuestLinks(c.el, c.name);
      }
    }
    return out;
  }
  function addQuestLinks(wrap, name) {
    const host = wrap.parentElement;
    if (!host || host.querySelector(".npt-links")) return;
    if (host.querySelectorAll("img").length > 2) return;
    const q = encodeURIComponent(name);
    const d = document.createElement("div");
    d.className = "npt-links";
    d.innerHTML = '<a href="/shops/wizard.phtml?string=' + q + '" target="_blank" rel="noopener">商店精靈</a> · ' +
      '<a href="/safetydeposit.phtml?obj_name=' + q + '&category=0" target="_blank" rel="noopener">保險箱</a> · ' +
      '<a href="https://itemdb.com.br/search?s=' + q + '" target="_blank" rel="noopener">查價</a>';
    host.appendChild(d);
  }

  function questSummary(cells, cache) {
    if (!cells.length || !cells[0].quest) return;
    const seenK = new Set();
    let total = 0, unknown = 0;
    const lines = [];
    for (const c of cells) {
      if (seenK.has(c.key)) continue;
      seenK.add(c.key);
      const hit = cache[c.key];
      if (!hit) continue;
      if (hit.v == null) { unknown++; lines.push(`${c.name}：無行情`); }
      else { total += hit.v; lines.push(`${c.name}：${hit.v.toLocaleString("en-US")}`); }
    }
    if (!lines.length) return;
    const color = total <= 10000 ? "#1f9d55" : total <= 50000 ? "#c98a12" : "#c0392b";
    note(`<div style="font-weight:700">任務材料市價合計 <span style="color:${color}">${total.toLocaleString("en-US")} NP</span>${unknown ? `（另有 ${unknown} 樣無行情）` : ""}</div>` +
      `<div style="font-size:12px;color:#555;margin-top:3px">${lines.join("<br>")}</div>` +
      `<div style="font-size:11px;color:#888;margin-top:3px">市價是 itemdb 的參考價，實際買價以商店精靈為準</div>`);
  }

  function collect() {
    if (IS_SHOP) {
      const shop = [...document.querySelectorAll(".shop-item .item-img")].map((el) => ({
        el,
        card: el.closest(".shop-item"),
        name: (el.dataset.name || el.closest(".shop-item")?.querySelector(".item-name")?.textContent || "").trim(),
        img: imgIdOf(el.style.backgroundImage),
        shopPrice: num(el.dataset.price),
      }));
      if (shop.length) return shop;
    }
    const quest = collectQuest();
    if (quest) return quest;

    if (/\/inventory\.phtml/.test(location.pathname)) {
      return [...document.querySelectorAll(".grid-item .item-img")].map((el) => {
        const kb = el.querySelector(".idb-price-badge");
        if (kb && kb.textContent.trim() !== "?") return null;
        if (kb) kb.style.display = "none";
        return {
          el,
          name: (el.dataset.itemname || el.parentElement.querySelector(".item-name")?.textContent || "").trim(),
          img: imgIdOf(el.dataset.image || el.style.backgroundImage),
          shopPrice: 0,
          priced: false,
        };
      }).filter(Boolean);
    }

    const aucImgs = [...document.querySelectorAll("img.ah2_thumb")].filter((i) => /\/items\//.test(i.src));
    if (aucImgs.length) {
      return aucImgs.map((img) => {
        const tr = img.closest("tr");
        if (!tr) return null;
        const headRow = [...(tr.closest("table")?.rows || [])].find((r) => /Current Price/i.test(r.innerText));
        let pi = 6;
        if (headRow) {
          let col = 0;
          for (const h of headRow.cells) { if (/Current Price/i.test(h.innerText)) { pi = col; break; } col += h.colSpan || 1; }
        }
        const priceCell = tr.cells[pi] || [...tr.cells].reverse().find((c) => /\d\s*NP/.test(c.innerText));
        return {
          el: wrapImg(img),
          name: (tr.querySelector("[data-item-name]")?.getAttribute("data-item-name") || tr.cells[2]?.querySelector("a")?.textContent || "").trim(),
          img: imgIdOf(img.src),
          shopPrice: num((priceCell?.innerText.match(/([\d,]+)\s*NP/) || [])[1]),
          priced: true,
        };
      }).filter(Boolean);
    }

    const shop = [...document.querySelectorAll(".shop-item .item-img")].map((el) => ({
      el,
      name: (el.dataset.name || el.closest(".shop-item")?.querySelector(".item-name")?.textContent || "").trim(),
      img: imgIdOf(el.style.backgroundImage),
      shopPrice: num(el.dataset.price),
    }));
    if (shop.length) return shop;

    const attic = [...document.querySelectorAll("li.attic-search-item")].map((li) => {
      const img = li.querySelector("img:not(.searchimg)");
      return img && {
        el: wrapImg(img),
        name: (li.getAttribute("oname") || li.querySelector("b")?.textContent || "").trim(),
        img: imgIdOf(img.src),
        shopPrice: num(li.getAttribute("oprice")),
      };
    }).filter(Boolean);
    if (attic.length) return attic;

    if (/hiddentower/.test(location.pathname)) {
      return [...document.querySelectorAll('input[type="image"]')].filter((i) => /\/items\//.test(i.src)).map((inp) => {
        const td = inp.closest("td");
        return td && {
          el: wrapImg(inp),
          name: (td.querySelector("b")?.textContent || "").trim(),
          img: imgIdOf(inp.src),
          shopPrice: num((td.innerText.match(/Cost\s*:\s*([\d,]+)/i) || [])[1]),
        };
      }).filter(Boolean);
    }

    return collectGeneric();
  }

  const isItemImg = (el) => {
    if (el.closest(".npt-note, .search-helper, #npt-blog-box") || el.classList.contains("searchimg")) return false;
    const src = el.tagName === "IMG" || el.tagName === "INPUT" ? el.src : el.style.backgroundImage;
    if (!/images\.neopets\.com\/items\//.test(src || "")) return false;
    const r = el.getBoundingClientRect();
    return r.width >= 30 && r.height >= 30;
  };
  const badName = (t) => !t || t.length < 2 || t.length > 60 ||
    /^item image$|\bNP\b|^\d[\d,\s]*$|in stock|\bCost\b|\bPrice\b|\bQty\b|\bQuantity\b|\bWishlist\b|^Lot\b|^x\d+$|donated by|owned by|^\(.*\)$/i.test(t);
  function nameIn(box, el) {
    const cands = [
      el.getAttribute("alt"), el.getAttribute("title"), el.dataset?.name, el.dataset?.itemName,
      box.querySelector("[data-item-name]")?.getAttribute("data-item-name"),
      box.querySelector("[data-name]")?.getAttribute("data-name"),
      box.getAttribute("oname"),
      ...[...box.querySelectorAll("b, strong, .item-name, [class*='name' i]")].map((e) => e.textContent),
      ...box.innerText.split("\n"),
    ];
    for (const c of cands) {
      const t = String(c || "").replace(/\s+/g, " ").trim();
      if (!badName(t)) return t;
    }
    return "";
  }
  function collectGeneric() {
    const els = [
      ...document.querySelectorAll("img, input[type='image']"),
      ...document.querySelectorAll("[style*='/items/']"),
    ].filter(isItemImg);
    const set = new Set(els);
    return els.map((el) => {
      let box = el.parentElement;
      for (let k = 0; k < 6 && box.parentElement; k++) {
        const up = box.parentElement;
        const n = [...up.querySelectorAll("img, input[type='image'], [style*='/items/']")].filter((x) => set.has(x)).length;
        if (n > 1 || up === document.body) break;
        box = up;
      }
      const name = nameIn(box, el);
      const isBlock = el.tagName !== "IMG" && el.tagName !== "INPUT";
      return name && {
        el: isBlock ? el : wrapImg(el),
        name,
        img: imgIdOf(isBlock ? el.style.backgroundImage : el.src),
        shopPrice: num((box.innerText.match(/([\d,]{1,13})\s*NP\b/i) || [])[1]),
        priced: /\d\s*NP\b/i.test(box.innerText),
      };
    }).filter(Boolean);
  }

  function post(url, body) {
    return new Promise((resolve) => {
      GM_xmlhttpRequest({
        method: "POST",
        url,
        headers: { "Content-Type": "application/json" },
        data: JSON.stringify(body),
        withCredentials: true,
        anonymous: false,
        timeout: 15000,
        onload: (r) => {
          let json = null;
          try { json = JSON.parse(r.responseText); } catch {}
          resolve({ status: r.status, json });
        },
        onerror: () => resolve({ status: 0, json: null }),
        ontimeout: () => resolve({ status: 0, json: null }),
      });
    });
  }

  const itemsOf = (json) => (!json ? [] : Array.isArray(json) ? json : Object.values(json)).filter((x) => x && typeof x === "object" && x.name);
  const priceOf = (it) => {
    const v = it.price && typeof it.price === "object" ? it.price.value : it.price;
    return v > 0 ? v : null;
  };
  const flagsOf = (it) => {
    const p = it.price;
    if (!p || typeof p !== "object") return [];
    if (Array.isArray(p.flags)) return p.flags;
    const f = [];
    if (p.inflated) f.push("inflation");
    if (p.addedAt && Date.now() - Date.parse(p.addedAt) > 182 * 86400000) f.push("outdated");
    return f;
  };
  const DOUBT = { inflation: "灌水價", outdated: "行情半年以上沒更新", unconfirmed: "價格待人工確認", unknown: "無行情", nameonly: "只對到同名商品" };
  function priceDoubt(name, hit) {
    if (!hit || !(hit.v > 0)) return "無行情";
    const flag = (hit.f || []).find((x) => DOUBT[x]);
    if (flag) return DOUBT[flag];
    const he = hotEntry(name);
    const ttl = he && he.v === hit.v ? HOT_TTL : CACHE_MS;
    return Date.now() - hit.t > ttl ? "行情過舊" : null;
  }

  const bgTimer = (() => {
    const cbs = new Map();
    let seq = 0, w = null, tried = false;
    const onFail = () => {
      try { w && w.terminate(); } catch {}
      w = null;
      for (const [id, cb] of cbs) {
        if (cb.once) { cbs.delete(id); cb.fn(); }
        else if (!cb.h) cb.h = setInterval(cb.fn, cb.ms);
      }
    };
    const ensure = () => {
      if (tried) return w;
      tried = true;
      try {
        const src = "const iv={};onmessage=e=>{const d=e.data;if(d.k==='s')setTimeout(()=>postMessage(d.id),d.ms);else if(d.k==='i')iv[d.id]=setInterval(()=>postMessage(d.id),d.ms);else if(d.k==='c'){clearInterval(iv[d.id]);delete iv[d.id];}};";
        const url = URL.createObjectURL(new Blob([src], { type: "application/javascript" }));
        w = new Worker(url);
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        w.onmessage = (e) => {
          const cb = cbs.get(e.data);
          if (!cb) return;
          if (cb.once) cbs.delete(e.data);
          cb.fn();
        };
        w.onerror = onFail;
      } catch { w = null; }
      return w;
    };
    return {
      sleep(ms) {
        return new Promise((res) => {
          if (!ensure()) return setTimeout(res, ms);
          const id = ++seq;
          cbs.set(id, { once: true, fn: res });
          w.postMessage({ k: "s", id, ms });
        });
      },
      every(ms, fn) {
        if (!ensure()) { const h = setInterval(fn, ms); return () => clearInterval(h); }
        const id = ++seq;
        cbs.set(id, { once: false, fn, ms, h: null });
        w.postMessage({ k: "i", id, ms });
        return () => {
          const cb = cbs.get(id);
          if (cb && cb.h) clearInterval(cb.h);
          cbs.delete(id);
          if (w) w.postMessage({ k: "c", id });
        };
      },
    };
  })();
  const sleep = (ms) => bgTimer.sleep(ms);
  const humanDelay = (minMs, maxMs) => {
    const u = (Math.random() + Math.random()) / 2;
    return sleep(Math.round(minMs + u * (maxMs - minMs)));
  };

  async function lookup(list) {
    let all = {}, last = { status: 200, json: {} };
    for (let i = 0; i < list.length; i += 100) {
      if (i) await sleep(1500);
      last = await lookupChunk(list.slice(i, i + 100));
      if (last.status !== 200 || last.bad) return last;
      const items = itemsOf(last.json);
      items.forEach((it, k) => (all[i + "_" + k] = it));
    }
    return { status: 200, json: all };
  }

  // itemdb 回 429 後暫停查價（所有分頁共用），時間到自動恢復
  const ITEMDB_COOL_KEY = "npt-itemdb-cooldown";
  const ITEMDB_COOL_MS = 5 * 60 * 1000;

  async function lookupChunk(list) {
    if (Date.now() < (+GM_getValue(ITEMDB_COOL_KEY, 0) || 0)) return { status: 429, json: null };
    let r = await post("https://itemdb.com.br/api/v2/items/many", {
      type: "name_image_id",
      data: list.map((x) => [x.name, x.img]),
      intent: "pricer",
    });
    if (r.status !== 429 && (r.status !== 200 || !itemsOf(r.json).length)) {
      const r1 = await post("https://itemdb.com.br/api/v1/items/many", { name: list.map((x) => x.name) });
      if (r1.status === 429 || (r1.status === 200 && itemsOf(r1.json).length)) r = r1;
    }
    if (r.status === 429) { try { GM_setValue(ITEMDB_COOL_KEY, Date.now() + ITEMDB_COOL_MS); } catch {} }
    return r.status === 200 && !r.json ? { status: 200, json: null, bad: true } : r;
  }

  const css = document.createElement("style");
  css.textContent = `
    .npt-host { position: relative; }
    .npt-wrap { position: relative; display: inline-block; line-height: 0; }
    .npt-anchor { width: 0; height: 0; vertical-align: top; }
    .npt-anchor .npt-sale { display: none; }
    .npt-tag { position: absolute; top: 2px; left: 2px; z-index: 5; pointer-events: auto;
      font: 700 11px/1.25 -apple-system, "PingFang TC", "Microsoft JhengHei", sans-serif;
      padding: 2px 5px; border-radius: 6px; color: #fff; background: rgba(90,90,90,.85);
      box-shadow: 0 1px 3px rgba(0,0,0,.35); white-space: nowrap; letter-spacing: .2px; }
    .npt-tag.good { background: #1f9d55; }
    .npt-tag.ok   { background: #c98a12; }
    .npt-tag.bad  { background: #c0392b; }
    .npt-tag.quest { font-size: 11px; line-height: 1.15; padding: 1px 4px; top: -3px; left: -3px; border-radius: 5px; }
    .npt-tag.none { background: rgba(120,120,120,.75); font-weight: 400; }
    .npt-sale { position: absolute; bottom: 2px; right: 2px; z-index: 5; pointer-events: auto;
      font: 700 9px/1.1 -apple-system, "PingFang TC", "Microsoft JhengHei", sans-serif;
      padding: 0 3px; border-radius: 5px; border: 1px solid; white-space: nowrap;
      background: rgba(20,28,40,.88); box-shadow: 0 1px 3px rgba(0,0,0,.35); }
    .npt-sale.ets { color: #5fd08f; border-color: #3fb56f; }
    .npt-sale.regular { color: #f2d04a; border-color: #d9b52f; }
    .npt-sale.hts { color: #ff7b7b; border-color: #e65a5a; }
    .npt-sale.quest { bottom: -3px; right: -3px; }
    .npt-note { position: fixed; right: 12px; bottom: 12px; z-index: 99999; max-width: 300px;
      font: 13px/1.45 -apple-system, "PingFang TC", "Microsoft JhengHei", sans-serif; color: #222;
      background: #fff8e6; border: 2px solid #e8a31b; border-radius: 10px; padding: 8px 10px;
      box-shadow: 0 4px 14px rgba(0,0,0,.2); }
    .npt-note a { color: #0b62c4; font-weight: 700; }
    .npt-links { font-size: 11px; line-height: 1.4; margin-top: 2px; text-align: center; }
    .npt-links a { color: #0b62c4; text-decoration: underline; }
    .npt-note button { margin-left: 6px; font: inherit; border: 0; background: none; cursor: pointer; color: #888; }
    .npt-tag.hot  { background: #d62828; font-size: 12px; box-shadow: 0 0 0 2px #fff, 0 1px 4px rgba(0,0,0,.4); }
    .npt-tag.wl   { background: #9b00ff; font-size: 12px; box-shadow: 0 0 0 2px #ffeb3b, 0 1px 6px rgba(155,0,255,.6); }
    .shop-item.npt-dim { opacity: .28; transition: opacity .12s; }
    .shop-item.npt-dim:hover { opacity: .95; }
    .shop-item.npt-top-good { order: -1; }
    .shop-item.npt-top-hot  { order: -2; }
    .shop-item.npt-top-wl   { order: -3; }
    .npt-deal-hl.npt-deal-wl { outline-color: #9b00ff !important; outline-width: 6px; }
    .npt-deals .toggles { display: flex; flex-wrap: wrap; gap: 4px 10px; font-size: 11.5px; color: #333; padding-bottom: 5px; margin-bottom: 2px; border-bottom: 1px solid #cfe9d9; align-items: center; }
    .npt-deals .toggles label { display: inline-flex; align-items: center; gap: 3px; cursor: pointer; user-select: none; }
    .npt-deals .toggles .wlbtn { border: 1px solid #9b00ff; background: #fff; color: #7b00cc; border-radius: 5px; padding: 0 6px; font: 700 11px sans-serif; cursor: pointer; }
    .npt-deals .custom-min { display: flex; gap: 4px; align-items: center; width: 100%; margin-top: 2px; }
    .npt-deals .custom-min input { flex: 1; min-width: 0; font: 11.5px sans-serif; padding: 2px 5px; border: 1px solid #9ccab0; border-radius: 4px; }
    .npt-deals .custom-min button { border: 1px solid #1f9d55; background: #fff; color: #17824a; border-radius: 4px; padding: 2px 6px; font: 700 11px sans-serif; cursor: pointer; }
    .npt-deals .custom-min button.clr { border-color: #999; color: #666; }
    .npt-deals .wlbox { margin: 4px 0; }
    .npt-deals .wlbox textarea { width: 100%; box-sizing: border-box; height: 90px; font: 12px/1.35 monospace; }
    .npt-deals .wlbox button { margin-top: 3px; border: 0; border-radius: 5px; padding: 3px 9px; background: #9b00ff; color: #fff; font: 700 12px sans-serif; cursor: pointer; }
    .npt-deals .hk { font-size: 11.5px; color: #17824a; font-weight: 700; margin: 2px 0; }
    .npt-deals .stop-notice { font-size: 11.5px; color: #c0392b; font-weight: 700; background: #fdeaea; border: 1px solid #e65a5a; border-radius: 5px; padding: 3px 6px; margin: 3px 0; }
    .npt-deals .row.wl .nm, .npt-deals .row.wl .gain { color: #7b00cc; }
    .npt-deals .wl-badge { display: inline-block; margin-left: 4px; padding: 0 5px; border-radius: 6px; background: #9b00ff; color: #fff; font-size: 11px; }
    .npt-deals .row.wl .go { background: #9b00ff; }
    .npt-sale-txt { display: inline-block; margin: 2px auto 0; padding: 0 6px; border-radius: 8px; border: 1px solid;
      font: 700 11px/1.5 -apple-system, "PingFang TC", "Microsoft JhengHei", sans-serif; }
    .npt-sale-txt.ets { color: #17824a; border-color: #3fb56f; background: #e6f6ec; }
    .npt-sale-txt.regular { color: #8a6a00; border-color: #d9b52f; background: #fff7d6; }
    .npt-sale-txt.hts { color: #b42323; border-color: #e65a5a; background: #fdeaea; }
    .npt-deal-hl { outline: 4px solid #1f9d55 !important; outline-offset: 2px; border-radius: 6px; }
    .npt-deal-hl.npt-deal-hot { outline-color: #d62828 !important; outline-width: 5px; }
    .npt-deals .row.hot .nm, .npt-deals .row.hot .gain { color: #d62828; }
    .npt-deals .hot-badge { display: inline-block; margin-left: 4px; padding: 0 5px; border-radius: 6px; background: #d62828; color: #fff; font-size: 11px; }
    .npt-deals .row.hot .go { background: #d62828; }
    .npt-deal-flash { animation: nptFlash 1s ease-in-out 3; }
    @keyframes nptFlash { 50% { outline-color: #ffd54f; } }
    .npt-deals { position: fixed; left: 12px; bottom: 12px; z-index: 99999; width: 300px; max-height: 60vh; overflow: auto;
      font: 13px/1.4 -apple-system, "PingFang TC", "Microsoft JhengHei", sans-serif; color: #222;
      background: #effaf3; border: 2px solid #1f9d55; border-radius: 10px; padding: 8px 10px; box-shadow: 0 4px 14px rgba(0,0,0,.2); }
    .npt-deals h4 { margin: 0 0 6px; font-size: 14px; display: flex; justify-content: space-between; align-items: center; gap: 6px; }
    .npt-deals h4 .hbtns { display: inline-flex; align-items: center; gap: 6px; flex: none; }
    .npt-deals h4 .stopbtn { border: 1px solid #c0392b; background: #fff; color: #c0392b; border-radius: 5px; padding: 1px 6px; font: 700 11px sans-serif; cursor: pointer; }
    .npt-deals h4 .stopbtn.stopped { background: #c0392b; color: #fff; }
    .npt-deals h4 button.cls { border: 0; background: none; cursor: pointer; color: #888; font: inherit; }
    .npt-deals .row { display: flex; gap: 8px; align-items: center; padding: 6px 0; border-top: 1px solid #cfe9d9; }
    .npt-deals .row:first-of-type { border-top: 0; }
    .npt-deals .info { flex: 1; min-width: 0; }
    .npt-deals .nmrow { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .npt-deals .nm { font-weight: 700; }
    .npt-deals .sub { font-size: 11.5px; color: #555; }
    .npt-deals .meta { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; margin-top: 3px; font-size: 11.5px; }
    .npt-deals .meta .npt-sale-txt { margin: 0; }
    .npt-deals .meta a { color: #0b62c4; text-decoration: none; white-space: nowrap; }
    .npt-deals .meta a:hover { text-decoration: underline; }
    .npt-deals .gain { color: #1f9d55; font-weight: 700; }
    .npt-deals .go { flex: none; border: 0; border-radius: 6px; padding: 5px 9px; background: #1f9d55; color: #fff; font: 700 12px sans-serif; cursor: pointer; }
    .npt-deals .go:hover { background: #17824a; }
    .npt-deals h4 .minbtn { border: 1px solid #1f9d55; background: #fff; color: #17824a; border-radius: 5px; padding: 1px 6px; font: 700 11px sans-serif; cursor: pointer; white-space: nowrap; }
    .npt-deals .mini { display: none; border: 0; background: none; color: #17824a; padding: 4px 10px; font: 700 12px/1.4 -apple-system, "PingFang TC", "Microsoft JhengHei", sans-serif; cursor: pointer; white-space: nowrap; }
    .npt-deals .mini.stopped { color: #c0392b; }
    .npt-deals.min { left: 0; bottom: 0; width: auto; padding: 0; border-width: 2px 2px 0 0; border-radius: 0 8px 0 0; overflow: hidden; }
    .npt-deals.min > * { display: none !important; }
    .npt-deals.min > .mini { display: block !important; }
  `;
  document.head.appendChild(css);

  function note(html) {
    document.querySelector(".npt-note")?.remove();
    const d = document.createElement("div");
    d.className = "npt-note";
    d.innerHTML = html + '<button type="button" aria-label="關閉">✕</button>';
    d.querySelector("button").onclick = () => d.remove();
    document.body.appendChild(d);
  }

  function paint(cells, cache) {
    const SALE = { ets: ["好賣", "Easy to Sell"], regular: ["普通", "Regular"], hts: ["難賣", "Hard to Sell"] };
    for (const c of cells) {
      const hit = cache[c.key];
      const wl = isWl(c.name);
      c.el.querySelector(".npt-tag")?.remove();
      c.el.querySelector(".npt-sale")?.remove();
      if (!hit && !wl) continue;
      const tag = document.createElement("span");
      tag.className = "npt-tag";
      const doubt = hit?.v != null ? priceDoubt(c.name, hit) : null;
      const age = !doubt ? "" : `\n⚠ ${doubt}` + (doubt === "行情過舊" ? `（${Math.round((Date.now() - hit.t) / 3600000)} 小時前的價格）` : "");
      if (wl) {
        tag.classList.add("wl");
        tag.textContent = hit?.v != null ? "★ " + zh(hit.v) : "★ 白名單";
        tag.title = `【白名單】${c.name}\n店價 ${c.shopPrice.toLocaleString("en-US")} NP` + (hit?.v != null ? `\n市價約 ${hit.v.toLocaleString("en-US")} NP` : "") + age;
      } else if (hit.v == null) {
        tag.classList.add("none");
        tag.textContent = "無行情";
        tag.title = `${c.name}\nitemdb 沒有市價資料`;
      } else if (c.quest) {
        tag.classList.add("quest", hit.v <= 10000 ? "good" : hit.v <= 50000 ? "ok" : "bad");
        tag.textContent = hit.v.toLocaleString("en-US");
        tag.title = `${c.name}\nQ: ${hit.v.toLocaleString("en-US")} NP` + (hit.r ? `\nr${hit.r}` : "") + "\nitemdb.com.br";
      } else if (c.priced === false || (c.priced === undefined && !c.shopPrice)) {
        tag.classList.add(hit.v >= 100000 ? "good" : hit.v >= 10000 ? "ok" : "none");
        tag.textContent = zh(hit.v);
        tag.title = `${c.name}\n市價約 ${hit.v.toLocaleString("en-US")} NP` + (hit.r ? `\n稀有度 r${hit.r}` : "") + "\n資料來源 itemdb.com.br\n" + WARN;
      } else {
        const gain = hit.v - c.shopPrice;
        tag.classList.add(gain >= PROFIT_HOT ? "hot" : gain >= PROFIT_GOOD ? "good" : gain > 0 ? "ok" : "none");
        tag.textContent = zh(hit.v);
        tag.title = `${c.name}\n市價約 ${hit.v.toLocaleString("en-US")} NP\n店價 ${c.shopPrice.toLocaleString("en-US")} NP\n價差 ${gain >= 0 ? "+" : ""}${gain.toLocaleString("en-US")} NP` +
          (hit.r ? `\n稀有度 r${hit.r}` : "") + age + "\n資料來源 itemdb.com.br\n" + WARN;
      }
      c.el.classList.add("npt-host");
      c.el.appendChild(tag);
      if (hit?.s && SALE[hit.s]) {
        const sb = document.createElement("span");
        sb.className = "npt-sale " + hit.s + (c.quest ? " quest" : "");
        sb.textContent = SALE[hit.s][0];
        sb.title = SALE[hit.s][1] + (hit.sp != null ? " (" + hit.sp + "% sold)" : "") + "\nitemdb.com.br";
        c.el.appendChild(sb);
      }
      const nameEl = c.el.closest(".shop-item")?.querySelector(".item-name");
      if (nameEl) {
        nameEl.parentElement.querySelector(".npt-sale-txt")?.remove();
        if (hit?.s && SALE[hit.s]) {
          const st = document.createElement("div");
          st.className = "npt-sale-txt " + hit.s;
          st.textContent = SALE[hit.s][0];
          st.title = SALE[hit.s][1] + (hit.sp != null ? " (" + hit.sp + "% sold)" : "");
          nameEl.insertAdjacentElement("afterend", st);
        }
      }
    }
  }

  let topEl = null;
  let wlOpen = false;
  let dealsMin = (() => { try { return JSON.parse(GM_getValue(MIN_KEY, "false")) === true; } catch { return false; } })();
  let lastDeals = [];
  let lastCells = null, lastCache = null;
  let onDeals = null;
  let afterOpen = null;
  let getAutoGrab = () => true;
  let setAutoGrab = null;
  let dealsBox = null;
  let syncStopUi = () => { if (lastCells) dealsPanel(lastCells, lastCache); };
  let shopObserver = null, obsTimer = null, mutatingLive = false;

  const HAGGLE_HINT_KEY = "npt-haggle-hint";
  const saveHaggleHint = (el) => {
    if (!IS_SHOP || !el) return;
    const card = el.closest(".shop-item");
    const imgEl = card ? card.querySelector(".item-img") : el;
    if (!imgEl) return;
    const name = (imgEl.dataset.name || card?.querySelector(".item-name")?.textContent || "").trim();
    const price = num(imgEl.dataset.price);
    const img = imgIdOf(imgEl.style.backgroundImage);
    const c = loadCache();
    const he = hotEntry(name);
    const rec = c[name + "|" + (img || "")] || c[name + "|"] || (he && { v: he.v, t: he.t });
    const market = rec && !priceDoubt(name, rec) ? rec.v : null;
    if (name && price > 0) {
      try {
        sessionStorage.setItem(HAGGLE_HINT_KEY, JSON.stringify({
          name, price, img, market, isWl: isWl(name), t: Date.now()
        }));
      } catch {}
    }
  };
  if (IS_SHOP) {
    document.addEventListener("pointerdown", (e) => {
      const card = e.target.closest?.(".shop-item");
      if (card) saveHaggleHint(card);
    }, true);
  }

  const openItem = (el, isAuto = false) => {
    if (!el) return;
    saveHaggleHint(el);
    (el.closest("a") || el).click();
    if (afterOpen) { try { afterOpen(el, isAuto); } catch {} }
    if (!isAuto) {
      el.scrollIntoView({ behavior: "instant", block: "center" });
      el.classList.remove("npt-deal-flash"); void el.offsetWidth; el.classList.add("npt-deal-flash");
    }
  };

  let shownHotKeys = new Set();
  function ensureDealsBox() {
    if (dealsBox && dealsBox.isConnected) return dealsBox;
    const box = document.createElement("div");
    box.className = "npt-deals";
    box.innerHTML =
      `<button type="button" class="mini" title="展開搶貨清單"></button>` +
      `<h4><span class="title"></span>` +
      `<span class="hbtns"><button type="button" class="stopbtn" title="與右下角補貨監視器同步：停止自動打開購買視窗"></button><button type="button" class="minbtn" title="縮到最左下角，其他功能照常執行">收起</button><button type="button" class="cls" aria-label="關閉">✕</button></span></h4>` +
      `<div class="stop-notice" hidden>⛔ 自動搶貨已停止（補貨仍會提醒，按 Q 或「去買」可手動搶）</div>` +
      `<div class="toggles modes">` +
      [["wl", "純白名單"], ["1m", "百萬以上"], ["500k", "50 萬以上"], ["100k", "10 萬以上"], ["manual", "手動(Q)"]]
        .map(([v, t]) => `<label><input type="radio" name="npt-mode" value="${v}">${t}</label>`).join("") +
      `<div class="custom-min">` +
      `<input type="number" class="min-profit" min="0" step="10000" placeholder="自訂利潤 NP（覆蓋上方快選）">` +
      `<button type="button" class="apply-min">套用</button>` +
      `<button type="button" class="clr-min clr">清除</button>` +
      `</div>` +
      `</div>` +
      `<div class="toggles">` +
      `<label><input type="checkbox" data-pref="focusMode">依利潤排序＋淡化其他</label>` +
      `<label><input type="checkbox" data-pref="hideHts">不列難賣</label>` +
      `<label><input type="checkbox" data-pref="soundAlert">提示音</label>` +
      `<button type="button" class="wlbtn"></button></div>` +
      `<div class="wlbox" hidden><textarea placeholder="一行一個完整英文品名（白名單，由上到下決定同波優先順序）。寫成「品名 | 市價」即加入高價名單，例如\nSnowbunny Stamp\nRoyal Potato | 1500000"></textarea><button type="button">儲存白名單</button></div>` +
      `<div class="hk" hidden>⚡ 按鍵盤 ${HOTKEY.toUpperCase()} 打開第一順位商品</div>` +
      `<div class="rows-wrap"></div>`;
    const setMin = (v) => {
      dealsMin = v;
      box.classList.toggle("min", v);
      try { GM_setValue(MIN_KEY, JSON.stringify(v)); } catch {}
    };
    box.classList.toggle("min", dealsMin);
    box.querySelector(".minbtn").onclick = () => setMin(true);
    box.querySelector(".mini").onclick = () => setMin(false);
    box.querySelector("h4 button.cls").onclick = () => box.remove();
    box.querySelector("h4 button.stopbtn").onclick = () => { if (setAutoGrab) setAutoGrab(!getAutoGrab()); };
    box.querySelectorAll("input[data-pref]").forEach((inp) => {
      inp.onchange = () => { prefs[inp.dataset.pref] = inp.checked; savePrefs(); if (lastCells) dealsPanel(lastCells, lastCache); };
    });
    box.querySelectorAll("input[name=npt-mode]").forEach((r) => {
      r.onchange = () => {
        prefs.mode = r.value;
        savePrefs();
        if (prefs.mode !== "wl") run();
        else if (lastCells) dealsPanel(lastCells, lastCache);
      };
    });
    const minInp = box.querySelector(".min-profit");
    const applyCustomMin = () => {
      const val = Math.max(0, Math.floor(Number(minInp.value) || 0));
      prefs.customMin = val;
      if (val > 0 && (prefs.mode === "wl" || prefs.mode === "manual")) {
        prefs.mode = "100k";
      }
      savePrefs();
      if (prefs.mode !== "wl") run();
      else if (lastCells) dealsPanel(lastCells, lastCache);
    };
    box.querySelector(".apply-min").onclick = applyCustomMin;
    minInp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); applyCustomMin(); } });
    box.querySelector(".clr-min").onclick = () => {
      minInp.value = "";
      prefs.customMin = 0;
      savePrefs();
      if (lastCells) dealsPanel(lastCells, lastCache);
    };
    const wlBox = box.querySelector(".wlbox");
    box.querySelector(".wlbtn").onclick = () => {
      wlOpen = !wlOpen;
      wlBox.hidden = !wlOpen;
      if (wlOpen) {
        const hotList = Object.values(hotStore).filter((e) => !e.del);
        shownHotKeys = new Set(hotList.map((e) => norm(e.name)));
        wlBox.querySelector("textarea").value = [...whitelist, ...hotList.map((e) => `${e.name} | ${e.v}`)].join("\n");
      }
    };
    wlBox.querySelector("button").onclick = () => {
      const { wl, hot } = parseWlText(wlBox.querySelector("textarea").value);
      saveWl(wl);
      const keep = new Set(hot.map((x) => norm(x.name)));
      for (const k of shownHotKeys) if (!keep.has(k) && hotStore[k] && !hotStore[k].del) hotStore[k] = { name: hotStore[k].name, v: hotStore[k].v, t: Date.now(), del: true };
      const now = Date.now();
      for (const it of hot) {
        const k = norm(it.name);
        if (!k) continue;
        const old = hotStore[k];
        hotStore[k] = { name: it.name, v: it.v, t: old && !old.del && old.v === it.v ? old.t : now };
      }
      saveHot();
      shownHotKeys = new Set();
      wlOpen = false;
      wlBox.hidden = true;
      if (lastCells) { paint(lastCells, lastCache); dealsPanel(lastCells, lastCache); }
    };
    document.body.appendChild(box);
    dealsBox = box;
    return box;
  }

  function dealsPanel(cells, cache, deferLowDeals = false) {
    if (!IS_SHOP) return;
    lastCells = cells;
    lastCache = cache;
    const deals = [];
    const seen = new Set();
    let beep = false, beepWl = false;
    const thr = activeMinProfit();
    const isPureWl = prefs.mode === "wl";
    for (const c of cells) {
      c.el.classList.remove("npt-deal-hl", "npt-deal-hot", "npt-deal-wl");
      c.card?.classList.remove("npt-dim", "npt-top-good", "npt-top-hot", "npt-top-wl");
      if (c.card) c.card.style.order = "";
      if (c.quest) continue;
      const hit = cache[c.key];
      const wl = isWl(c.name);
      const gain = hit && hit.v != null && c.shopPrice ? hit.v - c.shopPrice : null;
      const block = wl || gain == null ? null : priceDoubt(c.name, hit);
      if (hit && !hit.f?.length) learnHot(c.name, hit.v, hit.t, gain);
      const hotPick = !isPureWl && !wl && gain != null && gain >= HOT_MIN_GAIN && !!hotEntry(c.name) && !(prefs.hideHts && hit?.s === "hts");
      const ok = wl || hotPick || (!isPureWl && thr != null && gain != null && gain >= thr && !(prefs.hideHts && hit?.s === "hts"));
      if (!ok) {
        if (prefs.focusMode && hit) c.card?.classList.add("npt-dim");
        continue;
      }
      const hot = !wl && !block && gain >= PROFIT_HOT;
      c.el.classList.add("npt-deal-hl");
      if (wl) c.el.classList.add("npt-deal-wl");
      else if (hot) c.el.classList.add("npt-deal-hot");
      if ((wl || hot) && !alerted.has(c.key)) { alerted.add(c.key); beep = true; if (wl) beepWl = true; }
      if (seen.has(c.el)) continue;
      seen.add(c.el);
      deals.push({ c, hit, gain, wl, hot, hotPick, block, score: gain ?? -1e15 });
    }
    if (beep) { if (!suppressAlert) alertTone(beepWl); flashTitle(); }
    suppressAlert = false;
    deals.sort((x, y) => {
      if (y.wl !== x.wl) return y.wl - x.wl;
      if (x.wl && y.wl) {
        const hasX = x.gain != null, hasY = y.gain != null;
        if (hasX && hasY && y.score !== x.score) return y.score - x.score;
        return (wlRank.get(norm(x.c.name)) ?? 1e9) - (wlRank.get(norm(y.c.name)) ?? 1e9);
      }
      return (!!x.block - !!y.block) || (y.score - x.score);
    });
    if (prefs.focusMode) deals.forEach((d, i) => { if (d.c.card) d.c.card.style.order = String(-1000 + i); });
    topEl = deals.length ? deals[0].c.el : null;
    lastDeals = deals;
    if (onDeals) {
      const autoDeals = isPureWl
        ? deals.filter((d) => d.wl)
        : deferLowDeals
          ? deals.filter((d) => d.wl || (!d.block && d.gain != null && d.gain >= HOT_MIN_GAIN))
          : deals;
      try { onDeals(autoDeals); } catch {}
    }

    const autoOn = getAutoGrab();
    const box = ensureDealsBox();
    box.querySelector(".title").textContent = deals.length
      ? `搶貨清單：${deals.length} 件`
      : isPureWl ? "目前沒有白名單商品" : `目前沒有利潤 ≥ ${zh(thr ?? PROFIT_GOOD)} 的商品`;
    const mini = box.querySelector(".mini");
    mini.textContent = `▲ 搶貨清單 ${deals.length}${autoOn ? "" : " ⛔"}`;
    mini.classList.toggle("stopped", !autoOn);
    const stopBtn = box.querySelector(".stopbtn");
    stopBtn.textContent = autoOn ? "停止搶貨" : "恢復搶貨";
    stopBtn.classList.toggle("stopped", !autoOn);
    box.querySelector(".stop-notice").hidden = autoOn;
    box.querySelectorAll("input[name=npt-mode]").forEach((r) => { r.checked = prefs.mode === r.value; });
    const minInp = box.querySelector(".min-profit");
    if (document.activeElement !== minInp) minInp.value = prefs.customMin > 0 ? String(prefs.customMin) : "";
    box.querySelectorAll("input[data-pref]").forEach((inp) => { inp.checked = !!prefs[inp.dataset.pref]; });
    box.querySelector(".wlbtn").textContent = `白名單 ${whitelist.length}｜高價 ${Object.values(hotStore).filter((e) => !e.del).length}`;
    box.querySelector(".wlbox").hidden = !wlOpen;
    box.querySelector(".hk").hidden = !(deals.length && HOTKEY);

    const frag = document.createDocumentFragment();
    for (const d of deals) {
      const row = document.createElement("div");
      row.className = "row" + (d.wl ? " wl" : d.hot ? " hot" : "");
      const sale = { ets: "好賣", regular: "普通", hts: "難賣" }[d.hit?.s] || "";
      const q = encodeURIComponent(d.c.name);
      const priceLine = d.hit?.v != null
        ? `店 ${d.c.shopPrice.toLocaleString("en-US")} → 市 ${d.hit.v.toLocaleString("en-US")} <span class="gain">${d.gain >= 0 ? "+" : ""}${d.gain.toLocaleString("en-US")}</span>`
        : `店 ${d.c.shopPrice.toLocaleString("en-US")} ${d.hit ? "無行情" : "市價查詢中…"}`;
      row.innerHTML =
        `<div class="info"><div class="nmrow"><span class="nm"></span>${d.wl ? '<span class="wl-badge">白名單</span>' : d.hot ? '<span class="hot-badge">很可以買</span>' : ""}</div>` +
        `<div class="sub">${priceLine}</div>` +
        `<div class="meta">${d.block ? `<span class="npt-sale-txt hts">⚠ ${d.block}，不自動搶</span>` : ""}${sale ? `<span class="npt-sale-txt ${d.hit.s}">${sale}</span>` : ""}` +
        `<a href="https://itemdb.com.br/search?s=${q}" target="_blank" rel="noopener" title="在 itemdb 看行情和成交紀錄">🔗 查價</a>` +
        `<a href="/shops/wizard.phtml?string=${q}" target="_blank" rel="noopener" title="用商店精靈看玩家商店賣多少">🔗 商店精靈</a></div></div>` +
        `<button type="button" class="go">去買</button>`;
      row.querySelector(".nm").textContent = d.c.name;
      row.querySelector(".nm").title = d.c.name;
      row.querySelector(".go").onclick = () => openItem(d.c.el);
      frag.appendChild(row);
    }
    const wrap = box.querySelector(".rows-wrap");
    wrap.textContent = "";
    wrap.appendChild(frag);
  }

  if (IS_SHOP && HOTKEY) {
    document.addEventListener("keydown", (e) => {
      if (e.key.toLowerCase() !== HOTKEY || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      if (e.target.closest?.("input, textarea, select, [contenteditable]")) return;
      if (!topEl || !document.contains(topEl)) return;
      e.preventDefault();
      openItem(topEl);
    }, true);
  }

  let running = false, pendingRerun = false;
  async function run() {
    if (running) { pendingRerun = true; return; }
    const found = collect().filter((c) => c.name);
    if (!found.length) {
      if (IS_SHOP && /[?&]type=shop\b/.test(location.search)) dealsPanel([], loadCache(), false);
      return;
    }
    running = true;
    try {
      await work(found);
    } finally {
      running = false;
      if (pendingRerun) { pendingRerun = false; run(); }
    }
  }

  async function work(found) {
    const cells = found.map((c) => ({ ...c, key: c.name + "|" + (c.img || "") }));

    if (cells.filter((c) => /\?\?|[^\x00-\x7F]/.test(c.name)).length > cells.length / 2) {
      note('商品名稱不是英文，查不到行情。請把 Neopets 網站語言改成 <b>English</b>（網頁最下面的語言選單），再重新整理。');
      return;
    }

    const cache = loadCache();
    const now = Date.now();
    for (const k in cache) if (!cache[k] || now - cache[k].t > STALE_MAX_MS) delete cache[k];

    for (const c of cells) {
      const he = hotEntry(c.name);
      if (he && (!cache[c.key] || he.t > cache[c.key].t)) cache[c.key] = { v: he.v, r: null, s: null, sp: null, t: he.t };
    }

    const need = [];
    const seen = new Set();
    for (const c of cells) {
      const h = cache[c.key];
      const he = hotEntry(c.name);
      if (he && now - he.t < HOT_TTL) continue;
      if ((!h || h.s === undefined || now - Math.max(h.t, h.chk || 0) > CACHE_MS) && !seen.has(c.key)) { seen.add(c.key); need.push(c); }
    }

    paint(cells, cache);
    questSummary(cells, cache);
    dealsPanel(cells, cache, need.length > 0);

    if (IS_SHOP && prefs.mode === "wl") return;

    if (need.length) {
      const r = await lookup(need.map((c) => ({ name: c.name, img: c.img })));
      if (r.status === 401 || r.status === 403) {
        note('查不到行情：itemdb 需要先驗證。請先打開 <a href="https://itemdb.com.br" target="_blank" rel="noopener">itemdb.com.br</a> 一次，通過驗證後再重新整理這頁。');
        dealsPanel(cells, cache, false);
      } else if (r.status === 429) {
        note("itemdb 暫時限制查詢次數（查太頻繁），5 分鐘內先不查。");
        dealsPanel(cells, cache, false);
      } else if (r.status !== 200 || r.bad) {
        note(`查行情失敗（${r.bad ? "回傳的不是行情資料" : "狀態碼 " + (r.status || "連不上")}）。可以先打開 <a href="https://itemdb.com.br" target="_blank" rel="noopener">itemdb.com.br</a> 看看是否正常。`);
        dealsPanel(cells, cache, false);
      } else {
        const items = itemsOf(r.json);
        const byKey = new Map();
        const byName = new Map();
        for (const it of items) {
          const img = it.image?.id || (String(it.image?.url || it.image || "").match(/\/items\/([^/]+?)\.(gif|png|jpg)/i) || [])[1] || "";
          const val = { v: priceOf(it), r: it.rarity ?? null, s: it.saleStatus?.status ?? null, sp: it.saleStatus?.percent ?? null, t: now };
          const f = flagsOf(it);
          if (f.length) val.f = f;
          byKey.set(it.name + "|" + img, val);
          byName.set(it.name, [...(byName.get(it.name) || []), val]);
        }
        for (const c of need) {
          const named = byName.get(c.name) || [];
          const sameName = named.length && named.every((x) => x.v === named[0].v) ? named[0] : null;
          const got = byKey.get(c.key) || (sameName && { ...sameName, f: [...(sameName.f || []), "nameonly"] });
          cache[c.key] = got || (cache[c.key]?.v != null ? { ...cache[c.key], chk: now } : { v: null, r: null, s: null, sp: null, t: now });
        }
        saveCache(cache);
        paint(cells, cache);
        questSummary(cells, cache);
        dealsPanel(cells, cache, false);
      }
    }
  }

  let tries = 0;
  (function start() {
    if (/\/inventory\.phtml/.test(location.pathname) && tries++ < 6) { setTimeout(start, 500); return; }
    if (!collect().length && IS_SHOP && /[?&]type=shop\b/.test(location.search) && !document.querySelector(".npt-deals")) dealsPanel([], loadCache(), false);
    if (!collect().length && ++tries < 20) { setTimeout(start, 500); return; }
    run();

    const ours = (n) => n.nodeType !== 1 || n.matches(".npt-tag, .npt-sale, .npt-sale-txt, .npt-wrap, .npt-note, .npt-deals, #srw, #npt-blog-box") || n.closest(".npt-note, .npt-deals, #srw, #npt-blog-box");
    const obsTarget = IS_SHOP ? (document.querySelector('form[name="items_for_sale"]') || document.body) : document.body;
    shopObserver = new MutationObserver((muts) => {
      if (mutatingLive) return;
      if (!muts.some((m) => [...m.addedNodes].some((n) => !ours(n)))) return;
      clearTimeout(obsTimer); obsTimer = setTimeout(run, 600);
    });
    shopObserver.observe(obsTarget, { childList: true, subtree: true });

    if (!IS_SHOP) {
      document.addEventListener("click", (e) => {
        if (e.target.closest?.(".npt-tag, .npt-note, .npt-deals, #srw, #npt-blog-box")) return;
        clearTimeout(obsTimer); obsTimer = setTimeout(run, 800);
      }, true);
    }
  })();

  // ================= 補貨監視器 =================
  const COORD_KEY = "npt-global-coord-v1";
  const BLOCK_HOLD_MS = 10 * 60 * 1000;
  const readCoord = () => {
    try { return JSON.parse(localStorage.getItem(COORD_KEY) || "{}") || {}; } catch { return {}; }
  };
  const writeCoord = (patch) => {
    const next = Object.assign(readCoord(), patch);
    try { localStorage.setItem(COORD_KEY, JSON.stringify(next)); } catch {}
    return next;
  };
  const SHOP_OK = 'form[name="items_for_sale"], .soldOutMessage';
  const looksLikeChallenge = (d) => /just a moment|attention required|verify you are/i.test(d.title) ||
    !!d.querySelector('#challenge-form, #challenge-running, #cf-challenge-running, .cf-turnstile, iframe[src*="challenges.cloudflare.com"]');

  const SHOP_URL = IS_SHOP && /[?&]type=shop\b/.test(location.search);
  const WATCH = SHOP_URL && !!document.querySelector(SHOP_OK + ", .shop-item");
  if (SHOP_URL && !WATCH) {
    if (looksLikeChallenge(document)) writeCoord({ blockedAt: Date.now(), tabId: "page" });
    note("這頁不是正常的商店頁（可能是驗證、登入或錯誤頁），補貨監視器沒有啟動。處理完後請重新整理。");
  }
  if (WATCH) (function initWatcher() {
    const KEY_CFG = "srw-config-v4";
    const KEY_LOG = "srw-restock-log-v1";
    const BATTLE_KEY = "npt-battle-log-v1";
    const BATTLE_MAX = 20;
    const RELOAD_META_KEY = "npt-reload-meta";
    const shopId = (location.search.match(/obj_type=(\d+)/) || [, "default"])[1];
    const jget = (k, d) => { try { return JSON.parse(GM_getValue(k, "")) ?? d; } catch { return d; } };
    const jset = (k, v) => { try { GM_setValue(k, JSON.stringify(v)); } catch {} };
    const timing = {};

    const readBattles = () => {
      try { const a = JSON.parse(localStorage.getItem(BATTLE_KEY) || "[]"); return Array.isArray(a) ? a : []; } catch { return []; }
    };
    const upsertBattle = (id, patch) => {
      if (!id) return;
      try {
        const list = readBattles();
        const idx = list.findIndex((x) => x && x.id === id);
        if (idx >= 0) {
          Object.assign(list[idx], patch);
        } else {
          list.unshift(Object.assign({ id, at: Date.now() }, patch));
          if (list.length > BATTLE_MAX) list.length = BATTLE_MAX;
        }
        localStorage.setItem(BATTLE_KEY, JSON.stringify(list));
      } catch {}
    };
    const clearBattles = () => { try { localStorage.removeItem(BATTLE_KEY); } catch {} };

    let reloadMeta = null;
    try {
      const rm = JSON.parse(sessionStorage.getItem(RELOAD_META_KEY) || "null");
      if (rm && Date.now() - rm.t < 30000) reloadMeta = rm;
      sessionStorage.removeItem(RELOAD_META_KEY);
    } catch {}

    const cfg = Object.assign({
      minSec: 4, maxSec: 8, maxPerHour: 5, noHourCap: false, allowRegrab: true,
      autoOpen: true, autoYes: true, notify: true, running: true, smartPace: true,
    }, (() => {
      const v4 = jget(KEY_CFG, null);
      if (v4) return v4;
      const old = jget("srw-config-v3", {}) || {};
      delete old.minSec; delete old.maxSec;
      return old;
    })());
    cfg.minSec = Math.max(2, +cfg.minSec || 4);
    cfg.maxSec = Math.max(cfg.minSec, +cfg.maxSec || 8);
    const saveCfg = () => jset(KEY_CFG, cfg);
    let halted = false;
    getAutoGrab = () => !!cfg.autoOpen;

    const TAB_ID = shopId + "-" + Math.random().toString(36).slice(2, 8);
    const GLOBAL_MIN_GAP_MS = 2800;
    const OTHER_TAB_BLOCKED = ["其他分頁遇到驗證或限流，本頁一起停", "停止：其他分頁遇到驗證／403／429／登出，全分頁停手"];
    let bc = null;
    try {
      bc = new BroadcastChannel("npt-shop-coord-v1");
      bc.onmessage = (e) => {
        const msg = e.data;
        if (!msg || msg.tabId === TAB_ID) return;
        if (msg.type === "cooldown" && msg.until > Date.now() && !halted && cfg.running && !navigating) {
          const waitSec = Math.ceil((msg.until - Date.now()) / 1000);
          addLog(`其他分頁觸發限流冷卻，本頁同步退避 ${waitSec} 秒`);
          schedule(msg.until - Date.now() + 300 + Math.floor(Math.random() * 700));
        } else if (msg.type === "blocked" && !halted) {
          haltWatch(...OTHER_TAB_BLOCKED);
        } else if (msg.type === "rsban" && !halted) {
          haltWatch("其他分頁偵測到疑似 RS Ban，本頁同步停止", "停止：其他分頁抽查確認疑似 RS Ban，全分頁自動停手", "疑似 RS Ban");
        }
      };
    } catch {}
    window.addEventListener("storage", (e) => {
      if (e.key !== COORD_KEY || !e.newValue) return;
      try {
        const data = JSON.parse(e.newValue);
        if (!data || data.tabId === TAB_ID) return;
        if (data.blockedAt && Date.now() - data.blockedAt < BLOCK_HOLD_MS && !halted) {
          haltWatch(...OTHER_TAB_BLOCKED);
          return;
        }
        if (data.rsBanAt && Date.now() - data.rsBanAt < 600000 && !halted) {
          haltWatch("其他分頁偵測到疑似 RS Ban，本頁同步停止", "停止：其他分頁抽查確認疑似 RS Ban，全分頁自動停手", "疑似 RS Ban");
          return;
        }
        if (data.cooldownUntil > Date.now() && !halted && cfg.running && !navigating) {
          schedule(data.cooldownUntil - Date.now() + 300 + Math.floor(Math.random() * 700));
        }
      } catch {}
    });

    async function claimPollSlot() {
      const now = Date.now();
      const c = readCoord();
      if (c.cooldownUntil && now < c.cooldownUntil) {
        return { ok: false, waitMs: (c.cooldownUntil - now) + 250 + Math.floor(Math.random() * 600), reason: "cooldown" };
      }
      const earliest = Math.max((c.lastPollAt || 0) + GLOBAL_MIN_GAP_MS, c.inflightUntil || 0);
      if (now < earliest) {
        return { ok: false, waitMs: (earliest - now) + 150 + Math.floor(Math.random() * 450), reason: "gap" };
      }
      writeCoord({ lastPollAt: now, inflightUntil: now + 3500, tabId: TAB_ID });
      await sleep(25);
      if (readCoord().tabId !== TAB_ID) {
        return { ok: false, waitMs: 1100 + Math.floor(Math.random() * 900), reason: "race" };
      }
      try { bc?.postMessage({ type: "poll_start", tabId: TAB_ID, at: now }); } catch {}
      return { ok: true };
    }
    function releasePollSlot(cooldownMs = 0) {
      const now = Date.now();
      const c = readCoord();
      const until = cooldownMs > 0 ? Math.max(c.cooldownUntil || 0, now + cooldownMs) : (c.cooldownUntil || 0);
      writeCoord({ lastPollAt: now, inflightUntil: 0, cooldownUntil: until });
      if (cooldownMs > 0) {
        try { bc?.postMessage({ type: "cooldown", tabId: TAB_ID, until }); } catch {}
      }
    }

    const ALIVE_KEY = "srw-alive-" + shopId;
    const SINCE_KEY = "srw-since-" + shopId;
    let watchContinuousSince = Date.now(), prevAlive = 0;
    try {
      const lastAlive = +sessionStorage.getItem(ALIVE_KEY) || 0;
      prevAlive = lastAlive;
      const prevSince = +sessionStorage.getItem(SINCE_KEY) || 0;
      if (lastAlive && prevSince && Date.now() - lastAlive < 60000) watchContinuousSince = prevSince;
      sessionStorage.setItem(SINCE_KEY, String(watchContinuousSince));
      sessionStorage.setItem(ALIVE_KEY, String(Date.now()));
    } catch {}

    const RUN_KEY = "srw-run-since-" + shopId, REST_KEY = "srw-rest-until-" + shopId;
    const WORK_DUR_KEY = "srw-work-dur-" + shopId, REST_DUR_KEY = "srw-rest-dur-" + shopId;
    const randWorkMs = () => (42 + Math.floor(Math.random() * 16)) * 60000;
    const randRestMs = () => (6 + Math.floor(Math.random() * 8)) * 60000;
    let runSince = Date.now(), restUntil = 0;
    let workLimitMs = randWorkMs(), restDurMs = randRestMs();
    try {
      if (Date.now() - prevAlive < 60000 || +sessionStorage.getItem(REST_KEY) > Date.now()) {
        runSince = +sessionStorage.getItem(RUN_KEY) || runSince;
        restUntil = +sessionStorage.getItem(REST_KEY) || 0;
        workLimitMs = +sessionStorage.getItem(WORK_DUR_KEY) || workLimitMs;
        restDurMs = +sessionStorage.getItem(REST_DUR_KEY) || restDurMs;
      }
    } catch {}
    const saveRest = () => {
      try {
        sessionStorage.setItem(RUN_KEY, String(runSince));
        sessionStorage.setItem(REST_KEY, String(restUntil));
        sessionStorage.setItem(WORK_DUR_KEY, String(workLimitMs));
        sessionStorage.setItem(REST_DUR_KEY, String(restDurMs));
      } catch {}
    };
    saveRest();
    const resetRest = () => {
      runSince = Date.now();
      restUntil = 0;
      workLimitMs = randWorkMs();
      restDurMs = randRestMs();
      saveRest();
    };
    function restLeft() {
      const now = Date.now();
      if (restUntil) {
        if (now < restUntil) return restUntil - now;
        resetRest();
        addLog("休息結束，恢復盯貨");
        return 0;
      }
      if (now - runSince >= workLimitMs) {
        restUntil = now + restDurMs; saveRest();
        addLog(`已連續盯貨 ${Math.round(workLimitMs / 60000)} 分鐘，休息 ${Math.round(restDurMs / 60000)} 分鐘（按暫停再繼續可跳過）`);
        return restDurMs;
      }
      return 0;
    }

    const HOUR_KEY = "npt-grab-hour-v1";
    const hourGrabs = () => { const a = jget(HOUR_KEY, []); return Array.isArray(a) ? a.filter((t) => Date.now() - t < 3600000) : []; };
    const hourCap = () => Math.max(1, Math.floor(+cfg.maxPerHour || 5));
    const hourFull = () => !cfg.noHourCap && hourGrabs().length >= hourCap();
    let lastCapLog = 0;
    const capNotice = () => { const n = Date.now(); if (n - lastCapLog > 60000) { lastCapLog = n; addLog(`本小時已自動搶 ${hourGrabs().length} 件，達上限 ${hourCap()} 件，暫停自動搶（按 Q 可手動搶）`); } };
    let navigating = false;
    let usedLiveRefresh = false;
    let lastPendingKind = "profit";

    function parseShop(doc) {
      return [...doc.querySelectorAll(".shop-item")].map((el) => {
        const img = el.querySelector(".item-img");
        const name = (img && img.dataset.name) || (el.querySelector("b") || {}).textContent || "";
        const stockTxt = [...el.querySelectorAll(".item-stock")].map((p) => p.textContent).join(" ");
        const m = stockTxt.match(/(\d[\d,]*)\s+in stock/i);
        return {
          name: name.trim(), price: (img && img.dataset.price) || "", priceNum: num(img && img.dataset.price),
          img: imgIdOf(img && img.getAttribute("style")), stock: m ? parseInt(m[1].replace(/,/g, ""), 10) : 0,
        };
      }).filter((i) => i.name);
    }
    function desktopNotify(msg, title = "Neopets 補貨") {
      if (!cfg.notify || !("Notification" in window)) return;
      try {
        if (Notification.permission === "granted") new Notification(title, { body: msg });
        else if (Notification.permission === "default") Notification.requestPermission();
      } catch {}
    }

    const st = document.createElement("style");
    st.textContent = `
    #srw{position:fixed;right:10px;bottom:10px;z-index:99999;width:276px;font:12px/1.4 system-ui,sans-serif;color:#222;background:#fffdf5;border:2px solid #c0392b;border-radius:8px;box-shadow:0 2px 10px #0004}
    #srw *{box-sizing:border-box}
    #srw .h{display:flex;justify-content:space-between;align-items:center;padding:5px 8px;background:#c0392b;color:#fff;border-radius:5px 5px 0 0;font-weight:700;cursor:pointer}
    #srw .sum{font-size:11px;font-weight:500;opacity:.95;text-decoration:underline dotted;cursor:pointer}
    #srw .b{padding:7px 8px}
    #srw .row{display:flex;gap:5px;align-items:center;flex-wrap:wrap;margin:3px 0}
    #srw button{font:inherit;padding:2px 6px;border:1px solid #999;border-radius:4px;background:#fff;cursor:pointer}
    #srw button.on{background:#27ae60;color:#fff;border-color:#27ae60}
    #srw button.stopgrab{color:#c0392b;border-color:#c0392b;font-weight:700}
    #srw button.stopgrab.stopped{background:#c0392b;color:#fff;border-color:#c0392b}
    #srw button.blog{color:#1d4ed8;border-color:#1d4ed8;font-weight:700}
    #srw input[type=number]{width:44px}
    #srw .st{font-weight:700}
    #srw.halted{background:#ffe3e0;border-color:#e00;box-shadow:0 0 0 3px #e0000055,0 2px 10px #0004}
    #srw.halted .st{color:#c00}
    #srw .hit{background:#fde3e0;border:1px solid #c0392b;border-radius:4px;padding:4px 6px;margin:4px 0;font-weight:700}
    #srw .log{max-height:110px;overflow:auto;border-top:1px dashed #bbb;margin-top:4px;padding-top:3px;color:#555}
    #srw.min .b{display:none}
    .srw-on .npt-note{bottom:auto;top:80px}
    #npt-blog-box{position:fixed;right:12px;bottom:56px;z-index:100000;width:520px;max-width:calc(100vw - 24px);max-height:72vh;display:flex;flex-direction:column;
      font:12px/1.45 -apple-system,"PingFang TC","Microsoft JhengHei",sans-serif;color:#222;background:#fff;border:2px solid #1d4ed8;border-radius:10px;box-shadow:0 6px 24px rgba(0,0,0,.3);color-scheme:light}
    #npt-blog-box .bh{display:flex;justify-content:space-between;align-items:center;gap:6px;padding:7px 10px;background:#1d4ed8;color:#fff;border-radius:7px 7px 0 0;font-weight:700}
    #npt-blog-box .bh .bbtns{display:inline-flex;gap:5px}
    #npt-blog-box .bh button{font:700 11px sans-serif;padding:2px 7px;border:1px solid rgba(255,255,255,.6);border-radius:4px;background:rgba(255,255,255,.15);color:#fff;cursor:pointer}
    #npt-blog-box .bh button:hover{background:rgba(255,255,255,.3)}
    #npt-blog-box .blist{overflow:auto;padding:6px 10px;flex:1}
    #npt-blog-box .bitem{padding:6px 0;border-bottom:1px solid #e5e7eb}
    #npt-blog-box .bitem:last-child{border-bottom:0}
    #npt-blog-box .btop{display:flex;flex-wrap:wrap;align-items:center;gap:5px;font-weight:700}
    #npt-blog-box .bt{color:#666;font-weight:500;font-family:ui-monospace,Menlo,monospace;font-size:11px}
    #npt-blog-box .btag{padding:0 5px;border-radius:4px;font-size:11px;font-weight:700}
    #npt-blog-box .btag.ok{background:#dcfce7;color:#166534}
    #npt-blog-box .btag.fail{background:#fee2e2;color:#991b1b}
    #npt-blog-box .btag.warn{background:#fef3c7;color:#92400e}
    #npt-blog-box .btag.wl{background:#f3e8ff;color:#6b21a8}
    #npt-blog-box .btag.rld{background:#ffedd5;color:#9a3412}
    #npt-blog-box .btime{margin-top:2px;font-family:ui-monospace,Menlo,monospace;font-size:11.5px;color:#374151}
    #npt-blog-box .bslow{color:#b91c1c;font-weight:700}
    #npt-blog-box .braw{margin-top:2px;font-size:11px;color:#6b7280;word-break:break-word}`;
    document.head.appendChild(st);
    document.body.classList.add("srw-on");
    const box = document.createElement("div");
    box.id = "srw";
    box.innerHTML = `<div class="h"><span>🔴 補貨監視器</span><span class="sum" title="點擊清除此商店補貨計時紀錄">…</span></div>
    <div class="b">
      <div class="row"><span class="st">啟動中</span><span class="last"></span></div>
      <div class="hits"></div>
      <div class="row">
        <button class="tgl">暫停盯貨</button>
        <button class="stopgrab" title="停止自動打開購買視窗（背景仍持續盯貨與提醒，與左下角搶貨清單同步）">停止搶貨</button>
        <button class="yes">自動按 Yes</button>
        <button class="test">測試音</button>
        <button class="blog" title="展開最近 20 筆搶貨各階段毫秒戰報">戰報</button>
      </div>
      <div class="row">間隔 <input type="number" class="mn" min="2" max="60" step="0.5"> ~ <input type="number" class="mx" min="2" max="120" step="0.5"> 秒 <span title="常態分布平均間隔（最低 2 秒，附帶偶發自然停頓）">ⓘ</span></div>
      <div class="row">每小時最多搶 <input type="number" class="mh" min="1" max="99" step="1"> 件 <span class="hc"></span> <span title="所有自動搶（白名單補貨、利潤達標）合計，滿了就暫停自動搶；按 Q／去買的手動搶不受限">ⓘ</span></div>
      <div class="row">
        <button class="nocap" title="勾起來就不管每小時上限（10 分鐘最多 10 件的保險仍在）">不限每小時</button>
        <button class="regrab" title="剛搶過的同一件商品，3 分鐘內也可以再搶">同一件可再搶</button>
        <button class="smart" title="補貨後 2 分鐘微降速至 6~8 秒">智慧變速</button>
      </div>
      <div class="row wlinfo"></div>
      <div class="log"></div>
    </div>`;
    document.body.appendChild(box);
    const $ = (s) => box.querySelector(s);

    let blogBox = null;
    const fmtDur = (a, b, slowMs = 999999) => {
      if (!a || !b || b < a) return "–";
      const d = b - a;
      const s = d < 1000 ? `${d}ms` : `${(d / 1000).toFixed(2)}s`;
      return d >= slowMs ? `<span class="bslow">${s}</span>` : s;
    };
    const fmtDurTxt = (a, b) => (!a || !b || b < a ? "–" : (b - a) < 1000 ? `${b - a}ms` : `${((b - a) / 1000).toFixed(2)}s`);
    const battlePlainText = (list) => list.map((b) => {
      const tm = b.at ? new Date(b.at).toLocaleTimeString("en-GB") : "–";
      const startTs = b.detect || b.open || b.yes || b.ready;
      const endTs = b.resultAt || b.submit || b.ready || b.yes || b.open;
      const flags = [b.wl ? "白名單" : "", b.reloaded ? "重載" : "", b.auto === false ? "手動開窗" : "", b.shopId ? "#" + b.shopId : ""].filter(Boolean).join("/");
      const dur = `偵測→開窗 ${fmtDurTxt(b.detect, b.open)} | 開窗→Yes ${fmtDurTxt(b.open, b.yes)} | Yes→就緒 ${fmtDurTxt(b.yes, b.ready)} | 就緒→送出 ${fmtDurTxt(b.ready, b.submit)} | 送出→結果 ${fmtDurTxt(b.submit, b.resultAt)} | 共 ${fmtDurTxt(startTs, endTs)}`;
      return `[${tm}] ${b.outcome || "進行中"} ${b.name || "(未知)"} ${flags ? "(" + flags + ")" : ""}\n  ${dur}` + (b.raw ? `\n  回傳：${b.raw}` : "");
    }).join("\n");

    function renderBattleModal() {
      if (!blogBox) return;
      const list = readBattles();
      blogBox.querySelector(".btitle").textContent = `📊 搶貨戰報（最近 ${list.length} / ${BATTLE_MAX} 筆）`;
      const wrap = blogBox.querySelector(".blist");
      if (!list.length) {
        wrap.innerHTML = `<div style="padding:14px 4px;color:#666;text-align:center">尚無搶貨戰報紀錄。觸發搶貨或進議價頁後會自動寫入。</div>`;
        return;
      }
      wrap.innerHTML = list.map((b) => {
        const tm = b.at ? new Date(b.at).toLocaleTimeString("en-GB") : "–";
        const out = b.outcome || "紀錄中";
        const cls = /成交/.test(out) ? "ok" : /SOLD OUT|⛔|失敗|攔截/.test(out) ? "fail" : "warn";
        const startTs = b.detect || b.open || b.yes || b.ready;
        const endTs = b.resultAt || b.submit || b.ready || b.yes || b.open;
        const yesTag = b.yesAuto === false ? "(手)" : "";
        const subTag = b.submitAuto === false ? "(手)" : "";
        return `<div class="bitem">` +
          `<div class="btop">` +
          `<span class="bt">${esc(tm)}</span>` +
          `<span class="btag ${cls}">${esc(out)}</span>` +
          `<span>${esc(b.name || "(未記錄品名)")}</span>` +
          (b.wl ? `<span class="btag wl">白名單</span>` : "") +
          (b.reloaded ? `<span class="btag rld">整頁重載</span>` : "") +
          (b.shopId ? `<span class="bt">#${esc(b.shopId)}</span>` : "") +
          `</div>` +
          `<div class="btime">` +
          `偵→窗 ${fmtDur(b.detect, b.open, 800)}｜` +
          `窗→Yes${yesTag} ${fmtDur(b.open, b.yes, 600)}｜` +
          `Yes→就緒 ${fmtDur(b.yes, b.ready, 1500)}｜` +
          `就緒→送${subTag} ${fmtDur(b.ready, b.submit, 800)}｜` +
          `送→果 ${fmtDur(b.submit, b.resultAt, 1500)}｜` +
          `<b>共 ${fmtDur(startTs, endTs, 3500)}</b>` +
          `</div>` +
          (b.raw ? `<div class="braw">回傳：${esc(b.raw)}</div>` : "") +
          `</div>`;
      }).join("");
    }
    function toggleBattleModal() {
      if (blogBox && blogBox.isConnected) { blogBox.remove(); blogBox = null; return; }
      blogBox = document.createElement("div");
      blogBox.id = "npt-blog-box";
      blogBox.innerHTML =
        `<div class="bh"><span class="btitle"></span><span class="bbtns">` +
        `<button type="button" class="bref">重整</button>` +
        `<button type="button" class="bcopy">複製</button>` +
        `<button type="button" class="bclr">清空</button>` +
        `<button type="button" class="bcls">✕</button>` +
        `</span></div><div class="blist"></div>`;
      blogBox.querySelector(".bref").onclick = renderBattleModal;
      blogBox.querySelector(".bcopy").onclick = async () => {
        const btn = blogBox.querySelector(".bcopy");
        const txt = battlePlainText(readBattles()) || "（無紀錄）";
        try { await navigator.clipboard.writeText(txt); btn.textContent = "已複製✓"; } catch { btn.textContent = "複製失敗"; }
        setTimeout(() => { if (btn) btn.textContent = "複製"; }, 2000);
      };
      blogBox.querySelector(".bclr").onclick = () => {
        if (!confirm("確定要清空所有搶貨戰報紀錄嗎？")) return;
        clearBattles();
        renderBattleModal();
      };
      blogBox.querySelector(".bcls").onclick = () => { blogBox?.remove(); blogBox = null; };
      document.body.appendChild(blogBox);
      renderBattleModal();
    }

    $(".h").addEventListener("click", () => box.classList.toggle("min"));
    $(".sum").addEventListener("click", (e) => {
      e.stopPropagation();
      if (!confirm("要清除這間商店的補貨計時紀錄嗎？")) return;
      const all = jget(KEY_LOG, {});
      delete all[shopId];
      jset(KEY_LOG, all);
      restockTimes = [];
      lastRestockAt = 0;
      showSummary();
    });
    const setSt = (t, color) => { const e = $(".st"); e.textContent = t; e.style.color = color || ""; };
    const logLines = [];
    function addLog(t) {
      logLines.unshift(new Date().toLocaleTimeString("en-GB") + " " + t);
      logLines.length = Math.min(logLines.length, 30);
      $(".log").innerHTML = logLines.map((x) => `<div>${esc(x)}</div>`).join("");
    }
    function refreshButtons() {
      $(".tgl").textContent = navigating ? "繼續盯貨" : (cfg.running && !halted ? "暫停盯貨" : "繼續盯貨");
      const sg = $(".stopgrab");
      sg.textContent = cfg.autoOpen ? "停止搶貨" : "⛔ 已停止搶貨";
      sg.classList.toggle("stopped", !cfg.autoOpen);
      $(".yes").classList.toggle("on", cfg.autoYes);
      $(".nocap").classList.toggle("on", !!cfg.noHourCap);
      $(".regrab").classList.toggle("on", !!cfg.allowRegrab);
      $(".smart").classList.toggle("on", !!cfg.smartPace);
      if (document.activeElement !== $(".mn")) $(".mn").value = cfg.minSec;
      if (document.activeElement !== $(".mx")) $(".mx").value = cfg.maxSec;
      if (document.activeElement !== $(".mh")) $(".mh").value = hourCap();
      $(".hc").textContent = `（本小時已搶 ${hourGrabs().length}）`;
      $(".wlinfo").textContent = `白名單 ${whitelist.length} 項、高價名單 ${Object.values(hotStore).filter((e) => !e.del).length} 項（在左下角「搶貨清單」編輯）`;
    }
    setAutoGrab = (val) => {
      cfg.autoOpen = !!val;
      saveCfg();
      refreshButtons();
      updateWatchStatus();
      addLog(cfg.autoOpen ? "已恢復自動搶貨" : "已停止自動搶貨（僅提醒，按 Q 可手動搶）");
      if (cfg.autoOpen && lastDeals.length) { grabbed = false; skipLogged = false; failedGrab.clear(); onDeals(lastDeals); }
      syncStopUi();
    };
    refreshButtons();
    syncStopUi();
    setInterval(refreshButtons, 3000);
    $(".tgl").onclick = () => {
      if (navigating) { navigating = false; refreshButtons(); updateWatchStatus(); schedule(0); return; }
      if (halted) { resumeWatch("手動繼續"); return; }
      cfg.running = !cfg.running; saveCfg(); refreshButtons();
      if (cfg.running) { resetRest(); schedule(0); }
      else { cancelSchedule(); setSt("已暫停盯貨", "#888"); }
    };
    $(".stopgrab").onclick = () => setAutoGrab(!cfg.autoOpen);
    $(".yes").onclick = () => { cfg.autoYes = !cfg.autoYes; saveCfg(); refreshButtons(); };
    $(".nocap").onclick = () => { cfg.noHourCap = !cfg.noHourCap; saveCfg(); refreshButtons(); };
    $(".regrab").onclick = () => { cfg.allowRegrab = !cfg.allowRegrab; saveCfg(); refreshButtons(); };
    $(".smart").onclick = () => { cfg.smartPace = !cfg.smartPace; saveCfg(); refreshButtons(); };
    $(".test").onclick = () => { ding(2); desktopNotify("測試通知"); };
    $(".blog").onclick = toggleBattleModal;
    $(".mh").onchange = () => { cfg.maxPerHour = Math.max(1, Math.floor(+$(".mh").value || 5)); saveCfg(); refreshButtons(); };
    $(".mn").onchange = $(".mx").onchange = () => {
      cfg.minSec = Math.max(2, +$(".mn").value || 4);
      cfg.maxSec = Math.max(cfg.minSec, +$(".mx").value || 8);
      saveCfg(); refreshButtons();
    };

    let restockTimes = jget(KEY_LOG, {})[shopId] || [];
    let lastRestockAt = restockTimes.length ? restockTimes[restockTimes.length - 1] : 0;

    function recordRestock() {
      const all = jget(KEY_LOG, {});
      const arr = all[shopId] || [];
      const now = Date.now();
      if (arr.length && now - arr[arr.length - 1] < 45000) return;
      arr.push(now);
      restockTimes = arr.slice(-40);
      all[shopId] = restockTimes;
      jset(KEY_LOG, all);
    }
    function showSummary() {
      const arr = restockTimes;
      const sumEl = $(".sum");
      if (!arr.length) { sumEl.textContent = "尚無紀錄"; return; }
      const lastSec = Math.max(0, Math.floor((Date.now() - arr[arr.length - 1]) / 1000));
      const ago = lastSec < 3600
        ? `距上次 ${Math.floor(lastSec / 60)}分${String(lastSec % 60).padStart(2, "0")}秒`
        : `距上次 ${Math.floor(lastSec / 3600)}小時${Math.floor((lastSec % 3600) / 60)}分`;
      const gaps = [];
      for (let i = 1; i < arr.length; i++) {
        const g = arr[i] - arr[i - 1];
        if (g < 45000) continue;
        if (arr[i - 1] >= watchContinuousSince || g <= 90 * 60000) gaps.push(g);
      }
      if (!gaps.length) { sumEl.textContent = `${ago} (等下次補貨)`; return; }
      gaps.sort((a, b) => a - b);
      const mid = Math.floor(gaps.length / 2);
      const medMs = gaps.length % 2 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
      sumEl.textContent = `${ago}｜約 ${(medMs / 60000).toFixed(1)} 分/次 (${gaps.length})`;
    }
    showSummary();
    setInterval(showSummary, 1000);

    const popupEl = () => document.getElementById("confirmPurchasePopup");
    const popupShown = (p) => !!p && getComputedStyle(p).display !== "none";
    function readyYesButton() {
      const pop = popupEl();
      if (pop && !popupShown(pop)) return null;
      const btn = document.getElementById("confirm-link");
      if (!btn || btn.disabled || btn.hasAttribute("disabled") || btn.getAttribute("aria-disabled") === "true" || btn.classList.contains("disabled")) return null;
      const tok = (pop || document.body).querySelector('input[name="cf-turnstile-response"]');
      if (tok && !tok.value) return null;
      return btn;
    }
    function popupShowsOther(name) {
      const text = popupEl()?.textContent || "";
      const shown = [...document.querySelectorAll(".shop-item .item-img")]
        .map((e) => (e.dataset.name || "").trim())
        .filter((n) => n && text.includes(n))
        .sort((a, b) => b.length - a.length)[0];
      return !!shown && !!name && shown !== name;
    }
    let confirmJob = null;
    const stopAutoConfirm = () => { if (confirmJob) { confirmJob.stop(); confirmJob = null; } };
    function autoConfirm(name) {
      stopAutoConfirm();
      let cancelled = false, waiting = false;
      const stop = () => { cancelled = true; obs.disconnect(); clearTimeout(to); };
      const check = async () => {
        if (cancelled || waiting || !readyYesButton()) return;
        waiting = true;
        await humanDelay(110, 240);
        waiting = false;
        const btn = readyYesButton();
        if (cancelled || halted || !cfg.autoYes || !btn || popupShowsOther(name)) return;
        stop();
        const yesAt = Date.now();
        timing.yes = yesAt;
        timing.yesAuto = true;
        btn.click();
        addLog("驗證已通過，自動按 Yes");
        try { sessionStorage.setItem("npt-timing", JSON.stringify(timing)); } catch {}
        upsertBattle(timing.id, { yes: yesAt, yesAuto: true, outcome: "已按Yes→跳轉議價" });
      };
      const obs = new MutationObserver(check);
      const to = setTimeout(() => {
        stop();
        setSt("驗證沒自動通過，請手動處理", "#c0392b");
        addLog("等驗證超過 60 秒，已放棄自動按 Yes");
        if (timing.id && !timing.yes) upsertBattle(timing.id, { resultAt: Date.now(), outcome: "等Yes驗證逾時(60s)" });
      }, 60000);
      confirmJob = { stop, check };
      obs.observe(popupEl() || document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "aria-disabled", "class", "value"] });
      check();
    }
    document.addEventListener("pointerdown", (e) => {
      const card = e.target.closest?.(".shop-item");
      if (!card) return;
      stopAutoConfirm();
      // 改點別件：之後的手動 Yes 不可以寫進上一筆戰報
      const picked = (card.querySelector(".item-img")?.dataset.name || card.querySelector(".item-name")?.textContent || "").trim();
      if (picked !== timing.name) timing.id = null;
    }, true);
    document.addEventListener("click", (e) => {
      const btn = e.target.closest?.("#confirm-link");
      if (!btn || readyYesButton() !== btn) return;
      stopAutoConfirm();   // 已經按下去了，就不要再替你按一次
      if (!timing.id || timing.yes) return;
      const yesAt = Date.now();
      timing.yes = yesAt;
      timing.yesAuto = false;
      try { sessionStorage.setItem("npt-timing", JSON.stringify(timing)); } catch {}
      upsertBattle(timing.id, { yes: yesAt, yesAuto: false, outcome: "手動Yes→跳轉議價" });
    }, true);

    const NAV_WAIT_MS = 15000;   // 按 Yes 後最多等這麼久讓議價頁出來
    let popupWatchStop = null;
    const stopPopupWatch = () => { if (popupWatchStop) { popupWatchStop(); popupWatchStop = null; } };
    afterOpen = (el, isAuto = false) => {
      const nowOpen = Date.now();
      const fromReload = reloadMeta && nowOpen - reloadMeta.t < 30000 ? reloadMeta : null;
      reloadMeta = null;
      const itemName = (el.dataset.name || el.closest(".shop-item")?.querySelector(".item-name")?.textContent || "").trim();
      const battleId = fromReload?.id || (nowOpen + "-" + Math.random().toString(36).slice(2, 6));
      const detTs = fromReload?.detect || (nowOpen - (timing.detect || 0) <= 60000 ? timing.detect : null);

      timing.id = battleId;
      timing.shopId = shopId;
      timing.name = itemName;
      timing.wl = isWl(itemName);
      timing.auto = !!isAuto;
      timing.reloaded = !!fromReload?.reloaded;
      timing.detect = detTs;
      timing.open = nowOpen;
      delete timing.yes;
      delete timing.yesAuto;
      delete timing.ready;
      delete timing.submit;
      delete timing.submitAuto;
      delete timing.resultAt;
      try { sessionStorage.setItem("npt-timing", JSON.stringify(timing)); } catch {}

      navigating = true;
      const liveAtOpen = usedLiveRefresh;
      usedLiveRefresh = false;
      cancelSchedule();
      refreshButtons();
      const willConfirm = cfg.autoYes && !halted;
      setSt(willConfirm ? "已打開購買視窗：完成驗證後自動按 Yes" : "已打開購買視窗：請自己確認", "#c0392b");
      box.classList.add("min");
      stopAutoConfirm();
      if (willConfirm) autoConfirm(itemName);

      const snap = {
        at: detTs || nowOpen, shopId, name: itemName, wl: timing.wl, auto: !!isAuto,
        reloaded: timing.reloaded, detect: detTs, open: nowOpen,
        outcome: willConfirm ? "已開窗→等自動Yes" : "已開窗→等手動Yes",
      };
      setTimeout(() => upsertBattle(battleId, snap), 0);

      stopPopupWatch();
      const t0 = Date.now();
      let popupEverVisible = popupShown(popupEl());
      let waitingNav = false;
      popupWatchStop = bgTimer.every(100, () => {
        const pop = popupEl();
        const visible = popupShown(pop);
        if (visible) popupEverVisible = true;
        else if (popupEverVisible) stopAutoConfirm();
        if (visible && confirmJob) confirmJob.check();
        const elapsed = Date.now() - t0;
        if (isAuto && liveAtOpen && !popupEverVisible && elapsed >= 300 && !halted) {
          stopPopupWatch();
          addLog("局部更新後點擊未跳出視窗，改為整頁重載");
          upsertBattle(battleId, { reloaded: true, outcome: "局部更新失效→整頁重載" });
          reloadFor(lastPendingKind || "profit", "局部更新點擊無效，改為整頁重載…", { id: battleId, detect: detTs || nowOpen });
          return;
        }
        if (elapsed < 1500) return;
        if (!visible) {
          // 按過 Yes：視窗收起來代表正在跳到議價頁，這段時間維持「跳轉中」
          if (timing.yes && Date.now() - timing.yes < NAV_WAIT_MS) {
            expectedAt = 0;      // 不讓計時器看門狗把這段等待當成當掉
            if (!waitingNav) { waitingNav = true; setSt("已按 Yes，等議價頁載入…", "#c0392b"); }
            return;
          }
          stopPopupWatch();
          if (pop) stopAutoConfirm();
          upsertBattle(battleId, {
            resultAt: Date.now(),
            outcome: timing.yes ? "已按Yes但未跳轉" : "視窗關閉/售罄未跳頁",
          });
          grabbed = false;
          if (isAuto && lastGrabName) failedGrab.add(norm(lastGrabName));
          lastGrabName = null;
          if (navigating) {
            navigating = false;
            refreshButtons();
            updateWatchStatus();
            if (halted) setSt("⛔ 仍在停手中（按「繼續盯貨」恢復）", "#c00");
            else addLog("購買視窗已關閉，恢復盯貨");
            schedule(0);
          }
        }
      });
    };

    const LAST_GRAB = "npt-last-grab", GRABBED = "npt-grabbed";
    const grabbedMap = () => { try { return JSON.parse(sessionStorage.getItem(GRABBED) || "{}"); } catch { return {}; } };
    const recentlyGrabbed = (name) => { if (cfg.allowRegrab) return false; const t = grabbedMap()[norm(name)]; return !!t && Date.now() - t < 180000; };
    const markGrab = (name) => {
      const m = grabbedMap(); m[norm(name)] = Date.now();
      try { sessionStorage.setItem(GRABBED, JSON.stringify(m)); sessionStorage.setItem(LAST_GRAB, String(Date.now())); } catch {}
    };
    let grabbed = false, skipLogged = false;
    let lastGrabName = null;
    const failedGrab = new Set();
    const GRAB_TIMES = "npt-grab-times";
    const recentGrabs = () => { try { return JSON.parse(sessionStorage.getItem(GRAB_TIMES) || "[]").filter((t) => Date.now() - t < 600000); } catch { return []; } };

    async function grab(el, name, why, priority = false) {
      if (halted || !cfg.autoOpen || !el || !el.isConnected) return;
      if (hourFull()) { capNotice(); return; }
      grabbed = true;
      setSt(`準備搶購：${name}…`, "#c0392b");
      await humanDelay(priority ? 130 : 220, priority ? 270 : 420);
      if (!cfg.autoOpen || !cfg.running || halted || navigating || !el.isConnected) {
        grabbed = false;
        updateWatchStatus();
        return;
      }
      if (hourFull()) { grabbed = false; capNotice(); return; }
      markGrab(name);
      { const a = hourGrabs(); a.push(Date.now()); jset(HOUR_KEY, a); refreshButtons(); }
      try {
        const a = recentGrabs(); a.push(Date.now()); sessionStorage.setItem(GRAB_TIMES, JSON.stringify(a));
        sessionStorage.setItem("npt-shop-url", location.href);
      } catch {}
      addLog(`自動搶：${name}（${why}）`);
      lastGrabName = name;
      openItem(el, true);
    }

    onDeals = (deals) => {
      if (halted || grabbed || navigating || !deals.length) return;
      const trusted = deals.filter((d) => !d.block);
      const avail = trusted.filter((d) => !recentlyGrabbed(d.c.name) && !failedGrab.has(norm(d.c.name)));
      if (!avail.length) {
        if (trusted.length && !skipLogged) { skipLogged = true; addLog("達標商品剛搶過，這次不重複搶（按 Q 可手動搶）"); }
        return;
      }
      const restock = pendingKind !== null;
      const target = avail[0];
      if (!target) return;
      const needAlert = pendingKind !== "wl" && !(target.wl || target.hot);
      if (prefs.mode === "manual") {
        if (restock && needAlert) { grabbed = true; alertTone(false); flashTitle("有利潤商品 " + target.c.name); desktopNotify(`${target.c.name} 利潤 ${(target.gain ?? 0).toLocaleString("en-US")}`); addLog("手動模式：有達標商品，按 Q 搶第一順位"); }
        return;
      }
      if (!cfg.autoOpen) return;
      if (hourFull()) { capNotice(); return; }
      if (recentGrabs().length >= 10) { addLog("10 分鐘內已自動搶 10 件，達上限，不再自動搶"); grabbed = true; return; }
      if (needAlert) { alertTone(false); desktopNotify(`${target.c.name} 利潤 ${(target.gain ?? 0).toLocaleString("en-US")}`); }
      $(".hits").innerHTML = `<div class="hit">${target.wl ? "白名單" : "利潤 " + (target.gain ?? 0).toLocaleString("en-US")}：${esc(target.c.name)}</div>`;
      const isPriority = !!(target.wl || target.hot || (target.gain != null && target.gain >= PROFIT_HOT));
      grab(target.c.el, target.c.name, target.wl ? "白名單" : "利潤 " + (target.gain ?? 0).toLocaleString("en-US"), isPriority);
    };

    function hitAlert(hits, initial, fresh) {
      const cNow = loadCache();
      const sortedHits = [...hits].sort((a, b) => {
        const va = (cNow[a.name + "|" + (a.img || "")] || cNow[a.name + "|"])?.v ?? 0;
        const vb = (cNow[b.name + "|" + (b.img || "")] || cNow[b.name + "|"])?.v ?? 0;
        return vb - va;
      });
      $(".hits").innerHTML = sortedHits.map((h) => `<div class="hit">${initial ? "目前有貨" : "補貨"}：${esc(h.name)} ×${h.stock}（${esc(h.price)} NP）</div>`).join("");
      const msg = sortedHits.map((h) => `${h.name} ×${h.stock}`).join("、");
      addLog("命中 " + msg);
      if (initial) return;
      const doAlert = () => { alertTone(true); flashTitle("補貨 " + sortedHits[0].name); desktopNotify(msg); };
      if (navigating) { doAlert(); return; }
      if (prefs.mode === "manual") {
        if (fresh) { suppressAlert = true; run(); doAlert(); setSt("補貨了，按 Q 搶第一順位", "#c0392b"); }
        else { desktopNotify(msg); reloadFor("wl", "補貨了，重新載入頁面…按 Q 搶第一順位"); }
        return;
      }
      if (!cfg.autoOpen) {
        if (fresh) { suppressAlert = true; run(); }
        doAlert();
        return;
      }
      if (fresh) {
        pendingKind = "wl"; lastPendingKind = "wl"; grabbed = false; skipLogged = false; failedGrab.clear();
        suppressAlert = true;
        run();
        doAlert();
        return;
      }
      doAlert();
      reloadFor("wl", "補貨了，重新載入頁面以依利潤排序…");
    }

    function reloadFor(k, text, meta = null) {
      navigating = true;
      cancelSchedule();
      flushCache();
      try {
        sessionStorage.setItem(PENDING_KEY, JSON.stringify({ n: "", t: Date.now(), k }));
        sessionStorage.setItem(RELOAD_META_KEY, JSON.stringify({
          id: meta?.id || null,
          detect: meta?.detect || timing.detect || Date.now(),
          reloaded: true,
          t: Date.now(),
        }));
      } catch {}
      setSt(text, "#c0392b");
      location.reload();
    }

    function refreshLive(doc) {
      try {
        const liveForm = document.querySelector('form[name="items_for_sale"]');
        const newForm = doc.querySelector('form[name="items_for_sale"]');
        if (!liveForm || !newForm || !newForm.querySelector(".shop-item")) return false;
        mutatingLive = true;
        clearTimeout(obsTimer);
        liveForm.innerHTML = newForm.innerHTML;
        if (shopObserver) shopObserver.takeRecords();
        mutatingLive = false;
        usedLiveRefresh = true;
        return true;
      } catch {
        mutatingLive = false;
        return false;
      }
    }

    function mayQualify(changed, hotOnly = false) {
      const cache = loadCache();
      const thr = activeMinProfit();
      return changed.some((it) => {
        const he = hotEntry(it.name);
        if (he && it.priceNum && he.v - it.priceNum >= HOT_MIN_GAIN) return true;
        if (hotOnly) return false;
        const h = cache[it.name + "|" + (it.img || "")] || cache[it.name + "|"];
        if (!h) return true;
        if (Date.now() - h.t > CACHE_MS) return true;
        if (h.v == null || !it.priceNum) return false;
        if (prefs.hideHts && h.s === "hts") return false;
        return thr != null && h.v - it.priceNum >= thr;
      });
    }
    function handleRestock(changed, hits, doc) {
      if (navigating) return;
      const wantProfit = prefs.mode === "wl" ? false : mayQualify(changed, false);
      if (!hits.length && !wantProfit) { if (prefs.mode !== "wl") addLog("補貨：已存行情都沒達標，不處理"); return; }
      const fresh = refreshLive(doc);
      if (hits.length) { hitAlert(hits, false, fresh); return; }
      if (fresh) {
        pendingKind = "profit"; lastPendingKind = "profit"; grabbed = false; skipLogged = false; failedGrab.clear();
        setSt("補貨了，用最新行情判斷…", "#c0392b");
        run();
      } else reloadFor("profit", "補貨了，重新載入檢查利潤商品…");
    }

    function updateWatchStatus() {
      if (navigating || !cfg.running || halted) return;
      const now = Date.now();
      const suffix = cfg.autoOpen ? "" : " (已停止搶貨)";
      if (cfg.smartPace && lastRestockAt && now - lastRestockAt < 120000) setSt("補貨後微降速 (6~8秒)" + suffix, "#2980b9");
      else setSt("盯貨中" + suffix, cfg.autoOpen ? "#27ae60" : "#c0392b");
    }

    const RS_BAN_EMPTY_MS = 45 * 60000;
    const RS_BAN_MIN_POLLS = 120;
    const CANARY_SHOP_IDS = ["7", "4", "30", "42"];
    let activeEmptyMs = 0, emptyPollCount = 0, lastEmptyCheckAt = 0, canaryRunning = false;

    function resetEmptyStreak(stockSeen = false) {
      activeEmptyMs = 0;
      emptyPollCount = 0;
      lastEmptyCheckAt = 0;
      if (stockSeen) writeCoord({ lastStockAt: Date.now(), rsBanAt: 0 });
    }

    async function runRsBanCanary() {
      if (canaryRunning || halted || navigating || !cfg.running) return;
      canaryRunning = true;
      const targets = CANARY_SHOP_IDS.filter((id) => id !== shopId).slice(0, 2);
      addLog(`連續空倉已滿 ${Math.round(activeEmptyMs / 60000)} 分鐘，抽查常駐商店確認是否 RS Ban…`);
      let validChecks = 0, emptyChecks = 0, stockFound = false;
      try {
        for (let i = 0; i < targets.length; i++) {
          if (i > 0) await humanDelay(900, 1500);
          const ac = new AbortController();
          const t = setTimeout(() => ac.abort(), 10000);
          try {
            const r = await fetch(`/objects.phtml?type=shop&obj_type=${targets[i]}`, {
              credentials: "include", cache: "no-store", signal: ac.signal,
            });
            const h = await r.text();
            const d = new DOMParser().parseFromString(h, "text/html");
            const kind = pageKind(r, h, d);
            if (kind === "shop") {
              validChecks++;
              const cnt = parseShop(d).length;
              if (cnt > 0) { stockFound = true; break; }
              emptyChecks++;
            } else if (kind !== "server" && kind !== "unknown") {
              blockAll(kind, r.status);
              return;
            }
          } catch {} finally {
            clearTimeout(t);
          }
        }
      } finally {
        canaryRunning = false;
      }

      if (stockFound) {
        resetEmptyStreak(true);
        addLog("抽查常駐商店仍有貨，排除 RS Ban，繼續等待本店補貨");
        return;
      }
      if (validChecks >= 2 && emptyChecks >= 2) {
        writeCoord({ rsBanAt: Date.now() });
        try { bc?.postMessage({ type: "rsban", tabId: TAB_ID, at: Date.now() }); } catch {}
        haltWatch(
          "疑似觸發 RS Ban（抽查常駐商店皆空倉），已自動停止",
          "停止：連續空倉 45 分鐘且抽查其他常駐商店皆售罄，疑似 RS Ban",
          "疑似 RS Ban"
        );
      } else {
        activeEmptyMs = Math.max(0, activeEmptyMs - 10 * 60000);
      }
    }

    function trackEmptyPoll() {
      const now = Date.now();
      const globalLastStock = readCoord().lastStockAt || 0;
      if (globalLastStock && now - globalLastStock < RS_BAN_EMPTY_MS) {
        activeEmptyMs = 0;
        emptyPollCount = 0;
        lastEmptyCheckAt = now;
        return;
      }
      if (lastEmptyCheckAt && now - lastEmptyCheckAt < 45000) {
        activeEmptyMs += (now - lastEmptyCheckAt);
      }
      lastEmptyCheckAt = now;
      emptyPollCount++;
      if (activeEmptyMs >= RS_BAN_EMPTY_MS && emptyPollCount >= RS_BAN_MIN_POLLS && !canaryRunning && !navigating) {
        runRsBanCanary();
      }
    }

    let prev = null, polling = false, failStreak = 0, backoffMs = 0, deferMs = 0;
    const myUser = () => (document.querySelector('a[href*="userlookup.phtml?user="]')?.getAttribute("href") || "").split("user=")[1] || "";
    const userOf = (d) => (d.querySelector('a[href*="userlookup.phtml?user="]')?.getAttribute("href") || "").split("user=")[1] || "";
    let curUser = myUser();
    function haltWatch(msg, logMsg, title = "盯貨停止") {
      const first = !halted;
      halted = true;
      cancelSchedule();
      stopAutoConfirm();
      box.classList.add("halted");
      setSt("⛔ " + msg + "（處理完後請按「繼續盯貨」）", "#c00");
      refreshButtons();
      if (first) {
        addLog(logMsg);
        alertTone(false);
        flashTitle(title);
        desktopNotify(msg, "Neopets " + title);
      }
    }
    const PAGE_MSG = { challenge: "網站要求驗證", denied: "網站拒絕存取（403）", throttled: "網站限流（429）", login: "帳號似乎已登出，請重新登入", unknown: "抓到看不懂的頁面" };
    function pageKind(res, html, doc) {
      if (res.headers.get("cf-mitigated") === "challenge") return "challenge";
      if (res.status === 403) return "denied";
      if (res.status === 429) return "throttled";
      if (!res.ok) return "server";
      if (doc.querySelector(SHOP_OK)) return "shop";
      if (res.url.includes("login") || html.includes("login.phtml")) return "login";
      return looksLikeChallenge(doc) ? "challenge" : "unknown";
    }
    function blockAll(kind, status) {
      writeCoord({ blockedAt: Date.now(), tabId: TAB_ID });
      try { bc?.postMessage({ type: "blocked", tabId: TAB_ID }); } catch {}
      haltWatch(PAGE_MSG[kind], `停止：${PAGE_MSG[kind]}（HTTP ${status}），全分頁停手`);
    }
    function resumeWatch(why) {
      if (!halted) return;
      halted = false;
      prev = null;
      resetEmptyStreak(false);
      writeCoord({ rsBanAt: 0, blockedAt: 0 });
      failStreak = 0; backoffMs = 0; deferMs = 0; resetRest();
      box.classList.remove("halted");
      addLog("恢復盯貨：" + why);
      refreshButtons(); updateWatchStatus(); schedule(0);
    }
    const BACKOFF_STEPS = [15000, 30000, 60000];

    async function poll() {
      if (polling || navigating || !cfg.running || halted) return;
      polling = true;
      let slotClaimed = false;
      const ac = new AbortController();
      const abortTimer = setTimeout(() => ac.abort(), 10000);
      try {
        const slot = await claimPollSlot();
        if (!slot.ok) {
          deferMs = slot.waitMs;
          if (slot.reason === "cooldown") {
            setSt(`其他分頁限流冷卻中，${Math.ceil(deferMs / 1000)} 秒後檢查`, "#e67e22");
          }
          return;
        }
        slotClaimed = true;
        if (halted) { releasePollSlot(0); return; }
        const res = await fetch(location.href, { credentials: "include", cache: "no-store", signal: ac.signal });
        const html = await res.text();
        try { sessionStorage.setItem(ALIVE_KEY, String(Date.now())); } catch {}
        if (halted) { releasePollSlot(0); return; }

        if (res.ok && !res.headers.get("cf-mitigated") && prev && prev.size === 0 && !html.includes("shop-item") && html.includes("soldOutMessage")) {
          releasePollSlot(0);
          slotClaimed = false;
          failStreak = 0;
          trackEmptyPoll();
          $(".last").textContent = "上次檢查 " + new Date().toLocaleTimeString("en-GB");
          updateWatchStatus();
          return;
        }
        const doc = new DOMParser().parseFromString(html, "text/html");
        const items = parseShop(doc);
        const kind = pageKind(res, html, doc);

        if (kind === "server") {
          failStreak++;
          if (failStreak <= BACKOFF_STEPS.length) {
            backoffMs = BACKOFF_STEPS[failStreak - 1];
            releasePollSlot(backoffMs);
            slotClaimed = false;
            const sec = backoffMs / 1000;
            setSt(`異常（HTTP ${res.status}），${sec} 秒後重試（${failStreak}/${BACKOFF_STEPS.length}）`, "#e67e22");
            addLog(`伺服器錯誤（HTTP ${res.status}），退避 ${sec} 秒`);
            return;
          }
          releasePollSlot(60000);
          slotClaimed = false;
          haltWatch("連續異常 HTTP " + res.status, "停止：連續 3 次退避仍失敗，請手動打開商店頁檢查");
          return;
        }
        if (kind !== "shop") {
          releasePollSlot(60000);
          slotClaimed = false;
          if (kind === "unknown") haltWatch(PAGE_MSG.unknown, `停止：抓到看不懂的頁面（HTTP ${res.status}），請打開商店頁檢查`);
          else blockAll(kind, res.status);
          return;
        }

        releasePollSlot(0);
        slotClaimed = false;
        failStreak = 0;

        if (items.length > 0) resetEmptyStreak(true);
        else trackEmptyPoll();

        const u = userOf(doc);
        if (u && curUser && u !== curUser) {
          addLog(`偵測到帳號切換：${curUser} → ${u}，重新開始盯貨`);
          curUser = u; prev = null; lastRestockAt = 0; resetEmptyStreak(false); resetRest();
          alertTone(false); flashTitle("帳號已切換");
        } else if (u && !curUser) curUser = u;
        const cur = new Map(items.map((i) => [norm(i.name), i]));
        if (prev === null) {
          const have = items.filter((i) => wlSet.has(norm(i.name)) && i.stock > 0);
          addLog(items.length ? `開始盯貨：${items.length} 件商品，白名單現貨 ${have.length}` : "開始盯貨：目前售罄，等補貨");
          if (have.length) hitAlert(have, true);
        } else {
          if (prev.size > 0 && cur.size === 0) {
            addLog("全店清倉了，等下一波補貨");
            if (!navigating) { alertTone(false); flashTitle("全店清倉"); desktopNotify("全店清倉了，準備等下一波補貨"); }
          }
          const changed = [];
          for (const [k, it] of cur) {
            const old = prev.get(k);
            if (!old || it.stock > old.stock) changed.push(it);
          }
          if (changed.length) {
            timing.detect = Date.now();
            lastRestockAt = Date.now();
            recordRestock(); showSummary();
            addLog(`補貨偵測：${changed.length} 項變動`);
            const hits = changed.filter((i) => wlSet.has(norm(i.name)));
            handleRestock(changed, hits, doc);
          }
        }
        prev = cur;
        $(".last").textContent = "上次檢查 " + new Date().toLocaleTimeString("en-GB");
        updateWatchStatus();
      } catch (e) {
        const isTimeout = e && e.name === "AbortError";
        failStreak++;
        backoffMs = BACKOFF_STEPS[Math.min(failStreak, BACKOFF_STEPS.length) - 1];
        if (slotClaimed) releasePollSlot(backoffMs);
        const sec = backoffMs / 1000;
        setSt(isTimeout ? `連線逾時，${sec} 秒後重試` : `抓取失敗，${sec} 秒後重試`, "#e67e22");
        addLog((isTimeout ? "錯誤：請求超過 10 秒逾時，已自動中斷" : "錯誤：" + (e && e.message)) + `，退避 ${sec} 秒`);
      } finally {
        clearTimeout(abortTimer);
        polling = false;
      }
    }

    function bellRandom(minVal, maxVal) {
      const u = (Math.random() + Math.random() + Math.random()) / 3;
      return minVal + u * (maxVal - minVal);
    }

    function nextIntervalMs() {
      const now = Date.now();
      const inSmartSlowdown = cfg.smartPace && lastRestockAt && (now - lastRestockAt < 120000);
      if (inSmartSlowdown) {
        const slowMin = Math.max(cfg.minSec, 6);
        const slowMax = Math.max(cfg.maxSec, slowMin + 2, 8);
        const wait = bellRandom(slowMin, slowMax) * 1000;
        const remain = 120000 - (now - lastRestockAt);
        return Math.min(wait, Math.max(2000, remain + 200));
      }
      let sec = bellRandom(cfg.minSec, cfg.maxSec);
      if (Math.random() < 0.025) {
        const pauseSec = 6 + Math.random() * 8;
        sec += pauseSec;
        addLog(`模擬自然停頓 +${Math.round(pauseSec)} 秒`);
      }
      return Math.round(sec * 1000);
    }

    let worker = null, timeoutId = null;
    function cancelSchedule() {
      clearTimeout(timeoutId);
      if (worker) worker.postMessage(null);
    }
    let expectedAt = 0;
    function schedule(ms) {
      cancelSchedule();
      expectedAt = 0;
      if (!cfg.running || navigating || halted) return;
      const wait = ms != null ? ms : nextIntervalMs();
      expectedAt = Date.now() + wait;
      if (worker) { worker.postMessage(wait); return; }
      timeoutId = setTimeout(tick, wait);
    }
    async function tick() {
      expectedAt = 0;
      const r = restLeft();
      if (r > 0) {
        if (!navigating && cfg.running) setSt(`休息中，約 ${Math.ceil(r / 60000)} 分鐘後恢復盯貨`, "#888");
        schedule(Math.min(r, 60000));
        return;
      }
      await poll();
      const w = backoffMs || deferMs || null;
      backoffMs = 0;
      deferMs = 0;
      schedule(w);
    }
    function dropWorker(why) {
      if (!worker) return;
      try { worker.terminate(); } catch {}
      worker = null;
      addLog("背景計時器" + why + "，改用一般計時器");
      schedule(0);
    }
    try {
      const workerCode = `let id=null;onmessage=e=>{clearTimeout(id);if(e.data===null)return;id=setTimeout(()=>postMessage(1),e.data);};`;
      const blob = new Blob([workerCode], { type: "application/javascript" });
      const url = URL.createObjectURL(blob);
      worker = new Worker(url);
      let revoked = false;
      worker.onmessage = () => { if (!revoked) { revoked = true; URL.revokeObjectURL(url); } tick(); };
      worker.onerror = () => dropWorker("載入失敗");
    } catch { worker = null; }
    setInterval(() => {
      if (expectedAt && !polling && Date.now() - expectedAt > 20000) {
        if (worker) dropWorker("沒有回應");
        else { addLog("計時器沒有回應，重新排程"); schedule(0); }
      }
    }, 5000);

    window.addEventListener("pageshow", (e) => {
      if (!e.persisted) return;
      try { sessionStorage.setItem(PENDING_KEY, JSON.stringify({ n: "", t: Date.now(), k: "profit" })); } catch {}
      location.reload();
    });
    if (Date.now() - (readCoord().blockedAt || 0) < BLOCK_HOLD_MS) haltWatch("剛遇到過驗證或限流", "停止：10 分鐘內遇到過驗證／403／429／登出，確認後按「繼續盯貨」");
    else schedule(0);
    if (lastDeals.length) onDeals(lastDeals);
  })();
})();
