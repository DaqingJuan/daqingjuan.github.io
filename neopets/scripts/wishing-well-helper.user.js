// ==UserScript==
// @name         Wishing Well Helper
// @namespace    neopets-wishing-well-helper
// @version      1.0
// @description  Wishing Well: prefill 100 NP and the best-value wish (highest itemdb price, rarity < 90), count today's wishes up to 7. Never submits by itself.
// @match        https://www.neopets.com/wishing.phtml*
// @match        https://www.neopets.com/process_wishing.phtml*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      itemdb.com.br
// @run-at       document-idle
// @downloadURL  https://daqingjuan.github.io/neopets/scripts/wishing-well-helper.user.js
// @updateURL    https://daqingjuan.github.io/neopets/scripts/wishing-well-helper.user.js
// ==/UserScript==
//
// 許願池小幫手
// - 進許願池自動填好：捐 100 NP ＋ CP 值最高的願望（itemdb 市價最高、稀有度 90 以下、不是 NC 商城物品）
// - 候選名單＝頁面下方「最近實現的願望」＋內建熱門清單，右下角面板依市價排好，點「選這個」可以換
// - 顯示今天第幾次（每天上限 7 次），許滿就不再填
// - 只會填好，「Make a Wish」由你自己按
// 第一次用前，先在同一個瀏覽器打開 https://itemdb.com.br 一次（通過驗證），才查得到市價。

