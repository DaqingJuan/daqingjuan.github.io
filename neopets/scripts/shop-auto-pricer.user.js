// ==UserScript==
// @name         商店自動定價
// @namespace    tony-neopets
// @version      1.0
// @description  自己的商店頁（Your Shop）一鍵定價：商店精靈查最低價再便宜一點，便宜貨直接用 itemdb 價省查詢次數，砍價太兇會先擋下來讓你確認。預設只填好、不送出。
// @match        https://www.neopets.com/market.phtml*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      itemdb.com.br
// @run-at       document-idle
// @downloadURL  https://daqingjuan.github.io/neopets/scripts/shop-auto-pricer.user.js
// @updateURL    https://daqingjuan.github.io/neopets/scripts/shop-auto-pricer.user.js
// ==/UserScript==
//
// 商店自動定價（參考 Karla's Auto Shop Pricer 的流程，全部重寫成中文版並加強）
// 跟原版比多了：
// - 便宜貨（itemdb 市價低於門檻）直接用 itemdb 價，不浪費商店精靈次數，比較不會被鎖
// - 同一個物品 30 分鐘內查過就用快取，重跑不用重查
// - 防呆：新價格比 itemdb 或你原本的價格低一半以上，先不填，列在表格讓你按「照填」
// - 商店精靈沒人賣時，退回用 itemdb 價；只看到一兩家亂標高價（像 999,999）也改用 itemdb 價
// - 正確抓到自己的帳號（原版可能抓到頁面上別人的名字），排除自己的商店
// - 被鎖（too many searches）會倒數，時間到自動繼續；隨時可以停
// 送出：預設只把價格填進格子（變綠色），「Update」你自己按；勾「自動送出」才會幫你按，整間店多頁模式也要勾這個。

