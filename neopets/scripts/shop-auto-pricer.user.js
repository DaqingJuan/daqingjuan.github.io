// ==UserScript==
// @name         商店自動定價
// @namespace    tony-neopets
// @version      1.9.2
// @description  自己的商店頁（Your Shop）一鍵定價：以 itemdb 市價為準，比市價低或高幾 NP／幾 %，可全部品項同一設定或依種類（食品、服飾、書籍…）分開設；原價跟 itemdb 差太多的先不填，可一鍵查商店精靈確認。比原價砍一半以上會先擋下來，預設只填好、不送出。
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
// 商店自動定價
// - 市價＝itemdb 價（不查商店精靈，不會被鎖，30 件幾秒跑完）
// - 規則：比市價 低／高 幾 NP 或幾 %；可全部品項同一設定，或依種類（食品、服飾、書籍、戰鬥…）分開設、勾要不要定
// - 防呆：新價格比 itemdb 價或你原本的價格低一半以上，先不填，列成黃色讓你按「照填」
// - 黃色列有「精靈查 8 次」：查商店精靈 8 次列出最低幾家，核對後可以按「用精靈價」改用精靈最低價套同一個規則
// - v1.5：精靈查完下面多一個「自己定價」輸入格，打數字按填入（或 Enter）就填進那件商品的價格欄
// - v1.4：進商店頁發現沒標價（0 NP）的新上架商品，自動照目前規則填好價格（只填不送出），也有「只定沒標價的」按鈕
// - v1.9.1：價值標籤預設改為關閉（行情顯示交給獨立腳本「物品行情顯示」，兩邊同時開會每件商品出現兩個標籤）；要用的話在面板勾選「顯示 itemdb 價值標籤」。
// - v1.9：每件商品旁多一個 itemdb 價值標籤（市價、你標的價、差幾 %，連結到 itemdb），可取代 Karla 的價格顯示腳本在這頁的用途。
//   查價失敗會自動重試 3 次、不把失敗存起來；「查不到行情」和「查價失敗」分開顯示；面板有「重新查價」鈕。
//   只存「有價格」的結果（1 小時），不會像舊腳本那樣把失敗當成價格 0 存 24 小時，整排顯示「?」。
// - v1.8：拿掉 v1.7 的精靈分級模式，回到 itemdb 加減 NP／%；你原本的價格跟 itemdb 差超過設定 %（預設 20%）先不填，
//   列成黃色，按「精靈查 N 次」看實際行情（次數可設，預設 6 次，結果暫存 1 小時），再選照填／用精靈價／自己定價。
// - 送出：預設只把價格填進格子（變綠色），「Update」你自己按；勾「自動按 Update」才會幫你按，整間店多頁模式也要勾這個
// 第一次用前，先在同一個 Chrome 打開 https://itemdb.com.br 一次（通過驗證）。