(function () {
  "use strict";

  const DONATION = 100;   // 每次捐多少 NP（最少 21）
  const DAILY_LIMIT = 7;  // 每天最多許幾次
  const MAX_RARITY = 89;  // 稀有度 90 以上許願池不會實現
  const CACHE_KEY = "wwh-prices";
  const CACHE_MS = 6 * 3600 * 1000;
  // 內建熱門清單（最近常被實現、市價高的）；頁面上的中獎紀錄會再補進來
  const DEFAULTS = [
    "Neopets 27th Birthday Goodie Bag", "Edmund Stamp", "Miri Stamp", "Holographic Usukicon Stamp",
    "Grave Danger Petpet Stamp", "Flaming Meerca Stamp", "Baelia Charm", "Horace Stamp", "Oscar Stamp",
  ];

  const fmt = (n) => n >= 1e8 ? (n / 1e8).toFixed(n >= 1e9 ? 0 : 1).replace(/\.0$/, "") + " 億"
    : n >= 1e4 ? Math.round(n / 1e4).toLocaleString("en-US") + " 萬" : n.toLocaleString("en-US");

  // ---------- 送出後的頁面：放一個回去繼續的連結 ----------
  if (/process_wishing/.test(location.pathname)) {
    const a = document.createElement("a");
    a.href = "/wishing.phtml";
    a.textContent = "🌟 回許願池許下一個願";
    a.style.cssText = "position:fixed;right:14px;bottom:14px;z-index:99999;padding:10px 16px;border-radius:10px;background:#5b3fd1;color:#fff;font:700 14px sans-serif;text-decoration:none;box-shadow:0 4px 12px rgba(0,0,0,.25)";
    document.body.appendChild(a);
    return;
  }

  const form = document.querySelector('form[action*="process_wishing"]');
  if (!form) return;
  const donation = form.querySelector('input[name="donation"]');
  const wish = form.querySelector('input[name="wish"]');
  const pageText = document.body.innerText;
  const count = parseInt((pageText.match(/Wish Count:\s*(\d+)/i) || [])[1] || "0", 10);
  const left = Math.max(0, DAILY_LIMIT - count);

  // 頁面下方最近實現的願望（日期 / 帳號 / 物品）
  const recent = {};
  document.querySelectorAll("tr").forEach((tr) => {
    const c = [...tr.cells].map((td) => td.innerText.trim());
    if (c.length === 3 && /^\d{4}-\d{2}-\d{2}$/.test(c[0]) && c[2]) recent[c[2]] = (recent[c[2]] || 0) + 1;
  });
  const names = [...new Set([...Object.keys(recent), ...DEFAULTS])];

  // ---------- 面板 ----------
  const css = document.createElement("style");
  css.textContent = `
    .wwh { position: fixed; right: 12px; bottom: 12px; z-index: 99999; width: 310px; max-height: 70vh; overflow: auto;
      font: 13px/1.45 -apple-system, "PingFang TC", "Microsoft JhengHei", sans-serif; color: #222;
      background: #f4f0ff; border: 2px solid #5b3fd1; border-radius: 10px; padding: 8px 10px; box-shadow: 0 4px 14px rgba(0,0,0,.2); }
    .wwh h4 { margin: 0 0 4px; font-size: 14px; display: flex; justify-content: space-between; align-items: center; }
    .wwh h4 button { border: 0; background: none; cursor: pointer; color: #888; font: inherit; }
    .wwh .cnt { font-weight: 700; color: #5b3fd1; }
    .wwh .cnt.full { color: #1f9d55; }
    .wwh .msg { font-size: 12px; color: #555; margin: 2px 0 6px; }
    .wwh .row { display: flex; gap: 6px; align-items: center; padding: 5px 0; border-top: 1px solid #ddd3fb; }
    .wwh .row.on { background: #e4dbff; border-radius: 6px; }
    .wwh .info { flex: 1; min-width: 0; }
    .wwh .nm { font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .wwh .sub { font-size: 11.5px; color: #555; }
    .wwh .pick { flex: none; border: 0; border-radius: 6px; padding: 4px 8px; background: #5b3fd1; color: #fff; font: 700 12px sans-serif; cursor: pointer; }
    .wwh-badge { margin-left: 6px; padding: 2px 6px; border-radius: 4px; background: #5b3fd1; color: #fff; font: bold 12px sans-serif; }
  `;
  document.head.appendChild(css);

  const box = document.createElement("div");
  box.className = "wwh";
  box.innerHTML =
    `<h4><span>🌟 許願池小幫手</span><button type="button" aria-label="關閉">✕</button></h4>` +
    `<div>今天第 <span class="cnt${left ? "" : " full"}">${count} / ${DAILY_LIMIT}</span> 次` +
    (left ? `，還可以許 <b>${left}</b> 次` : "，今天許滿了 ✅") + `</div>` +
    `<div class="msg">查市價中…</div><div class="list"></div>`;
  box.querySelector("h4 button").onclick = () => box.remove();
  document.body.appendChild(box);
  const msg = box.querySelector(".msg");
  const listEl = box.querySelector(".list");

  function setVal(input, v) {
    if (!input) return;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(input, String(v));
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function fill(name) {
    if (!left) return;
    setVal(donation, DONATION);
    setVal(wish, name);
    document.querySelector(".wwh-badge")?.remove();
    const b = document.createElement("span");
    b.className = "wwh-badge";
    b.textContent = `已填好：捐 ${DONATION} NP，按 Make a Wish 送出`;
    wish.insertAdjacentElement("afterend", b);
    listEl.querySelectorAll(".row").forEach((r) => r.classList.toggle("on", r.dataset.name === name));
  }

  // ---------- itemdb 市價 ----------
  function post(url, body) {
    return new Promise((resolve) => {
      GM_xmlhttpRequest({
        method: "POST", url, headers: { "Content-Type": "application/json" }, data: JSON.stringify(body),
        withCredentials: true, anonymous: false, timeout: 15000,
        onload: (r) => { let j = null; try { j = JSON.parse(r.responseText); } catch {} resolve({ status: r.status, json: j }); },
        onerror: () => resolve({ status: 0, json: null }),
        ontimeout: () => resolve({ status: 0, json: null }),
      });
    });
  }

  async function prices() {
    let cache = {};
    try { cache = JSON.parse(GM_getValue(CACHE_KEY, "{}")); } catch {}
    const fresh = (n) => cache[n] && Date.now() - cache[n].t < CACHE_MS;
    const need = names.filter((n) => !fresh(n));
    if (need.length) {
      const r = await post("https://itemdb.com.br/api/v1/items/many", { name: need });
      if (r.status !== 200 || !r.json) return { error: r.status, cache };
      const items = Array.isArray(r.json) ? r.json : Object.values(r.json);
      for (const it of items) {
        if (!it || !it.name) continue;
        const v = it.price && typeof it.price === "object" ? it.price.value : it.price;
        cache[it.name] = { v: v ?? null, r: it.rarity ?? null, nc: !!it.isNC, t: Date.now() };
      }
      need.forEach((n) => { if (!cache[n]) cache[n] = { v: null, r: null, nc: false, t: Date.now() }; });
      try { GM_setValue(CACHE_KEY, JSON.stringify(cache)); } catch {}
    }
    return { cache };
  }

  (async () => {
    const { error, cache } = await prices();
    const rows = names
      .map((n) => ({ n, ...(cache[n] || {}) }))
      .filter((x) => x.v && !x.nc && x.r != null && x.r <= MAX_RARITY)
      .sort((a, b) => b.v - a.v);

    if (!rows.length) {
      msg.innerHTML = error === 403 || error === 401
        ? '查不到市價：請先打開 <a href="https://itemdb.com.br" target="_blank" rel="noopener">itemdb.com.br</a> 通過驗證，再重新整理。先幫你填熱門第一名。'
        : "查不到市價，先幫你填熱門第一名。";
      fill(DEFAULTS[0]);
      return;
    }
    msg.textContent = left
      ? "依 itemdb 市價排序（稀有度 90 以下）。點「選這個」可以換。"
      : "今天已經許滿，明天（NST 午夜後）再來。";
    for (const x of rows) {
      const row = document.createElement("div");
      row.className = "row";
      row.dataset.name = x.n;
      const won = recent[x.n] ? `　最近中 ${recent[x.n]} 次` : "";
      row.innerHTML = `<div class="info"><div class="nm"></div><div class="sub">約 ${fmt(x.v)} NP　r${x.r}${won}</div></div>` +
        (left ? `<button type="button" class="pick">選這個</button>` : "");
      row.querySelector(".nm").textContent = x.n;
      row.querySelector(".nm").title = x.n;
      const btn = row.querySelector(".pick");
      if (btn) btn.onclick = () => fill(x.n);
      listEl.appendChild(row);
    }
    fill(rows[0].n);
  })();
})();
