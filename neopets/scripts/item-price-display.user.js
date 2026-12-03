// ==UserScript==
// @name         物品行情顯示
// @namespace    tony-neopets
// @version      1.3
// @description  Neopets 全站只要出現物品圖片就在圖片左下角顯示 itemdb 市價（背包、保險箱、我的商店、NPC 商店、別人的商店、拍賣、交易站、索禮任務、廢棄閣樓…）。純顯示，不改任何東西。
// @match        https://www.neopets.com/*
// @exclude      https://www.neopets.com/games/*
// @exclude      https://www.neopets.com/process_*
// @noframes
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @connect      itemdb.com.br
// @run-at       document-idle
// @downloadURL  https://daqingjuan.github.io/neopets/scripts/item-price-display.user.js
// @updateURL    https://daqingjuan.github.io/neopets/scripts/item-price-display.user.js
// ==/UserScript==
//
// 物品行情顯示（純顯示）
// - 只要頁面上有物品圖片（網址含 /items/），就在圖片左下角貼一個小標籤：itemdb 市價（例：58.5K）。方便參加任務、買東西時判斷值不值得。
// - 不改價格、不填表單、不按按鈕；標籤不擋滑鼠（pointer-events: none），也不動頁面原本的結構。
// - 用圖片編號向 itemdb 查價（一頁最多一次查幾十～上百件），不用讀物品名稱，所以各種版面都適用。
// - 查價失敗自動重試 3 次，仍失敗標籤寫「查價失敗」，過一會兒會再試；失敗不會存起來。查成功但沒價格寫「無行情」。
// - 只存「有價格」的結果（1 小時）。NC 物品沒有 NP 價格時顯示「NC」。
// - 其他腳本（行情標籤、Karla）已經在同一件物品上貼了價格的，這支會自動讓開，不重複顯示。
// - Tampermonkey 選單有「重新查價」「清除快取」。
// v1.2（顯示格式改成跟「NPC 商店行情標籤」一樣）：標籤改放在圖片左上角，文字用「萬／億」（例：58.5萬、200萬），顏色比照行情標籤：
//   有標價的頁面（拍賣場＝目前價格、別人的商店＝商品標價）：紅＝市價比標價高 5 萬以上（很可以買）、綠＝高 1 萬以上（值得搶）、黃＝高但不到 1 萬、灰＝不比標價高；
//   沒標價的頁面（背包、保險箱…）：綠＝市價 10 萬以上、黃＝1 萬～10 萬、灰＝1 萬以下。滑鼠移到標籤上可看完整數字、標價和價差。
//   另外修正別人的商店每件商品出現兩個標籤（按鈕和圖片各一個）。
// v1.1.1（修正背包切換分類後標籤不出現）：Neopets 頁面每秒有幾十次與物品無關的小變動（時鐘、廣告），舊寫法每次變動都把「400 毫秒後重掃」重新計時，
//        永遠等不到；背包切到「書籍」之類的分類，新畫出來的物品就一直沒標。改成「最多每 0.5 秒掃一次」，並且只理會新增／移除元素或物品圖片本身的變動。
// v1.1（補上 Karla 腳本有的三個功能）：
//   - 快速存放（Quick Stock）：這頁沒有圖片，改用物品名稱查價，標籤放在名稱同一格的右邊。
//   - 交易站：一批（Lot）裡有 2 件以上物品時，在那一批右上角顯示「總價」（各件市價 × 數量加總，有查不到的寫「＋?」）。
//   - 拍賣場（含拍賣精靈）：標籤顏色和箭頭表示市價 vs 目前價格：綠 ▲＝市價比目前價格高（值得）、紅 ▼＝市價比目前價格低、灰＝無法比較。
// 第一次用前，先在同一個 Chrome 打開 https://itemdb.com.br 一次（通過驗證）。