(function () {
  "use strict";

  const app = document.querySelector("#market-your-app");
  if (!app) return;

  // ---------- 設定 ----------
  const CFG_KEY = "sap-config";
  const RUN_KEY = "sap-run";
  const MAX_PRICE = 999999;
  const DEFAULTS = {
    scope: "unpriced",   // unpriced：只定沒標價的；all：這頁全部
    whole: false,        // 整間店（多頁）
    perGroup: false,     // false：全部品項同一設定；true：依種類分開設
    rule: { dir: "down", amt: 1, unit: "np" },   // 比市價 低(down)/高(up) 幾 NP(np)/%(pct)
    groups: {},          // 每個種類自己的設定 { food: { on, dir, amt, unit }, ... }
    guard: true,         // 比原價低一半以上先擋下來
    autoSubmit: false,
    autoUnpriced: true,  // 進頁面發現沒標價的商品，自動填好（不送出）
    gapOn: true,         // 原價跟 itemdb 差太多先不填
    gapPct: 20,          // 差幾 % 算太多
    wzRounds: 6,         // 「精靈查」每件查幾次
    valTags: false,      // 每件商品旁顯示 itemdb 價值標籤（預設關：行情顯示交給「物品行情顯示」腳本）
  };
  const cfg = (() => { try { return { ...DEFAULTS, ...JSON.parse(GM_getValue(CFG_KEY, "{}")) }; } catch { return { ...DEFAULTS }; } })();
  const saveCfg = () => GM_setValue(CFG_KEY, JSON.stringify(cfg));
  // 1.0 的舊設定（cutType / cutAmount）轉成新格式
  if (cfg.cutAmount != null) { cfg.rule = { dir: "down", amt: cfg.cutAmount, unit: cfg.cutType === "pct" ? "pct" : "np" }; delete cfg.cutAmount; delete cfg.cutType; saveCfg(); }

  // ---------- 種類分組（Neopets 的類型分得很細，歸成大類）----------
  const GROUPS = [
    ["food", "食品類", /food|candy|baked|hot ?dog|slushie|drink|pizza|sushi|ice cream|soup|fruit|vegetable|cheese|meat|sandwich|omelette|jelly|pastr|chocolate|cereal|bread|coffee|smoothie|borovan|cake|cookie|pie|dessert|burger|sweet|snack|cuisine|cooking|negg|tea|juice|gum|lolly|noodle|pasta|salad|taco|fish|cocktail|milk|grain|bean|sauce|toast/i],
    ["clothes", "服飾類", /cloth|wearable|hat|shirt|shoe|dress|wig|jewel|accessor|costume|garb|wardrobe/i],
    ["book", "書籍類", /book|scroll|tablet|comic|magazine|tome|novel|journal/i],
    ["battle", "戰鬥類", /battle|defen[cs]e|weapon|armou?r|shield|bomb/i],
    ["toy", "玩具／絨毛", /toy|plush|doll|usuki|ball|puzzle/i],
    ["petpet", "寵物的寵物", /petpet/i],
    ["medicine", "藥品／美容", /medicine|potion|grooming|healing|cure|soap|brush|shampoo|lotion/i],
    ["codestone", "符石", /codestone/i],
    ["collect", "收藏品", /stamp|card|coin|collect|charm|dubloon|trophy/i],
    ["garden", "園藝／工具", /garden|tool|shovel|seed|plant/i],
    ["other", "其他", /.*/],
  ];
  const groupOf = (type) => (GROUPS.find(([, , re]) => re.test(type || "")) || GROUPS[GROUPS.length - 1])[0];
  const groupName = (k) => (GROUPS.find((g) => g[0] === k) || [, "其他"])[1];
  function ruleFor(c, type) {
    if (!c.perGroup) return { on: true, ...c.rule };
    const g = c.groups[groupOf(type)];
    return g ? { ...c.rule, ...g } : { on: false, ...c.rule };
  }
  const ruleText = (r) => `${r.dir === "up" ? "高" : "低"} ${fmt(r.amt)}${r.unit === "pct" ? "%" : " NP"}`;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const rand = (a, b) => a + Math.random() * (b - a);
  const num = (s) => Number(String(s || "").replace(/[^\d]/g, "")) || 0;
  const fmt = (n) => Number(n).toLocaleString("en-US");
  const norm = (s) => String(s).replace(/\s+/g, " ").trim().toLowerCase();


  // ---------- 讀商店列表 ----------
  function readRows() {
    return [...app.querySelectorAll(".np-table-tbody tr")].map((tr) => {
      const name = tr.querySelector(".market-your-item__name")?.textContent.trim();
      const input = tr.querySelector('input[name^="cost_"]');
      const img = tr.querySelector(".market-your-item__img")?.getAttribute("src") || "";
      if (!name || !input) return null;
      const type = (tr.querySelector(".market-your-item__meta")?.textContent || "").replace(/^\s*Type:\s*/i, "").trim();
      return { name, type, field: input.name, current: num(input.value), img: (img.match(/([^/]+)\.(gif|png|jpe?g)/i) || [])[1] || "" };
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
      if (v) out.set(norm(it.name), { price: Number(v), slug: it.slug || "" });
    }
    return { out, status: r.status };
  }

  class StopRun extends Error {}

  // ---------- 商店精靈（只在黃色列按「精靈查 8 次」時才用）----------
  const wzRounds = () => Math.min(8, Math.max(1, Number(cfg.wzRounds) || 6));
  const me = (() => {
    const m = [...document.scripts].map((x) => x.textContent).join("\n").match(/appInsightsUserName\s*=\s*['"]([^'"]+)/);
    if (m) return m[1].toLowerCase();
    const w = document.querySelector(".nav-profile-dropdown-text");
    const m2 = w && w.textContent.match(/Welcome,\s*(\S+)/i);
    return m2 ? m2[1].toLowerCase() : "";
  })();
  async function wizardOnce(name) {
    const r = await fetch("/np-templates/ajax/wizard.php", {
      method: "POST", credentials: "same-origin", referrer: "https://www.neopets.com/shops/wizard.phtml",
      headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-Requested-With": "XMLHttpRequest" },
      body: new URLSearchParams({ type: "process_wizard", feedset: "0", shopwizard: name, table: "shop", criteria: "exact", min_price: "0", max_price: String(MAX_PRICE) }),
    });
    const text = await r.text();
    const doc = new DOMParser().parseFromString(text, "text/html");
    if (doc.querySelector(".wizard-faeriequest__2020")) return { err: "有仙子任務擋住商店精靈，先完成或放棄任務" };
    if (/too many searches/i.test(text)) {
      const m = (doc.body?.innerText || "").match(/in about (\d+) minutes?/i);
      return { err: `商店精靈暫時被鎖${m ? `，約 ${m[1]} 分鐘後再試` : ""}` };
    }
    const sellers = [];
    doc.querySelectorAll(".wizard-results-grid li:not(.wizard-results-grid-header)").forEach((li) => {
      const a = li.querySelector("a");
      const price = num(li.querySelector(".wizard-results-price")?.textContent);
      if (a && price) sellers.push({ owner: a.textContent.trim(), link: a.getAttribute("href") || "", price, stock: num(li.querySelector("p")?.textContent) || 1 });
    });
    return { sellers };
  }
  // 查 8 次、合併賣家（排除自己），由便宜到貴
  async function wizardCheck(name, onRound, rounds = wzRounds()) {
    const seen = new Map();
    let err = "";
    for (let i = 1; i <= rounds; i++) {
      if (stopping) break;
      onRound(i);
      const res = await wizardOnce(name);
      if (res.err) { err = res.err; break; }
      res.sellers.forEach((x) => { if (x.owner.toLowerCase() !== me && !seen.has(x.owner)) seen.set(x.owner, x); });
      if (i < rounds) await sleep(rand(1800, 3200));
    }
    return { sellers: [...seen.values()].sort((a, b) => a.price - b.price), err };
  }
  let stopping = false;

  // 精靈結果暫存 1 小時（重跑不用再查）
  const WZ_CACHE_KEY = "sap-wz-cache";
  const WZ_CACHE_MS = 60 * 60 * 1000;
  const wzCache = (() => { try { return JSON.parse(GM_getValue(WZ_CACHE_KEY, "{}")); } catch { return {}; } })();
  for (const k in wzCache) if (Date.now() - wzCache[k].t > WZ_CACHE_MS) delete wzCache[k];
  const saveWz = () => { try { GM_setValue(WZ_CACHE_KEY, JSON.stringify(wzCache)); } catch {} };

  function target(low, r) {
    const amt = Math.max(0, Number(r.amt) || 0);
    const sign = r.dir === "up" ? 1 : -1;
    const v = r.unit === "pct" ? (sign > 0 ? Math.ceil(low * (100 + amt) / 100) : Math.floor(low * (100 - amt) / 100)) : low + sign * amt;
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
    .sap .go { margin-top: 6px; padding: 6px 18px !important; border: 0 !important; border-radius: 8px !important; background: #0d8a7a !important; color: #fff !important; -webkit-text-fill-color: #fff !important; text-shadow: none !important; font: 700 14px sans-serif; cursor: pointer; }
    .sap .go.stop { background: #c0392b !important; }
    .sap .go2 { margin-left: 6px; background: #fff !important; color: #0d6b5f !important; -webkit-text-fill-color: #0d6b5f !important; border: 2px solid #0d8a7a !important; }
    .sap .st { margin-top: 6px; font-weight: 700; color: #0d6b5f; min-height: 1.4em; }
    .sap .st.err { color: #c0392b; }
    .sap table { width: 100%; border-collapse: collapse; margin-top: 6px; font-size: 12px; background: #fff; }
    .sap th, .sap td { padding: 3px 6px; border-bottom: 1px solid #dcefeb; text-align: left; vertical-align: top; }
    .sap th { background: #dff3ef; }
    .sap td.n { text-align: right; white-space: nowrap; }
    .sap .warn { background: #fff3d6; }
    .sap .src { color: #777; font-size: 11px; }
    .sap .force { border: 1px solid #8a5a00 !important; background: #a66d00 !important; color: #fff !important; -webkit-text-fill-color: #fff !important;
      text-shadow: none !important; font-weight: 700 !important; border-radius: 5px !important; padding: 2px 8px !important; cursor: pointer; font-size: 12px !important; line-height: 1.4 !important; }
    .sap .force:hover:not(:disabled) { background: #8a5a00 !important; }
    .sap .force:disabled { opacity: .6; cursor: default; }
    .sap tr.wzres td { background: #fffaf0; font-size: 12px; }
    .sap tr.wzres ol { margin: 2px 0 4px 18px; padding: 0; }
    .sap tr.wzres .own { margin-top: 6px; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    .sap tr.wzres .own input { width: 110px; padding: 3px 6px; border: 2px solid #a66d00; border-radius: 5px; font-size: 13px; }
    .sap tr.wzres .own .ok { color: #1f7a3a; font-weight: 700; }
    .sap .hint { color: #666; font-size: 11.5px; }
    .sap .disc { margin-top: 6px; padding: 5px 8px; border-radius: 6px; background: #fff4d6; color: #7a4b00; -webkit-text-fill-color: #7a4b00; font-size: 12px; }
    .sap .grp table td { vertical-align: middle; }
    .sap .grp tr.none { opacity: .45; }
    .sap .grp .types { color: #777; font-size: 11px; }
    input.sap-filled { background: #d6f5d6 !important; }
    .sap .vrow .vre { padding: 1px 10px !important; border: 1.5px solid #0d8a7a !important; border-radius: 6px !important; background: #fff !important; color: #0d6b5f !important; -webkit-text-fill-color: #0d6b5f !important; text-shadow: none !important; font-size: 12px !important; cursor: pointer; }
    .sap .vrow .vst { color: #555; font-size: 12px; }
    .sap .vrow .vst.err { color: #c0392b; font-weight: 700; }
    .sap-val { display: inline-block; margin-top: 3px; padding: 1px 8px; border-radius: 6px; border: 1.5px solid #888; background: #f4f4f4; color: #444; font: 700 12px/1.5 sans-serif; text-decoration: none; }
    .sap-val.v-ok { border-color: #1f9d55; background: #e3f6ea; color: #14683a; }
    .sap-val.v-low { border-color: #d98a00; background: #fff1d6; color: #8a5600; }
    .sap-val.v-high { border-color: #d0453a; background: #fde6e3; color: #9c2c23; }
    .sap-val.v-new { border-color: #2c6fd6; background: #e4eefc; color: #1f4f9e; }
    .sap-val.v-fail { border-color: #c0392b; background: #fde6e3; color: #9c2c23; }
  `;
  document.head.appendChild(css);

  const box = document.createElement("div");
  box.className = "sap";
  box.innerHTML = `
    <h3>🏷️ 商店自動定價 1.9.1</h3>
    <div class="rowz vrow">
      <label><input type="checkbox" data-k="valTags">顯示 itemdb 價值標籤</label>
      <button type="button" class="vre">重新查價</button>
      <span class="vst"></span>
    </div>
    <div class="rowz">
      <span>範圍：<select data-k="scope"><option value="unpriced">只定沒標價的</option><option value="all">這頁全部重定</option></select></span>
      <label><input type="checkbox" data-k="whole">整間店（每一頁，需勾自動送出）</label>
    </div>
    <div class="rowz">
      <span>品項：<select class="pg"><option value="0">全部品項同一設定</option><option value="1">依種類分開設定</option></select></span>
      <span class="uni">比 itemdb 市價 ${ruleInputs("uni")}</span>
    </div>
    <div class="grp"></div>
    <div class="rowz">
      <label><input type="checkbox" data-k="guard">比 itemdb 或原價低一半以上先問我</label>
      <label><input type="checkbox" data-k="gapOn">原價跟 itemdb 差 <input type="number" data-k="gapPct" min="1" style="width:46px">% 以上先問我</label>
      <span>精靈查 <input type="number" data-k="wzRounds" min="1" max="8" style="width:46px"> 次</span>
      <label><input type="checkbox" data-k="autoSubmit">自動按 Update</label>
      <label><input type="checkbox" data-k="autoUnpriced">進頁面自動填沒標價的</label>
    </div>
    <button type="button" class="go">開始定價</button>
    <button type="button" class="go go2">只定沒標價的</button>
    <div class="disc">⚠ 定價依 itemdb／商店精靈的參考價，可能有延遲，買賣前請再到商店精靈自行確認。送出前請逐項看過綠色格子。</div>
    <div class="st"></div>
    <div class="out"></div>
    <div class="hint">市價用 itemdb，幾秒跑完；只有黃色列按「精靈查」才會查商店精靈。第一次用前先在同一個 Chrome 打開 <a href="https://itemdb.com.br" target="_blank" rel="noopener">itemdb.com.br</a> 一次。</div>`;
  app.parentNode.insertBefore(box, app);
  const stEl = box.querySelector(".st");
  const outEl = box.querySelector(".out");
  const goBtn = box.querySelector(".go");
  function status(t, err) { stEl.textContent = t; stEl.classList.toggle("err", !!err); }

  // 比市價 低/高 幾 NP/% 的三個輸入框
  function ruleInputs(id) {
    return `<select data-r="dir" data-g="${id}"><option value="down">低</option><option value="up">高</option></select>` +
      ` <input type="number" data-r="amt" data-g="${id}" min="0" style="width:60px">` +
      ` <select data-r="unit" data-g="${id}"><option value="np">NP</option><option value="pct">%</option></select>`;
  }
  function bindRule(root) {
    root.querySelectorAll("[data-r]").forEach((el) => {
      const g = el.dataset.g, k = el.dataset.r;
      const obj = () => g === "uni" ? cfg.rule : (cfg.groups[g] = cfg.groups[g] || { on: false, ...cfg.rule });
      el.value = obj()[k];
      el.addEventListener("change", () => { obj()[k] = k === "amt" ? Math.max(0, Number(el.value) || 0) : el.value; saveCfg(); });
    });
  }
  bindRule(box.querySelector(".uni"));

  // 依種類分開設定的表格：列出這頁有哪些種類、各幾件
  const grpEl = box.querySelector(".grp");
  const pgSel = box.querySelector(".pg");
  function renderGroups() {
    const rows = readRows();
    const count = {}, types = {};
    rows.forEach((r) => { const g = groupOf(r.type); count[g] = (count[g] || 0) + 1; (types[g] = types[g] || new Set()).add(r.type || "?"); });
    const t = document.createElement("table");
    t.innerHTML = "<tr><th>定價</th><th>種類（這頁件數）</th><th>比 itemdb 市價</th></tr>";
    for (const [k, label] of GROUPS) {
      if (!cfg.groups[k]) cfg.groups[k] = { on: !!count[k], ...cfg.rule };
      const tr = document.createElement("tr");
      if (!count[k]) tr.className = "none";
      tr.innerHTML = `<td><input type="checkbox"></td><td><b></b> <span class="types"></span></td><td>${ruleInputs(k)}</td>`;
      tr.querySelector("b").textContent = `${label}（${count[k] || 0}）`;
      tr.querySelector(".types").textContent = types[k] ? [...types[k]].join("、") : "";
      const cb = tr.querySelector("input[type=checkbox]");
      cb.checked = !!cfg.groups[k].on;
      cb.addEventListener("change", () => { cfg.groups[k].on = cb.checked; saveCfg(); });
      t.appendChild(tr);
    }
    grpEl.replaceChildren(t);
    bindRule(grpEl);
    saveCfg();
  }
  function syncMode() {
    pgSel.value = cfg.perGroup ? "1" : "0";
    box.querySelector(".uni").hidden = !!cfg.perGroup;
    grpEl.hidden = !cfg.perGroup;
    if (cfg.perGroup) renderGroups();
  }
  pgSel.addEventListener("change", () => { cfg.perGroup = pgSel.value === "1"; saveCfg(); syncMode(); });
  // 只定沒標價的：不管「範圍」設定，也不換頁、不自動送出
  const UNPRICED_ONLY = { scope: "unpriced", whole: false, autoSubmit: false };
  let resuming = false;
  let running = false;
  // 列表是頁面之後才畫出來的，等它出現再更新種類表；有沒標價的新商品就自動填好
  (async () => {
    await sleep(300); // 讓下面的程式先跑完（running 等變數要先宣告好）
    for (let t = 0; t < 50 && !readRows().length; t++) await sleep(200);
    syncMode();
    if (resuming || !cfg.autoUnpriced || running) return;
    const n = readRows().filter((r) => r.current === 0 && ruleFor(cfg, r.type).on).length;
    if (n) { status(`發現 ${n} 件沒標價的商品，自動填價中…`); start(null, UNPRICED_ONLY, true); }
  })();

  box.querySelectorAll("[data-k]").forEach((el) => {
    const k = el.dataset.k;
    if (el.type === "checkbox") el.checked = !!cfg[k]; else el.value = cfg[k];
    el.addEventListener("change", () => {
      cfg[k] = el.type === "checkbox" ? el.checked : el.type === "number" ? Number(el.value) || 0 : el.value;
      saveCfg();
    });
  });

  // ---------- itemdb 價值標籤（每件商品旁顯示市價、你標的價、差幾 %）----------
  // 和 Karla 的價格顯示腳本不同：只把「查到價格」的結果存起來（1 小時），查價失敗不存、自動重試，「查不到行情」和「查價失敗」分開顯示。
  const VAL_KEY = "sap-valcache-v1";
  const VAL_TTL = 24 * 60 * 60 * 1000; // 留一天，打開頁面直接顯示不用重查
  const valCache = (() => {
    try {
      const o = JSON.parse(GM_getValue(VAL_KEY, "{}")) || {}, now = Date.now();
      for (const k of Object.keys(o)) if (!o[k] || !o[k].p || now - o[k].ts > VAL_TTL) delete o[k];
      return o;
    } catch { return {}; }
  })();
  const saveValCache = () => { try { GM_setValue(VAL_KEY, JSON.stringify(valCache)); } catch {} };
  const valState = new Map(); // key → { st: "val" | "none" | "fail" | "load", p, slug }
  const vstEl = box.querySelector(".vst");
  const vkey = (name, img) => norm(name) + "|" + img;
  function valRows() {
    return [...app.querySelectorAll(".np-table-tbody tr")].map((tr) => {
      const name = tr.querySelector(".market-your-item__name")?.textContent.trim();
      const input = tr.querySelector('input[name^="cost_"]');
      const src = tr.querySelector(".market-your-item__img")?.getAttribute("src") || "";
      const img = (src.match(/([^/]+)\.(gif|png|jpe?g)/i) || [])[1] || "";
      return name && input ? { tr, name, input, img, key: vkey(name, img) } : null;
    }).filter(Boolean);
  }
  function paintVal(r) {
    const info = r.tr.querySelector(".market-your-item__info");
    if (!info) return;
    let b = r.tr.querySelector(".sap-val");
    if (!cfg.valTags) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement("a"); b.className = "sap-val"; b.target = "_blank"; b.rel = "noopener"; info.appendChild(b); }
    const v = valState.get(r.key) || { st: "load" };
    let cls = "sap-val", text = "", href = "";
    if (v.st === "val") {
      const cur = num(r.input.value);
      href = v.slug ? `https://itemdb.com.br/item/${v.slug}` : "";
      text = `itemdb ${fmt(v.p)}`;
      if (!cur) { cls += " v-new"; text += "｜尚未標價"; }
      else {
        const pct = Math.round((cur / v.p - 1) * 100);
        text += `｜你標 ${fmt(cur)}（${pct >= 0 ? "+" : ""}${pct}%）`;
        cls += cur > v.p * 1.2 ? " v-high" : cur < v.p * 0.8 ? " v-low" : " v-ok";
      }
    } else if (v.st === "none") text = "itemdb 沒有行情";
    else if (v.st === "fail") { cls += " v-fail"; text = "查價失敗，按上方「重新查價」"; }
    else text = "查價中…";
    b.className = cls; b.textContent = text;
    if (href) b.href = href; else b.removeAttribute("href");
  }
  let valBusy = false;
  async function loadVals(force) {
    if (!cfg.valTags || valBusy) return;
    const rows = valRows();
    if (!rows.length) return;
    valBusy = true;
    try {
      const need = [];
      for (const r of rows) {
        const c = !force && valCache[r.key];
        if (c) valState.set(r.key, { st: "val", p: c.p, slug: c.slug });
        else { valState.set(r.key, { st: "load" }); need.push(r); }
        paintVal(r);
      }
      if (need.length) {
        vstEl.textContent = `查 itemdb 價格（${need.length} 件）…`; vstEl.classList.remove("err");
        let res = null, tries = 0;
        for (const wait of [0, 2000, 6000]) {
          if (wait) await sleep(wait);
          tries++;
          res = await itemdbPrices(need.slice(0, 80));
          if (res.status === 200) break;
        }
        if (res.status === 200) {
          for (const r of need) {
            const hit = res.out.get(norm(r.name));
            if (hit) { valCache[r.key] = { p: hit.price, slug: hit.slug, ts: Date.now() }; valState.set(r.key, { st: "val", p: hit.price, slug: hit.slug }); }
            else valState.set(r.key, { st: "none" }); // 查成功但 itemdb 沒這件的價格：不存，下次還會再問
          }
          saveValCache();
        } else {
          for (const r of need) valState.set(r.key, { st: "fail" }); // 失敗：不存任何東西
          vstEl.textContent = `查價失敗（HTTP ${res.status || "連線失敗"}），已重試 ${tries} 次。到 itemdb.com.br 驗證一次再按「重新查價」。`;
          vstEl.classList.add("err");
        }
      }
      rows.forEach(paintVal);
      const all = rows.map((r) => valState.get(r.key) || {});
      const ok = all.filter((x) => x.st === "val").length, none = all.filter((x) => x.st === "none").length, fail = all.filter((x) => x.st === "fail").length;
      if (!fail) { vstEl.classList.remove("err"); vstEl.textContent = `價值標籤：${ok} 件有行情` + (none ? `，${none} 件 itemdb 沒行情` : ""); }
    } finally { valBusy = false; }
  }
  function refreshVals() {
    if (!cfg.valTags) { valRows().forEach(paintVal); vstEl.textContent = "價值標籤已關閉"; return; }
    const rows = valRows();
    const fresh = rows.filter((r) => !valState.has(r.key));
    if (fresh.length) loadVals(false); else rows.forEach(paintVal);
  }
  box.querySelector(".vre").addEventListener("click", () => { for (const k of [...valState.keys()]) valState.delete(k); loadVals(true); });
  box.querySelector('[data-k="valTags"]').addEventListener("change", () => { if (cfg.valTags) { valState.clear(); loadVals(false); } else refreshVals(); });
  app.addEventListener("input", (e) => {
    if (!e.target.matches || !e.target.matches('input[name^="cost_"]')) return;
    const r = valRows().find((x) => x.input === e.target);
    if (r) paintVal(r);
  });
  { // 列表是之後才畫出來的、換頁／排序也會重畫：變動後稍等再補標籤（只看列表本身的變動，自己加的標籤不算）
    let timer = null;
    new MutationObserver((muts) => {
      if (muts.every((m) => [...m.addedNodes, ...m.removedNodes].every((n) => n.nodeType === 1 && n.classList && (n.classList.contains("sap-val") || n.classList.contains("idb-price-badge"))))) return;
      clearTimeout(timer); timer = setTimeout(refreshVals, 500);
    }).observe(app, { childList: true, subtree: true });
    (async () => { for (let t = 0; t < 50 && !valRows().length; t++) await sleep(200); refreshVals(); })();
  }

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
        a.href = x.link; a.target = "_blank"; a.rel = "noopener"; a.textContent = " itemdb";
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
      if (x.warn && x.field) {
        const w = document.createElement("button");
        w.type = "button"; w.className = "force"; w.textContent = `精靈查 ${wzRounds()} 次`;
        w.onclick = () => wizardRow(x, tr, w);
        src.appendChild(document.createTextNode(" "));
        src.appendChild(w);
        if (x.wz) showWizard(x, tr);
      }
    }
    outEl.replaceChildren(t);
  }

  async function wizardRow(x, tr, btn) {
    btn.disabled = true;
    const hit = wzCache[x.name];
    let res;
    if (hit && Date.now() - hit.t < WZ_CACHE_MS) res = { sellers: hit.sellers, err: "" };
    else {
      res = await wizardCheck(x.name, (i) => (btn.textContent = `查詢中 ${i}/${wzRounds()}…`));
      if (!res.err) { wzCache[x.name] = { t: Date.now(), sellers: res.sellers.slice(0, 10) }; saveWz(); }
    }
    btn.textContent = `精靈查 ${wzRounds()} 次`;
    btn.disabled = false;
    x.wz = res;
    showWizard(x, tr);
  }
  // 在那一列下面列出精靈結果，和 itemdb、原價比較
  function showWizard(x, tr) {
    if (tr.nextSibling && tr.nextSibling.classList?.contains("wzres")) tr.nextSibling.remove();
    const { sellers, err } = x.wz;
    const row = document.createElement("tr");
    row.className = "wzres";
    const td = document.createElement("td");
    td.colSpan = 4;
    row.appendChild(td);
    const head = document.createElement("div");
    if (!sellers.length) {
      head.textContent = err ? `商店精靈：${err}` : `商店精靈查 ${wzRounds()} 次都沒人賣。`;
      td.appendChild(head);
    } else {
      const low = sellers[0].price;
      const cmp = (v, label) => v ? `，${label} ${fmt(v)}（精靈最低是它的 ${Math.round(low / v * 100)}%）` : "";
      head.textContent = `商店精靈最低 ${fmt(low)}（共 ${sellers.length} 家）` + cmp(x.ref, "itemdb") + cmp(x.before, "你原價") + (err ? `　※ ${err}，只查到一部分` : "");
      td.appendChild(head);
      const ol = document.createElement("ol");
      sellers.slice(0, 5).forEach((sv) => {
        const li = document.createElement("li");
        const a = document.createElement("a");
        a.href = sv.link; a.target = "_blank"; a.rel = "noopener"; a.textContent = sv.owner;
        li.append(`${fmt(sv.price)} NP　`, a, `（${sv.stock} 個）`);
        ol.appendChild(li);
      });
      td.appendChild(ol);
      const v = target(low, x.rule);
      const b = document.createElement("button");
      b.type = "button"; b.className = "force";
      b.textContent = `用精靈價：精靈最低 ${fmt(low)} ${ruleText(x.rule)} → 填 ${fmt(v)}`;
      b.onclick = () => {
        const el = fieldEl(x.field);
        if (el) { setInput(el, v); el.classList.add("sap-filled"); b.textContent = `已填 ${fmt(v)}`; b.disabled = true; }
      };
      td.appendChild(b);
    }
    // 自己打價格：輸入數字按「填入」或 Enter，直接填進這件商品的價格欄
    const own = document.createElement("div");
    own.className = "own";
    own.innerHTML = `自己定價：<input type="text" inputmode="numeric" placeholder="輸入價格"> NP <button type="button" class="force">填入</button> <span class="ok"></span>`;
    const inp = own.querySelector("input"), okEl = own.querySelector(".ok");
    const fillOwn = () => {
      const v = Math.min(MAX_PRICE, num(inp.value));
      if (!v) { okEl.textContent = "請輸入數字"; return; }
      const el = fieldEl(x.field);
      if (!el) { okEl.textContent = "找不到這件商品的價格欄"; return; }
      setInput(el, v); el.classList.add("sap-filled");
      okEl.textContent = `✓ 已填 ${fmt(v)}，記得按 Update`;
    };
    own.querySelector("button").onclick = fillOwn;
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); fillOwn(); } });
    td.appendChild(own);
    tr.after(row);
    inp.focus();
  }

  // ---------- 主流程 ----------
  async function pricePage(run) {
    const c = run.cfg;
    const rows = readRows().filter((r) => (c.scope === "all" || r.current === 0) && ruleFor(c, r.type).on);
    if (!rows.length) { run.empty = (run.empty || 0) + 1; return 0; }
    status(`查 itemdb 市價（${rows.length} 件）…`);
    const { out: idb, status: st } = await itemdbPrices(rows);
    if (st !== 200) throw new StopRun(st === 401 || st === 403
      ? "itemdb 要先驗證：在同一個 Chrome 打開一次 itemdb.com.br，再重跑。"
      : `itemdb 查不到（HTTP ${st || "連線失敗"}），稍後再試。`);
    let filled = 0;
    for (const row of rows) {
      if (stopping) break;
      const hit = idb.get(norm(row.name));
      const ref = hit ? hit.price : 0;
      const rule = ruleFor(c, row.type);
      const entry = { name: row.name, before: row.current, after: 0, note: "", field: row.field, ref, rule, link: hit && hit.slug ? `https://itemdb.com.br/item/${hit.slug}` : "" };
      if (!ref) {
        entry.note = "itemdb 沒有價格，跳過";
      } else {
        entry.after = target(ref, rule);
        entry.note = `itemdb ${fmt(ref)}　→ ${c.perGroup ? groupName(groupOf(row.type)) + " " : ""}${ruleText(rule)}`;
        const tooLow = entry.after < ref * 0.5 || (row.current && entry.after < row.current * 0.5);
        const gap = row.current ? Math.round(Math.abs(row.current - ref) / ref * 100) : 0;
        if (c.guard && tooLow) {
          entry.warn = true;
          entry.note += entry.after < ref * 0.5 ? "　⚠ 比 itemdb 低一半以上，沒填" : "　⚠ 比原價低一半以上，沒填";
        } else if (c.gapOn && gap >= (Number(c.gapPct) || 20)) {
          entry.warn = true;
          entry.note += `　⚠ 你原價比 itemdb ${row.current > ref ? "高" : "低"} ${gap}%，沒填，先查精靈看實際行情`;
        } else if (entry.after !== row.current) {
          const el = fieldEl(row.field);
          if (el) { setInput(el, entry.after); el.classList.add("sap-filled"); filled++; }
        } else entry.note += "（價格不變）";
      }
      run.log.push(entry);
    }
    renderTable(run.log);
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

  async function start(resume, override, auto) {
    if (running) return;
    running = true;
    stopping = false;
    goBtn.textContent = "停止";
    goBtn.classList.add("stop");
    const run = resume || { cfg: { ...cfg, ...(override || {}) }, log: [], t: Date.now(), auto: !!auto };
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
      if (!run.log.length) { status("沒有符合的品項：檢查「範圍」（只定沒標價的？）或種類有沒有勾。", true); return; }
      status(`${run.auto ? "沒標價的新商品已自動填好" : "完成"}：改了 ${changed} 件${warned ? `，${warned} 件先沒填（黃色列：降價超過一半或原價跟 itemdb 差太多，可按「精靈查 ${wzRounds()} 次」核對）` : ""}` +
        (run.cfg.autoSubmit ? "，已送出。" : "，綠色格子確認後按 Update。"));
    } catch (e) {
      GM_setValue(RUN_KEY, "");
      if (e instanceof StopRun) status(e.message, true);
      else { console.error("[商店自動定價]", e); status("出錯了：" + e.message, true); }
    } finally {
      goBtn.textContent = "開始定價";
      goBtn.classList.remove("stop");
      stopping = false;
      running = false;
    }
  }

  goBtn.addEventListener("click", () => {
    if (goBtn.classList.contains("stop")) { stopping = true; status("停止中…"); return; }
    start(null);
  });
  box.querySelector(".go2").addEventListener("click", () => start(null, UNPRICED_ONLY));

  // 整間店模式：換頁後接著跑（20 分鐘內、而且是預定的那一頁）
  try {
    const saved = JSON.parse(GM_getValue(RUN_KEY, "") || "null");
    if (saved && Date.now() - saved.t < 20 * 60000) {
      if (pageLim() === saved.next) { resuming = true; status("接著定下一頁…"); start(saved); }
      else if (/process_market/.test(document.referrer) || pageLim() === 30) {
        // 送出後被導回第一頁 → 跳到預定的下一頁
        resuming = true;
        location.href = `/market.phtml?type=your&order_by=id&lim=${saved.next}`;
      }
    } else if (saved) GM_setValue(RUN_KEY, "");
  } catch { GM_setValue(RUN_KEY, ""); }
})();