(function () {
  "use strict";

  const app = document.querySelector("#market-your-app");
  if (!app) return;

  // ---------- 設定 ----------
  const CFG_KEY = "sap-config";
  const RUN_KEY = "sap-run";
  const WZ_CACHE = "sap-wizard-cache";
  const WZ_CACHE_MS = 30 * 60 * 1000;
  const MAX_PRICE = 999999;
  const DEFAULTS = {
    scope: "unpriced",   // unpriced：只定沒標價的；all：這頁全部
    whole: false,        // 整間店（多頁）
    cutType: "np",       // np：少幾 NP；pct：少幾 %
    cutAmount: 1,
    searches: 3,         // 每個物品查商店精靈幾次（每次看到的賣家不一樣）
    cheapSkip: 1000,     // itemdb 市價低於這個就直接用 itemdb 價（0＝關掉）
    outlier: true,       // 忽略明顯亂標的超低價
    guard: true,         // 砍超過一半先擋下來
    autoSubmit: false,
  };
  const cfg = (() => { try { return { ...DEFAULTS, ...JSON.parse(GM_getValue(CFG_KEY, "{}")) }; } catch { return { ...DEFAULTS }; } })();
  const saveCfg = () => GM_setValue(CFG_KEY, JSON.stringify(cfg));

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const rand = (a, b) => a + Math.random() * (b - a);
  const num = (s) => Number(String(s || "").replace(/[^\d]/g, "")) || 0;
  const fmt = (n) => Number(n).toLocaleString("en-US");
  const norm = (s) => String(s).replace(/\s+/g, " ").trim().toLowerCase();

  // 自己的帳號：用頁面右上角的「Welcome, xxx」或內建變數，不用第一個 userlookup 連結
  const me = (() => {
    const m = [...document.scripts].map((s) => s.textContent).join("\n").match(/appInsightsUserName\s*=\s*['"]([^'"]+)/);
    if (m) return m[1].toLowerCase();
    const w = document.querySelector(".nav-profile-dropdown-text");
    const m2 = w && w.textContent.match(/Welcome,\s*(\S+)/i);
    return m2 ? m2[1].toLowerCase() : "";
  })();

  // ---------- 讀商店列表 ----------
  function readRows() {
    return [...app.querySelectorAll(".np-table-tbody tr")].map((tr) => {
      const name = tr.querySelector(".market-your-item__name")?.textContent.trim();
      const input = tr.querySelector('input[name^="cost_"]');
      const img = tr.querySelector(".market-your-item__img")?.getAttribute("src") || "";
      if (!name || !input) return null;
      return { name, field: input.name, current: num(input.value), img: (img.match(/([^/]+)\.(gif|png|jpe?g)/i) || [])[1] || "" };
    }).filter(Boolean);
  }
  const fieldEl = (field) => app.querySelector(`input[name="${field}"]`);
  function setInput(el, v) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(el, String(v));
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  // ---------- itemdb ----------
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
  const itemsOf = (j) => (!j ? [] : Array.isArray(j) ? j : Object.values(j)).filter((x) => x && typeof x === "object" && x.name);
  async function itemdbPrices(rows) {
    const out = new Map();
    if (!rows.length) return { out, status: 200 };
    let r = await post("https://itemdb.com.br/api/v2/items/many", {
      type: "name_image_id", data: rows.map((x) => [x.name, x.img]), intent: "pricer",
    });
    if (r.status !== 200 || !itemsOf(r.json).length) {
      const r1 = await post("https://itemdb.com.br/api/v1/items/many", { name: rows.map((x) => x.name) });
      if (r1.status === 200) r = r1;
    }
    for (const it of itemsOf(r.json)) {
      const v = it.price && typeof it.price === "object" ? it.price.value : it.price;
      if (v) out.set(norm(it.name), Number(v));
    }
    return { out, status: r.status };
  }

  // ---------- 商店精靈 ----------
  class StopRun extends Error {}
  let stopping = false;

  async function wizardOnce(name) {
    const body = new URLSearchParams({
      type: "process_wizard", feedset: "0", shopwizard: name, table: "shop",
      criteria: "exact", min_price: "0", max_price: String(MAX_PRICE),
    });
    const r = await fetch("/np-templates/ajax/wizard.php", {
      method: "POST", credentials: "same-origin", referrer: "https://www.neopets.com/shops/wizard.phtml",
      headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-Requested-With": "XMLHttpRequest" },
      body,
    });
    const text = await r.text();
    const doc = new DOMParser().parseFromString(text, "text/html");
    if (doc.querySelector(".wizard-faeriequest__2020") || /faerie quest/i.test(doc.body?.innerText || "") && !doc.querySelector(".wizard-results-grid"))
      return { quest: true };
    if (/too many searches/i.test(text)) {
      const m = (doc.body?.innerText || "").match(/in about (\d+) minutes?/i);
      return { banMin: m ? Number(m[1]) : 5 };
    }
    const sellers = [];
    doc.querySelectorAll(".wizard-results-grid li:not(.wizard-results-grid-header)").forEach((li) => {
      const a = li.querySelector("a");
      const price = num(li.querySelector(".wizard-results-price")?.textContent);
      if (!a || !price) return;
      sellers.push({ owner: a.textContent.trim(), link: a.getAttribute("href") || "", price, stock: num(li.querySelector("p")?.textContent) || 1 });
    });
    return { sellers };
  }

  async function waitBan(min) {
    const until = Date.now() + (min + 1) * 60000;
    while (Date.now() < until) {
      if (stopping) throw new StopRun("已停止");
      const s = Math.ceil((until - Date.now()) / 1000);
      status(`商店精靈暫時被鎖，${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} 後自動繼續（可以按停止）`);
      await sleep(1000);
    }
  }

  const loadWz = () => { try { return JSON.parse(GM_getValue(WZ_CACHE, "{}")); } catch { return {}; } };
  async function wizardSellers(name, onRound) {
    const cache = loadWz();
    const hit = cache[name];
    if (hit && Date.now() - hit.t < WZ_CACHE_MS) return { sellers: hit.s, cached: true };
    const seen = new Map();
    for (let i = 0; i < cfg.searches; i++) {
      if (stopping) throw new StopRun("已停止");
      onRound(i + 1);
      const res = await wizardOnce(name);
      if (res.quest) throw new StopRun("有仙子任務擋住商店精靈，先完成或放棄任務再來");
      if (res.banMin) { await waitBan(res.banMin); i--; continue; }
      res.sellers.forEach((x) => { if (!seen.has(x.owner)) seen.set(x.owner, x); });
      if (i < cfg.searches - 1) await sleep(rand(900, 1600));
    }
    const sellers = [...seen.values()].sort((a, b) => a.price - b.price);
    // 只留 30 分鐘內的快取，順便清掉舊的
    const fresh = {};
    for (const [k, v] of Object.entries(cache)) if (Date.now() - v.t < WZ_CACHE_MS) fresh[k] = v;
    fresh[name] = { s: sellers, t: Date.now() };
    GM_setValue(WZ_CACHE, JSON.stringify(fresh));
    return { sellers, cached: false };
  }

  // 最低價比後面幾家的平均低太多（< 75%），當成亂標的，丟掉
  function dropOutliers(list) {
    const a = [...list];
    while (a.length >= 2) {
      const next = a.slice(1, 5);
      const avg = next.reduce((s, x) => s + x.price, 0) / next.length;
      if (a[0].price >= avg * 0.75) break;
      a.shift();
    }
    return a;
  }

  function target(low) {
    const amt = Math.max(0, Number(cfg.cutAmount) || 0);
    const v = cfg.cutType === "pct" ? Math.floor(low * (100 - amt) / 100) : low - amt;
    return Math.min(MAX_PRICE, Math.max(1, Math.round(v)));
  }

  // ---------- 畫面 ----------
  const css = document.createElement("style");
  css.textContent = `
    .sap { max-width: 760px; margin: 10px auto; padding: 10px 14px; border: 2px solid #0d8a7a; border-radius: 10px; background: #f2fbf9;
      font: 13px/1.5 -apple-system, "PingFang TC", "Microsoft JhengHei", sans-serif; color: #222; }
    .sap h3 { margin: 0 0 6px; font-size: 15px; color: #0d6b5f; }
    .sap .rowz { display: flex; flex-wrap: wrap; gap: 6px 16px; align-items: center; margin: 4px 0; }
    .sap label { display: inline-flex; gap: 4px; align-items: center; cursor: pointer; }
    .sap input[type=number] { width: 70px; padding: 2px 4px; }
    .sap select { padding: 1px 2px; }
    .sap .go { margin-top: 6px; padding: 6px 18px !important; border: 0 !important; border-radius: 8px !important; background: #0d8a7a !important; color: #fff !important; font: 700 14px sans-serif; cursor: pointer; }
    .sap .go.stop { background: #c0392b !important; }
    .sap .st { margin-top: 6px; font-weight: 700; color: #0d6b5f; min-height: 1.4em; }
    .sap .st.err { color: #c0392b; }
    .sap table { width: 100%; border-collapse: collapse; margin-top: 6px; font-size: 12px; background: #fff; }
    .sap th, .sap td { padding: 3px 6px; border-bottom: 1px solid #dcefeb; text-align: left; vertical-align: top; }
    .sap th { background: #dff3ef; }
    .sap td.n { text-align: right; white-space: nowrap; }
    .sap .warn { background: #fff3d6; }
    .sap .src { color: #777; font-size: 11px; }
    .sap .force { border: 1px solid #c98a12; background: #fff; color: #a66d00; border-radius: 5px; cursor: pointer; font-size: 11px; }
    .sap .hint { color: #666; font-size: 11.5px; }
    input.sap-filled { background: #d6f5d6 !important; }
  `;
  document.head.appendChild(css);

  const box = document.createElement("div");
  box.className = "sap";
  box.innerHTML = `
    <h3>🏷️ 商店自動定價 1.0</h3>
    <div class="rowz">
      <span>範圍：<select data-k="scope"><option value="unpriced">只定沒標價的</option><option value="all">這頁全部重定</option></select></span>
      <label><input type="checkbox" data-k="whole">整間店（每一頁，需勾自動送出）</label>
    </div>
    <div class="rowz">
      <span>比最低價少 <input type="number" data-k="cutAmount" min="0"> <select data-k="cutType"><option value="np">NP</option><option value="pct">%</option></select></span>
      <span>每個物品查 <input type="number" data-k="searches" min="1" max="10" style="width:50px"> 次精靈</span>
    </div>
    <div class="rowz">
      <span>itemdb 市價低於 <input type="number" data-k="cheapSkip" min="0" style="width:80px"> NP 就直接用 itemdb 價（0＝關）</span>
    </div>
    <div class="rowz">
      <label><input type="checkbox" data-k="outlier">忽略亂標的超低價</label>
      <label><input type="checkbox" data-k="guard">砍超過一半先問我</label>
      <label><input type="checkbox" data-k="autoSubmit">自動按 Update</label>
    </div>
    <button type="button" class="go">開始定價</button>
    <div class="st"></div>
    <div class="out"></div>
    <div class="hint">自己的商店（${me || "沒抓到帳號"}）不算進最低價。商店精靈結果 30 分鐘內會重複使用。</div>`;
  app.parentNode.insertBefore(box, app);
  const stEl = box.querySelector(".st");
  const outEl = box.querySelector(".out");
  const goBtn = box.querySelector(".go");
  function status(t, err) { stEl.textContent = t; stEl.classList.toggle("err", !!err); }

  box.querySelectorAll("[data-k]").forEach((el) => {
    const k = el.dataset.k;
    if (el.type === "checkbox") el.checked = !!cfg[k]; else el.value = cfg[k];
    el.addEventListener("change", () => {
      cfg[k] = el.type === "checkbox" ? el.checked : el.type === "number" ? Number(el.value) || 0 : el.value;
      if (k === "searches") cfg[k] = Math.min(10, Math.max(1, cfg[k]));
      saveCfg();
    });
  });

  function renderTable(log) {
    if (!log.length) { outEl.innerHTML = ""; return; }
    const t = document.createElement("table");
    t.innerHTML = "<tr><th>物品</th><th>原價</th><th>新價</th><th>依據</th></tr>";
    for (const x of log) {
      const tr = document.createElement("tr");
      if (x.warn) tr.className = "warn";
      const cells = [x.name, x.before ? fmt(x.before) : "—", x.after ? fmt(x.after) : "—", ""];
      cells.forEach((c, i) => { const td = document.createElement("td"); td.textContent = c; if (i === 1 || i === 2) td.className = "n"; tr.appendChild(td); });
      const src = tr.lastChild;
      src.innerHTML = `<span class="src"></span>`;
      src.firstChild.textContent = x.note;
      if (x.link) {
        const a = document.createElement("a");
        a.href = x.link; a.target = "_blank"; a.rel = "noopener"; a.textContent = " 看店";
        src.appendChild(a);
      }
      if (x.warn && x.field && !x.forced) {
        const b = document.createElement("button");
        b.type = "button"; b.className = "force"; b.textContent = "照填";
        b.onclick = () => {
          const el = fieldEl(x.field);
          if (el) { setInput(el, x.after); el.classList.add("sap-filled"); x.forced = true; b.remove(); }
        };
        src.appendChild(document.createTextNode(" "));
        src.appendChild(b);
      }
      t.appendChild(tr);
    }
    outEl.replaceChildren(t);
  }

  // ---------- 主流程 ----------
  async function pricePage(run) {
    const rows = readRows().filter((r) => run.cfg.scope === "all" || r.current === 0);
    if (!rows.length) return 0;
    status(`查 itemdb 市價（${rows.length} 件）…`);
    const { out: idb, status: st } = await itemdbPrices(rows);
    if (st === 401 || st === 403) status("itemdb 要先驗證：開一次 itemdb.com.br 再重跑。這次只用商店精靈。", true);
    let filled = 0;
    for (let i = 0; i < rows.length; i++) {
      if (stopping) break;
      const row = rows[i];
      const head = `(${i + 1}/${rows.length}) ${row.name}`;
      const ref = idb.get(norm(row.name)) || 0;
      const entry = { name: row.name, before: row.current, after: 0, note: "", field: row.field };
      let low = 0;
      let usedWizard = false;
      if (ref && cfg.cheapSkip > 0 && ref < cfg.cheapSkip) {
        low = ref;
        entry.note = `itemdb ${fmt(ref)}（便宜貨不查精靈）`;
      } else {
        status(head + "：查商店精靈…");
        const { sellers, cached } = await wizardSellers(row.name, (k) => status(`${head}：商店精靈第 ${k}/${cfg.searches} 次`));
        usedWizard = !cached;
        let list = sellers.filter((s) => s.owner.toLowerCase() !== me);
        if (cfg.outlier) list = dropOutliers(list);
        if (list.length && ref && list.length < 3 && list[0].price > ref * 2) {
          // 只看到一兩家而且比 itemdb 貴一倍以上，通常是亂標的高價（例如 999,999），改用 itemdb
          low = ref;
          entry.note = `精靈只看到 ${list.length} 家高價（${fmt(list[0].price)}），改用 itemdb ${fmt(ref)}`;
        } else if (list.length) {
          low = list[0].price;
          entry.link = list[0].link;
          entry.note = `精靈最低 ${fmt(low)}（${list[0].owner}，共 ${list.length} 家${cached ? "，快取" : ""}）`;
        } else if (ref) {
          low = ref;
          entry.note = `精靈沒人賣，用 itemdb ${fmt(ref)}`;
        }
      }
      if (!low) {
        entry.note = "精靈和 itemdb 都查不到，跳過";
      } else {
        entry.after = target(low);
        const tooLow = (ref && entry.after < ref * 0.5) || (row.current && entry.after < row.current * 0.5);
        if (cfg.guard && tooLow) {
          entry.warn = true;
          entry.note += "　⚠ 砍超過一半，沒填";
        } else if (entry.after !== row.current) {
          if (ref && entry.after > ref * 2) entry.note += `（比 itemdb ${fmt(ref)} 高很多，可能 itemdb 過時）`;
          const el = fieldEl(row.field);
          if (el) { setInput(el, entry.after); el.classList.add("sap-filled"); filled++; }
        } else entry.note += "（價格不變）";
      }
      run.log.push(entry);
      renderTable(run.log);
      if (usedWizard && i < rows.length - 1 && !stopping) await sleep(rand(1200, 2400));
    }
    return filled;
  }

  async function clickUpdate() {
    const btn = document.querySelector("#market-your-update");
    if (!btn) return false;
    for (let t = 0; t < 30 && btn.disabled; t++) await sleep(100);
    if (btn.disabled) return false;
    btn.click();
    for (let t = 0; t < 150; t++) { await sleep(100); if (!btn.isConnected || btn.disabled) return true; }
    return false;
  }

  const pageLim = () => Number(new URLSearchParams(location.search).get("lim")) || 30;
  const hasNext = () => !!document.querySelector("a.mkt-pagination-next");

  async function start(resume) {
    stopping = false;
    goBtn.textContent = "停止";
    goBtn.classList.add("stop");
    const run = resume || { cfg: { ...cfg }, log: [], t: Date.now() };
    renderTable(run.log);
    try {
      // 等商店列表載入（頁面是 Vue 畫的）
      for (let t = 0; t < 50 && !readRows().length; t++) await sleep(200);
      const filled = await pricePage(run);
      if (stopping) { status(`已停止，填了 ${filled} 件，Update 你自己按。`); GM_setValue(RUN_KEY, ""); return; }
      const multi = run.cfg.whole && run.cfg.autoSubmit;
      if (run.cfg.autoSubmit && filled) {
        status(`這頁填了 ${filled} 件，送出中…`);
        if (multi) GM_setValue(RUN_KEY, JSON.stringify({ ...run, next: pageLim() + 30, t: Date.now() }));
        const ok = await clickUpdate();
        if (!ok) { GM_setValue(RUN_KEY, ""); status("Update 按鈕沒反應，價格已填好，請自己檢查後按 Update。", true); return; }
      }
      if (multi && hasNext()) {
        GM_setValue(RUN_KEY, JSON.stringify({ ...run, next: pageLim() + 30, t: Date.now() }));
        status("這頁完成，前往下一頁…");
        await sleep(rand(1500, 2500));
        location.href = `/market.phtml?type=your&order_by=id&lim=${pageLim() + 30}`;
        return;
      }
      GM_setValue(RUN_KEY, "");
      const changed = run.log.filter((x) => x.after && !x.warn && x.after !== x.before).length;
      const warned = run.log.filter((x) => x.warn).length;
      status(`完成：改了 ${changed} 件${warned ? `，${warned} 件砍太多先沒填（黃色列）` : ""}` +
        (run.cfg.autoSubmit ? "，已送出。" : "，綠色格子確認後按 Update。"));
    } catch (e) {
      GM_setValue(RUN_KEY, "");
      if (e instanceof StopRun) status(e.message, true);
      else { console.error("[商店自動定價]", e); status("出錯了：" + e.message, true); }
    } finally {
      goBtn.textContent = "開始定價";
      goBtn.classList.remove("stop");
      stopping = false;
    }
  }

  goBtn.addEventListener("click", () => {
    if (goBtn.classList.contains("stop")) { stopping = true; status("停止中…"); return; }
    start(null);
  });

  // 整間店模式：換頁後接著跑（20 分鐘內、而且是預定的那一頁）
  try {
    const saved = JSON.parse(GM_getValue(RUN_KEY, "") || "null");
    if (saved && Date.now() - saved.t < 20 * 60000) {
      if (pageLim() === saved.next) { status("接著定下一頁…"); start(saved); }
      else if (/process_market/.test(document.referrer) || pageLim() === 30) {
        // 送出後被導回第一頁 → 跳到預定的下一頁
        location.href = `/market.phtml?type=your&order_by=id&lim=${saved.next}`;
      }
    } else if (saved) GM_setValue(RUN_KEY, "");
  } catch { GM_setValue(RUN_KEY, ""); }
})();