(function () {
  "use strict";

  const CACHE_KEY = "ipd-cache-v1";
  const TTL_VAL = 7 * 24 * 3600 * 1000;   // 有價格的：留 7 天，打開頁面立刻顯示
  const TTL_OTHER = 24 * 3600 * 1000;     // 無行情／NC：留 1 天
  const REFRESH_AFTER = 60 * 60 * 1000;   // 超過 1 小時的舊資料：先照舊顯示，背景默默更新
  const MAX_ENTRIES = 4000;
  const IMG_RE = /\/items\/([^\/?#"')\s]+?)\.(?:gif|png|jpe?g|webp)/i;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // 數字格式：跟「NPC 商店行情標籤」一樣用萬／億
  const zh = (n) =>
    n >= 1e8 ? (n / 1e8).toFixed(n >= 1e9 ? 0 : 1).replace(/\.0$/, "") + "億"
    : n >= 1e4 ? (n / 1e4).toFixed(n >= 1e5 ? 0 : 1).replace(/\.0$/, "") + "萬"
    : n.toLocaleString("en-US");
  const short = zh;
  const fmtN = (n) => Number(n).toLocaleString("en-US");
  // 顏色等級：有標價 → 看市價比標價高多少；沒標價 → 看市價高低（跟行情標籤一樣）
  const tier = (p, ref) => {
    if (ref > 0) { const g = p - ref; return g >= 50000 ? "hot" : g >= 10000 ? "good" : g > 0 ? "ok" : "none"; }
    return p >= 100000 ? "good" : p >= 10000 ? "ok" : "none";
  };

  // ---------- 快取（只存有價格的）----------
  let cache = {};
  try {
    cache = JSON.parse(GM_getValue(CACHE_KEY, "{}")) || {};
    const now = Date.now();
    for (const k of Object.keys(cache)) if (!cache[k] || now - cache[k].ts > (cache[k].p ? TTL_VAL : TTL_OTHER)) delete cache[k];
  } catch { cache = {}; }
  const fromCache = (c) => (c.p ? { st: "val", p: c.p } : c.nc ? { st: "nc", ncr: c.ncr || "" } : { st: "none" });
  const quiet = new Set(); // 背景更新中的編號：失敗或查不到時不改畫面
  const revalidated = new Set(); // 這次開頁面已經更新過的
  const saveCache = () => {
    try {
      const ks = Object.keys(cache);
      if (ks.length > MAX_ENTRIES) ks.sort((a, b) => cache[a].ts - cache[b].ts).slice(0, ks.length - MAX_ENTRIES).forEach((k) => delete cache[k]);
      GM_setValue(CACHE_KEY, JSON.stringify(cache));
    } catch {}
  };

  // ---------- itemdb（用圖片編號查）----------
  function post(url, body) {
    return new Promise((resolve) => {
      GM_xmlhttpRequest({
        method: "POST", url, headers: { "Content-Type": "application/json" }, data: JSON.stringify(body),
        withCredentials: true, anonymous: false, timeout: 20000,
        onload: (r) => { let j = null; try { j = JSON.parse(r.responseText); } catch {} resolve({ status: r.status, json: j }); },
        onerror: () => resolve({ status: 0, json: null }),
        ontimeout: () => resolve({ status: 0, json: null }),
      });
    });
  }
  async function lookup(ids) {
    const out = new Map();
    const r = await post("https://itemdb.com.br/api/v1/items/many", { image_id: ids });
    if (r.status === 200 && r.json && typeof r.json === "object") {
      for (const [k, it] of Object.entries(r.json)) {
        if (!it || typeof it !== "object") continue;
        const v = it.price && typeof it.price === "object" ? it.price.value : it.price;
        const rangeNc = it.ncValue && typeof it.ncValue === "object" ? it.ncValue.range : "";
        out.set(k, { p: Number(v) || 0, nc: !!it.isNC, ncr: rangeNc || "" });
      }
    }
    return { out, status: r.status };
  }

  // ---------- 狀態 ----------
  const state = new Map(); // 圖片編號 → { st: "val" | "none" | "nc" | "fail" | "load", p, ncr }
  const tracked = new Map(); // 元素 → { id, ref, badge }（ref＝拍賣場的目前價格）
  const totals = new Map(); // 交易站的一批 → { items: [{ id, qty }], badge }
  let busy = false, failRounds = 0, failTimer = null;

  // ---------- 畫面：全部標籤放在頁面最上層的一個圖層，不動原本的頁面結構 ----------
  const css = document.createElement("style");
  css.textContent = `
    #ipd-layer { position: absolute; left: 0; top: 0; width: 0; height: 0; z-index: 2147483000; pointer-events: none; }
    .ipd-b { position: absolute; pointer-events: auto; white-space: nowrap; cursor: default;
      font: 700 11px/1.25 -apple-system, "PingFang TC", "Microsoft JhengHei", sans-serif; padding: 2px 5px; border-radius: 6px;
      color: #fff; -webkit-text-fill-color: #fff; text-shadow: none; background: rgba(90, 90, 90, .85);
      box-shadow: 0 1px 3px rgba(0, 0, 0, .35); letter-spacing: .2px; }
    .ipd-b.good, .ipd-i.good { background: #1f9d55; }
    .ipd-b.ok, .ipd-i.ok { background: #c98a12; }
    .ipd-b.bad, .ipd-i.bad { background: #c0392b; }
    .ipd-b.hot, .ipd-i.hot { background: #d62828; font-size: 12px; box-shadow: 0 0 0 2px #fff, 0 1px 4px rgba(0, 0, 0, .4); }
    .ipd-b.none, .ipd-i.none { background: rgba(120, 120, 120, .75); font-weight: 400; }
    .ipd-b.nc, .ipd-i.nc { background: #7c44a0; }
    .ipd-b.fail, .ipd-i.fail { background: #c0392b; }
    .ipd-b.load { background: rgba(120, 120, 120, .55); font-weight: 400; }
    .ipd-b.tot { transform: translateX(-100%); font-size: 12px; padding: 2px 7px; }
    .ipd-b.hide { display: none; }
    .ipd-i { display: inline-block; float: right; margin-left: 8px; padding: 1px 6px; border-radius: 6px; background: rgba(90, 90, 90, .85); color: #fff; -webkit-text-fill-color: #fff;
      font: 700 11px/1.25 -apple-system, "PingFang TC", "Microsoft JhengHei", sans-serif; white-space: nowrap; box-shadow: 0 1px 3px rgba(0, 0, 0, .35); }
  `;
  document.head.appendChild(css);
  const layer = document.createElement("div");
  layer.id = "ipd-layer";
  document.body.appendChild(layer);

  const idOf = (el) => {
    let m = null;
    if (el.tagName === "IMG") m = (el.currentSrc || el.getAttribute("src") || "").match(IMG_RE);
    if (!m) m = (el.getAttribute("data-image") || "").match(IMG_RE);
    if (!m && el.style) m = (el.style.backgroundImage || "").match(IMG_RE);
    if (!m) return "";
    try { return decodeURIComponent(m[1]); } catch { return m[1]; }
  };
  // 別的腳本（行情標籤、Karla、商店定價）已經在這件物品上標了價格就讓開
  const hasOtherTag = (el) => {
    const sel = ".npt-tag, .idb-price-badge, .ssp-tag, .sap-val";
    if (el.closest(".npt-wrap")) return true;
    if (el.querySelector && el.querySelector(sel)) return true;
    const p = el.parentElement;
    if (p && p.querySelector(":scope > " + sel.split(", ").join(", :scope > "))) return true;
    const row = el.closest("tr, .market-your-item, .shop-item, .grid-item");
    return !!(row && row.querySelector(sel));
  };

  const AUC = /\/(auctions|genie)\.phtml/;
  const BSP = /\/browseshop\.phtml/;
  // 別人的商店：這件商品的標價
  function browseRef(el) {
    const c = el.closest(".bsp-item");
    const m = c && c.querySelector(".bsp-item__price") && c.querySelector(".bsp-item__price").textContent.match(/([\d,]+)\s*NP/i);
    return m ? Number(m[1].replace(/,/g, "")) || 0 : 0;
  }
  // 拍賣場：這一列「Current Price」那欄的數字
  function auctionRef(el) {
    const tr = el.closest("tr");
    if (!tr) return 0;
    let idx = -1;
    const head = [...(tr.closest("table") ? tr.closest("table").rows : [])].find((r) => /Current Price/i.test(r.innerText));
    if (head) { let col = 0; for (const h of head.cells) { if (/Current Price/i.test(h.innerText)) { idx = col; break; } col += h.colSpan || 1; } }
    const cell = (idx >= 0 && tr.cells[idx]) || [...tr.cells].reverse().find((c) => /\d\s*NP/.test(c.innerText));
    const m = cell && cell.innerText.match(/([\d,]+)\s*NP/i);
    return m ? Number(m[1].replace(/,/g, "")) || 0 : 0;
  }
  function collect() {
    const found = [];
    const seen = new Set();
    document.querySelectorAll('img[src*="/items/"], [style*="/items/"], [data-image*="/items/"]').forEach((el) => {
      if (layer.contains(el)) return;
      const id = idOf(el);
      if (!id) return;
      const r = el.getBoundingClientRect();
      if (r.width < 28 || r.height < 28 || r.width > 280 || r.height > 280) return;
      const key = Math.round(r.left) + "," + Math.round(r.top + window.scrollY) + "," + Math.round(r.width) + "," + id;
      if (seen.has(key)) return; // 圖片外面又包一層同位置的元素，只標一次
      seen.add(key);
      found.push({ el, id, ref: AUC.test(location.pathname) ? auctionRef(el) : BSP.test(location.pathname) ? browseRef(el) : 0 });
    });
    // 外層元素（例如整顆購買按鈕）裡面已經有同一件物品的圖片元素時，只標最裡面那個，免得一件物品出現兩個標籤
    return found.filter((f) => !found.some((g) => g !== f && g.id === f.id && f.el.contains(g.el)));
  }

  function label(id, ref) {
    const v = state.get(id) || { st: "load" };
    if (v.st === "val") {
      const gain = ref > 0 ? v.p - ref : 0;
      const title = fmtN(v.p) + " NP（itemdb 市價）" + (ref > 0 ? `\n標價 ${fmtN(ref)} NP\n價差 ${gain >= 0 ? "+" : ""}${fmtN(gain)} NP` : "") + "\n資料來源 itemdb.com.br，買賣前請再自行確認";
      return [zh(v.p), tier(v.p, ref), title];
    }
    if (v.st === "nc") return ["NC" + (v.ncr ? " " + v.ncr : ""), "nc", "NC 物品" + (v.ncr ? "，itemdb 參考範圍 " + v.ncr : "")];
    if (v.st === "none") return ["無行情", "none", "itemdb 沒有這件物品的市價資料"];
    if (v.st === "fail") return ["查價失敗", "fail", "itemdb 查價失敗，稍後會自動重試"];
    return ["…", "load", "查價中…"];
  }

  let placing = false;
  function place() {
    placing = false;
    const sx = window.scrollX, sy = window.scrollY;
    for (const [el, t] of tracked) {
      const r = el.getBoundingClientRect();
      let show = el.isConnected && r.width >= 28 && r.height >= 28 && !hasOtherTag(el);
      if (show) {
        // 被彈出視窗之類蓋住的物品不要把標籤浮在視窗上
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        if (cx >= 0 && cy >= 0 && cx <= innerWidth && cy <= innerHeight) {
          const top = document.elementFromPoint(cx, cy);
          if (top && !(el.contains(top) || top.contains(el) || (el.parentElement && el.parentElement.contains(top)))) show = false;
        }
      }
      if (!t.badge) { t.badge = document.createElement("div"); t.badge.className = "ipd-b"; layer.appendChild(t.badge); }
      const [text, cls, ttl] = label(t.id, t.ref);
      if (t.badge.textContent !== text) t.badge.textContent = text;
      if (t.badge.title !== ttl) t.badge.title = ttl;
      t.badge.className = "ipd-b" + (cls ? " " + cls : "") + (show ? "" : " hide");
      if (show) { t.badge.style.left = r.left + sx + 2 + "px"; t.badge.style.top = r.top + sy + 2 + "px"; }
    }
    for (const [fr, t] of totals) {
      const r = fr.getBoundingClientRect();
      const show = fr.isConnected && r.width > 60 && r.height > 40;
      let sum = 0, unknown = 0;
      for (const it of t.items) { const v = state.get(it.id); if (v && v.st === "val") sum += v.p * it.qty; else unknown++; }
      if (!t.badge) { t.badge = document.createElement("div"); layer.appendChild(t.badge); }
      t.badge.className = "ipd-b tot " + tier(sum, 0) + (show && (sum || unknown < t.items.length) ? "" : " hide");
      const txt = `總價 ${zh(sum)}${unknown ? " ＋?" : ""}`;
      if (t.badge.textContent !== txt) t.badge.textContent = txt;
      const tt = `整批物品市價合計 ${fmtN(sum)} NP` + (unknown ? `\n另有 ${unknown} 件查不到價格` : "");
      if (t.badge.title !== tt) t.badge.title = tt;
      if (show) { t.badge.style.left = r.right + sx - 8 + "px"; t.badge.style.top = r.top + sy + 6 + "px"; }
    }
    for (const [fr, t] of [...totals]) if (!fr.isConnected) { if (t.badge) t.badge.remove(); totals.delete(fr); }
    for (const [el, t] of [...tracked]) if (!el.isConnected) { if (t.badge) t.badge.remove(); tracked.delete(el); }
  }
  const schedulePlace = () => { if (!placing) { placing = true; requestAnimationFrame(place); } };

  async function loadIds(ids) {
    if (busy || !ids.length) return;
    busy = true;
    try {
      for (let i = 0; i < ids.length; i += 100) {
        const chunk = ids.slice(i, i + 100);
        let res = null;
        for (const wait of [0, 2000, 6000]) {
          if (wait) await sleep(wait);
          res = await lookup(chunk);
          if (res.status === 200) break;
        }
        if (res.status === 200) {
          failRounds = 0;
          for (const id of chunk) {
            const hit = res.out.get(id);
            if (hit && hit.p) { state.set(id, { st: "val", p: hit.p }); cache[id] = { p: hit.p, ts: Date.now() }; }
            else if (quiet.has(id)) { /* 背景更新沒查到：保留原本顯示 */ }
            else if (hit && hit.nc) { state.set(id, { st: "nc", ncr: hit.ncr }); cache[id] = { nc: 1, ncr: hit.ncr, ts: Date.now() }; }
            else { state.set(id, { st: "none" }); cache[id] = { none: 1, ts: Date.now() }; }
          }
          saveCache();
        } else {
          for (const id of chunk) if (!quiet.has(id)) state.set(id, { st: "fail" }); // 失敗：什麼都不存
        }
        schedulePlace();
        if (i + 100 < ids.length) await sleep(300);
      }
    } finally { busy = false; ids.forEach((k) => quiet.delete(k)); }
    // 有失敗的，過一會兒自動再試（最多 3 輪）
    const failed = [...state].filter(([, v]) => v.st === "fail").map(([k]) => k);
    if (failed.length && failRounds < 3 && !failTimer) {
      failRounds++;
      failTimer = setTimeout(() => { failTimer = null; failed.forEach((k) => state.delete(k)); refresh(); }, 30000 * failRounds);
    }
  }

  function refresh() {
    const items = collect();
    const need = new Set();
    for (const { el, id, ref } of items) {
      if (!tracked.has(el)) tracked.set(el, { id, ref, badge: null });
      else { const t = tracked.get(el); t.id = id; t.ref = ref; }
      if (!state.has(id)) {
        const c = cache[id];
        if (c) {
          state.set(id, fromCache(c)); // 有快取：立刻顯示，不用等
          if (Date.now() - c.ts > REFRESH_AFTER && !revalidated.has(id) && !busy) { revalidated.add(id); quiet.add(id); need.add(id); }
        } else { state.set(id, { st: "load" }); need.add(id); }
      } else if (state.get(id).st === "load" && !busy) need.add(id);
    }
    // 交易站：一批裡有 2 件以上物品 → 算總價
    if (/\/tradingpost/.test(location.pathname)) {
      document.querySelectorAll("#tp_app__2025 .tp-border-frame").forEach((fr) => {
        const imgs = [...fr.querySelectorAll('img[src*="/items/"]')].filter((i) => !i.closest(".search-helper") && i.getBoundingClientRect().width >= 28);
        if (imgs.length < 2) { totals.delete(fr); return; }
        const items = imgs.map((i) => {
          const id = idOf(i);
          const row = i.closest("div.flex.gap-4") || (i.parentElement && i.parentElement.parentElement) || i;
          const m = row.innerText.match(/(?:^|\s)[x×]\s?(\d+)\b|\b(\d+)\s?[x×](?:\s|$)/i);
          return id ? { id, qty: Number(m && (m[1] || m[2])) || 1 } : null;
        }).filter(Boolean);
        const old = totals.get(fr);
        totals.set(fr, { items, badge: old ? old.badge : null });
        for (const it of items) if (!state.has(it.id)) { const c = cache[it.id]; if (c) state.set(it.id, fromCache(c)); else { state.set(it.id, { st: "load" }); need.add(it.id); } }
      });
    }
    refreshQuickstock();
    schedulePlace();
    if (need.size) loadIds([...need]);
  }

  // ---------- 快速存放：這頁沒有圖片，用物品名稱查價，標籤放在名稱那一格的右邊 ----------
  const nameState = new Map(); // 小寫名稱 → { st, p, nc }
  let qsBusy = false;
  function qsRows() {
    const out = [];
    document.querySelectorAll("#quickstock-app .quickstock-table tbody tr").forEach((tr) => { // 新版
      const sp = tr.querySelector("td span");
      const n0 = sp && sp.childNodes[0];
      const name = n0 && n0.nodeType === 3 ? n0.textContent.trim() : "";
      const cell = tr.querySelector("td");
      if (name && cell) out.push({ cell, name });
    });
    const old = document.querySelector('[name="quickstock"] table');
    if (old && !out.length) { // 舊版：每列第一格是物品名稱
      [...old.querySelectorAll("tr")].slice(1).forEach((tr) => {
        const cell = tr.querySelector("td");
        const clone = cell && cell.cloneNode(true);
        if (clone) clone.querySelectorAll(".ipd-i").forEach((x) => x.remove());
        const name = clone ? clone.textContent.trim() : "";
        if (name && name.length < 60 && !/^(Check All|Deposit|Donate|Discard|Gallery|Closet|Shop|Stock|Item Name)/i.test(name) && tr.querySelector("input[type=radio], input[type=checkbox]")) out.push({ cell, name });
      });
    }
    return out;
  }
  function qsPaint(r) {
    let b = r.cell.querySelector(".ipd-i");
    if (!b) { b = document.createElement("span"); b.className = "ipd-i"; r.cell.appendChild(b); }
    const v = nameState.get(r.name.toLowerCase()) || { st: "load" };
    b.className = "ipd-i " + (v.st === "val" ? tier(v.p, 0) : v.st === "none" ? "none" : v.st === "fail" ? "fail" : v.st === "nc" ? "nc" : "none");
    if (v.st === "val") b.title = fmtN(v.p) + " NP（itemdb 市價）";
    const txt = v.st === "val" ? short(v.p) : v.st === "nc" ? "NC" + (v.ncr ? " " + v.ncr : "") : v.st === "none" ? "無行情" : v.st === "fail" ? "查價失敗" : "…";
    if (b.textContent !== txt) b.textContent = txt;
  }
  async function refreshQuickstock() {
    if (!/\/quickstock/.test(location.pathname)) return;
    const rows = qsRows();
    if (!rows.length) return;
    const need = new Set();
    for (const r of rows) {
      const k = r.name.toLowerCase();
      if (!nameState.has(k)) {
        const c = cache["n:" + k];
        if (c && c.p) nameState.set(k, { st: "val", p: c.p });
        else { nameState.set(k, { st: "load" }); need.add(r.name); }
      }
      qsPaint(r);
    }
    if (!need.size || qsBusy) return;
    qsBusy = true;
    try {
      const names = [...need];
      let res = null;
      for (const wait of [0, 2000, 6000]) {
        if (wait) await sleep(wait);
        const rr = await post("https://itemdb.com.br/api/v1/items/many", { name: names.slice(0, 100) });
        res = rr;
        if (rr.status === 200) break;
      }
      if (res.status === 200 && res.json && typeof res.json === "object") {
        const byLower = new Map(Object.entries(res.json).map(([k, it]) => [k.toLowerCase(), it]));
        for (const n of names) {
          const it = byLower.get(n.toLowerCase());
          const v = it && it.price && typeof it.price === "object" ? Number(it.price.value) : 0;
          if (v) { nameState.set(n.toLowerCase(), { st: "val", p: v }); cache["n:" + n.toLowerCase()] = { p: v, ts: Date.now() }; }
          else if (it && it.isNC) nameState.set(n.toLowerCase(), { st: "nc", ncr: it.ncValue && it.ncValue.range ? it.ncValue.range : "" });
          else nameState.set(n.toLowerCase(), { st: "none" });
        }
        saveCache();
      } else names.forEach((n) => nameState.set(n.toLowerCase(), { st: "fail" }));
      qsRows().forEach(qsPaint);
    } finally { qsBusy = false; }
  }

  // 頁面是之後才畫出來的、換頁／排序／捲動載入更多也會變：變動後稍等再掃描
  let timer = null;
  new MutationObserver((muts) => {
    const mine = (m) => layer.contains(m.target) || (m.target.nodeType === 1 && m.target.closest && m.target.closest(".ipd-i")) ||
      (m.addedNodes.length + m.removedNodes.length > 0 && [...m.addedNodes, ...m.removedNodes].every((n) => n.nodeType === 1 && n.classList.contains("ipd-i")));
    if (muts.every(mine)) return;
    // 只理會：新增／移除了元素，或物品圖片本身的屬性變了（時鐘文字、廣告動畫這類雜訊不算）
    const relevant = muts.some((m) => !mine(m) && (m.type === "childList"
      ? [...m.addedNodes, ...m.removedNodes].some((n) => n.nodeType === 1)
      : m.target.matches && m.target.matches('img, [data-image], [style*="/items/"]')));
    schedulePlace();
    if (!relevant || timer) return;
    timer = setTimeout(() => { timer = null; refresh(); }, 500); // 節流：最多每 0.5 秒掃一次（不是「安靜 0.4 秒才掃」，雜訊多的頁面永遠等不到安靜）
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["src", "style", "data-image", "class"] });
  addEventListener("resize", schedulePlace);
  addEventListener("scroll", schedulePlace, true);
  setInterval(schedulePlace, 1500);
  refresh();

  try {
    GM_registerMenuCommand("物品行情顯示：重新查價", () => { state.clear(); cache = {}; saveCache(); failRounds = 0; refresh(); });
    GM_registerMenuCommand("物品行情顯示：清除快取", () => { cache = {}; saveCache(); });
  } catch {}
})();
