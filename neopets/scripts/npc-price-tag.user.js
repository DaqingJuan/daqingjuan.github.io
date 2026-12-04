// ==UserScript==
// @name         NPC 商店行情標籤
// @namespace    neopets-npc-price-tag
// @version      5.9.1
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
// 用法：裝 Tampermonkey → 新增腳本 → 貼上整個檔案 → 存檔。
// 第一次用之前，先在同一個瀏覽器打開 https://itemdb.com.br 一次（通過 Cloudflare 驗證），
// itemdb 要求外掛腳本帶著它的登入狀態（cookie）才給查價；沒登入約 24 小時要再開一次，登入的話約 14 天。
//
// 標籤顏色（有標價的頁面：NPC 商店、隱密塔、閣樓、圓頂屋）：
//   紅色＝市價比標價高 5 萬 NP 以上（很可以買）
//   綠色＝市價比標價高 1 萬 NP 以上（值得搶）
//   黃色＝市價比標價高，但不到 1 萬
//   灰色＝市價不比標價高，或查不到行情
// 沒有標價的頁面（交易站、二手店、Money Tree）：
//   綠色＝市價 10 萬以上 黃色＝1 萬～10 萬 灰色＝1 萬以下
// 滑鼠移到標籤上可以看到店價、市價、價差和稀有度。
//
// v5.9.1：商店售罄時左下角面板改成一載入就顯示（原本要等約 10 秒才出現）。
// v5.9（修正與補強）：
//   - 商店售罄時，左下角搶貨清單面板（模式選項、白名單、停止搶貨）照樣顯示，不再整個消失。
//   - 白名單補貨改走「依利潤排序」流程，搶最賺錢的那件（白名單和達標商品一起比），不再固定點白名單裡排最前面的。
//   - 補貨判斷遇到超過 1 小時的舊行情一律放行檢查，避免漏搶剛漲價的商品。
// v5.8（修正搶貨卡死 Bug、智慧變速與冷門店計時）：
//   - 移除擬真延遲並將 grab() 與 autoConfirm() 改回純同步 0ms 觸發，修正等延遲期間畫面刷新導致 grabbed 永遠卡在 true 不再自動搶的 Bug。
//   - 智慧變速的補貨後降速改為 6~8 秒（避免漏掉分批進貨的第二批，也能更快察覺中途清倉）；清倉後維持 60 秒內 2~3 秒高速戒備。
//   - 補貨計時改為偵測連續盯貨期間（持續盯貨時無論間隔多久皆採計，跨時段歷史紀錄放寬至 90 分鐘內），解決冷門店一直顯示「累積中」的問題。
// v5.7（新增「停止搶貨」同步按鈕）：
//   - 右下角「補貨監視器」第一排（緊鄰「暫停盯貨」旁）與左下角「搶貨清單」標題列同步新增「停止搶貨」按鈕。
//   - 點擊後立即停止所有自動打開購買視窗，但背景仍持續盯貨與發出補貨提醒，按 Q 或「去買」仍可手動搶。
// v5.6（智慧變速盯貨）：
//   - 新增「智慧變速」：補貨後 2 分鐘自動降速降低請求數；偵測到商店庫存歸零（清倉）時自動進入 60 秒高速戒備 (2~3 秒)。
// v5.5（補貨計時精準化）：
//   - 補貨間隔改用「中位數」計算，並排除 45 秒內的同波重複觸發；標題列新增即時「距上次補貨」讀秒，點擊可清除該店舊紀錄。
// v5.4（提速與降載優化）：
//   - 自動搶貨點擊購買視窗時跳過畫面捲動與閃爍動畫；驗證通過後按 Yes 改用 MutationObserver 零延遲監聽按鈕狀態；售罄期間輪詢若無新商品略過 DOMParser。
// v5.3：搶貨順序改成「越賺錢越優先」，白名單和達標商品放在一起比利潤（白名單不再無條件插隊）；白名單商品還沒查到行情時暫以 10 萬利潤排序。
// v5.2：盯貨面板新增「不限每小時」（忽略每小時搶貨上限，10 分鐘最多 10 件的保險仍在）和「同一件可再搶」（預設開，剛搶過的商品不再 3 分鐘內跳過）；白名單補貨改成先打開購買視窗、再響提示音和通知，少等幾十毫秒。
// v5.1：Jhudora 任務頁的物品下面補回「商店精靈 · 保險箱 · 查價」快捷連結（原本只有其他任務頁有）。
// v5.0（拆分）：背包、保險箱、拍賣場、交易站、二手店、Money Tree 這些「只要看行情」的頁面交給獨立腳本「物品行情顯示」（全站純顯示，含拍賣價差、交易站總價、快速存放），
//       這支只留要比較「店價 vs 市價」的搶貨頁面：NPC 商店、閣樓、隱密塔、車庫拍賣、索禮任務。功能本身沒變，只是少了那幾個頁面的 @match，免得兩支腳本在同一件物品上重複標價。
// v4.9（每小時搶貨上限）：右下角面板新增「每小時最多搶 N 件」（預設 5 件，可自己調），所有自動搶（白名單補貨、利潤達標）都算，
//       用 Tampermonkey 儲存、跨分頁共用，滿了就暫停自動搶並在紀錄裡寫原因（按 Q／去買的手動搶不受限）。原有「10 分鐘最多 10 件」保留。
// v4.8（放慢盯貨，避免被「補貨封鎖」）：盯貨間隔預設改 4～5 秒（原 2～3 秒），面板最低只能設 3 秒；舊的 2～3 秒設定一律作廢、改用新預設。
//       原因：站方有「補貨封鎖」機制（短時間刷新商店太頻繁，帳號會暫時看到所有官方商店都是空的），2～3 秒一次有風險。
// v4.7（提速）：
//   - 補貨後不再重新載入整頁：直接把背景抓到的新庫存換進畫面、立刻點開購買視窗（省下約 1～3 秒）；抓不到商店表單才退回重新載入。
//   - 盯貨間隔預設 2～3 秒（原 5～8 秒），面板可調到最低 1 秒；被限流（抓到的不是商店頁）時 15 秒後自動重試，連續 3 次才停。
//   - 驗證後按 Yes 的偵測從 100 毫秒縮到 25 毫秒。網站自己的 Cloudflare 驗證那段不碰，也不提前取憑證。
//   - 計時紀錄：偵測→開窗→按 Yes→議價頁載入→送出，每段花幾秒，顯示在議價頁左下角（搭配議價自動填價 v1.6），用來找還慢在哪。
// v4.6：修正「利潤 1 萬以上商品出現卻沒自動搶」：非手動模式下，只要搶貨清單有達標商品（不論是補貨偵測、刷新頁面或行情稍後才查到）都自動搶，
//       最值錢的先搶，白名單優先；之前一般載入的頁面只搶白名單。另修正「白名單」模式會把利潤 1 萬以上商品也算進去的錯誤（現在只看白名單）。
//       手動模式不變：只提醒，按 Q 才搶第一順位。
// v4.5：自動搶完按「上一頁」回到商店，會接著搶下一件達標商品（剛搶過的那一件 3 分鐘內跳過，不會在同一件上無限迴圈）；
//       取代 v4.4 的「120 秒整體冷卻」。搭配「議價自動填價」v1.5：議價結果出來後自動點店主圖片回到這間商店，接著搶下一件。
//       安全上限：10 分鐘內最多自動搶 10 件。瀏覽器把上一頁「原樣凍結還原」時，會自動重新載入再接著搶。
// v4.4：修正「有利潤商品沒有自動搶」：
//   - 補貨偵測不再只看白名單：搶貨模式選「利潤 5 萬／1 萬以上」時，任何補貨都會重新載入、用最新行情判斷，有達標商品就響叮咚、打開購買視窗、
//     等網站驗證通過後自動按 Yes；沒達標就不動作。（有已存行情、確定都沒利潤的補貨不會重新載入）
//   - 用 Q 或清單「去買」打開購買視窗時，也會等驗證通過後自動按 Yes（面板「驗證後自動按 Yes」可關）。
//   - 防迴圈：自動搶完按「上一頁」回到商店，120 秒內不會再自動搶；補貨後的自動搶冷卻 15 秒。
//   - 購買視窗被你取消後，盯貨自動恢復。
// v4.3：拿掉內建白名單（原本約 460 項），一開始是空的，自己在左下角面板新增；之前已經在面板存過的白名單不受影響。
// v4.2：搶貨模式多一項「手動（按 Q 才搶）」：補貨只提醒＋重新載入，不自動打開購買視窗，按 Q 才打開第一順位（利潤 1 萬以上、由高到低）。
// v4.1：搶貨清單新增三種模式（白名單／利潤 5 萬以上／利潤 1 萬以上，預設 1 萬），清單和商店頁面一律依利潤由高到低排序，第一個最值錢。
// v4.0（併入「補貨監視器」，兩支腳本合成一支）：
//   - NPC 商店頁（type=shop）背景每 5～8 秒抓一次這間店（不整頁重載，用 Web Worker 計時，分頁在背景也不降速），比對庫存；
//     白名單商品「新出現」或「庫存變多」→ 響輕柔的叮咚聲、分頁標題閃爍、桌面通知，並（預設）重新載入後自動點開該商品的購買確認視窗，
//     網站自己的驗證通過、Yes 鈕可按後自動按 Yes 進議價頁（只是進議價頁，不是購買；驗證本身腳本不碰，60 秒沒通過就放棄）。
//   - 右下角「補貨監視器」面板：暫停、間隔、開關、紀錄、平均補貨間隔。命中後盯貨暫停、面板縮小，處理完按「繼續盯貨」。
//   - 白名單只留一份（左下角搶貨清單編輯），價格標籤置頂和補貨監視共用；比對忽略大小寫和標點（Youve Been Hexed! = You've Been Hexed!）。
//   - 內建一份預設白名單（約 460 項）；白名單換了新的儲存位置，原本舊版行情標籤裡存的白名單不會帶過來，請在面板重新貼上。
//   - 提示音改成輕柔的「叮咚」（白名單兩輪、很可以買一輪）。
//   - 已安裝獨立的「補貨監視器」的話請移除，否則兩邊會重複響、重複盯貨。
// v3.0（搶貨加速）：
//   - 價格先用舊暫存（7 天內）0 秒標好，背景再向 itemdb 更新超過 1 小時的價格，補貨時一進頁面就看得到行情
//   - 達標商品自動排到商店最前面，沒利潤的淡化（滑鼠移上去恢復），可在左下角面板切換
//   - 搶貨白名單：在面板「白名單」填英文品名，命中直接紫色標記、置頂、響警報，不用等查價
//   - 有很可以買（≥5 萬）或白名單商品時響提示音、分頁標題閃「🔴 有貨」
//   - 鍵盤按 Q 直接打開第一順位商品的購買確認視窗；「去買」不再延遲 0.35 秒
//   - 確認視窗裡的 Cloudflare 驗證和確認購買，一樣由你自己按
// v2.7：價格暫存從 6 小時改成 1 小時，itemdb 一有新價格就跟上；左下角清單和標籤提示加上「請自行確認」警語。
// v2.6：左下角清單每件加上好賣／普通／難賣標籤，以及 🔗 查價（itemdb）、🔗 商店精靈連結。
// v2.5：NPC 商店商品名稱下面標「好賣／普通／難賣」；利潤 5 萬以上用紅色標「很可以買」。
// v2.4：NPC 商店左下角列出「利潤 ≥ 1 萬」的商品（由高到低），按「去買」會捲到該商品並打開 Neopets 的購買確認視窗，
// 確認、驗證、出價都由你自己按。
// 只顯示資料，不會自動購買或送出。每頁最多向 itemdb 查一次，查過的價格會暫存 1 小時。

(() => {
  "use strict";

  const PROFIT_GOOD = 10000;          // 價差達到這個數字就標綠色
  const MODE_MIN = { wl: null, "50k": 50000, "10k": 10000, manual: 10000 }; // 搶貨模式的利潤門檻
  const PROFIT_HOT = 50000;           // 價差達到這個數字就標紅色（很可以買）
  const CACHE_MS = 60 * 60 * 1000;     // 超過 1 小時的價格背景重查
  const STALE_MAX_MS = 7 * 24 * 60 * 60 * 1000; // 7 天內的舊價格先拿來 0 秒標示
  const HOTKEY = "q";                  // NPC 商店：按這個鍵打開第一順位商品（"" = 停用）
  const CACHE_KEY = "npt-cache-v1";
  const PREF_KEY = "npt-prefs-v3";
  const WL_KEY = "npt-whitelist-v4";
  const IS_SHOP = /\/objects\.phtml/.test(location.pathname);

  // 面板開關（存在 Tampermonkey 裡）
  const prefs = Object.assign({ focusMode: true, hideHts: false, soundAlert: true, mode: "10k" },
    (() => { try { return JSON.parse(GM_getValue(PREF_KEY, "{}")); } catch { return {}; } })());
  const savePrefs = () => { try { GM_setValue(PREF_KEY, JSON.stringify(prefs)); } catch {} };
  const DEFAULT_WL = ``.split('\n').map((s) => s.trim()).filter(Boolean);

  // 搶貨白名單：完整英文品名，一行一個，不分大小寫、忽略標點；沒有內建清單，自己在左下角面板新增
  const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  let whitelist = (() => {
    try { const v = JSON.parse(GM_getValue(WL_KEY, "null")); if (Array.isArray(v)) return v; } catch {}
    return [];
  })();
  let wlSet = new Set(whitelist.map(norm).filter(Boolean));
  const isWl = (name) => IS_SHOP && wlSet.has(norm(name));
  const saveWl = (list) => {
    whitelist = list.map((x) => x.trim()).filter(Boolean);
    wlSet = new Set(whitelist.map(norm).filter(Boolean));
    try { GM_setValue(WL_KEY, JSON.stringify(whitelist)); } catch {}
  };

  // 補貨命中後重新載入：載入後左下角清單那次提示音不重複響（標題閃爍照常）
  const PENDING_KEY = "npt-pending-hit";
  let suppressAlert = false, pendingKind = null; // pendingKind：這次載入是哪種補貨重新載入的（wl＝白名單已響過提示音；profit＝利潤判斷）
  try {
    const p = JSON.parse(sessionStorage.getItem(PENDING_KEY) || "null");
    if (p && Date.now() - p.t < 120000) { pendingKind = p.k || "wl"; suppressAlert = pendingKind === "wl"; }
    sessionStorage.removeItem(PENDING_KEY);
  } catch {}
  // 從議價頁按「上一頁」回來：當成補貨後重新載入處理，接著搶下一件
  try {
    const nav = performance.getEntriesByType("navigation")[0];
    if (pendingKind === null && nav && nav.type === "back_forward" && Date.now() - (+sessionStorage.getItem("npt-last-grab") || 0) < 600000) pendingKind = "profit";
  } catch {}

  // 提示音：輕柔的「叮咚」（正弦波、音量低、尾音淡出）。白名單響兩輪，很可以買響一輪。
  // 瀏覽器要先在頁面點過一次才肯出聲，所以第一次點擊／按鍵時先把音效環境準備好。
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

  // ---------- 小工具 ----------
  const zh = (n) =>
    n >= 1e8 ? (n / 1e8).toFixed(n >= 1e9 ? 0 : 1).replace(/\.0$/, "") + "億"
    : n >= 1e4 ? (n / 1e4).toFixed(n >= 1e5 ? 0 : 1).replace(/\.0$/, "") + "萬"
    : n.toLocaleString("en-US");
  const imgIdOf = (s) => {
    const m = String(s || "").match(/\/items\/([^/"')?]+?)\.(gif|png|jpg)/i);
    return m ? m[1] : null;
  };
  const num = (s) => +String(s || "0").replace(/[^\d]/g, "") || 0;

  // 圖片元素（img / input）本身不能放子元素，所以外面包一層定位用的 span
  function wrapImg(img) {
    if (img.parentElement.classList.contains("npt-wrap")) return img.parentElement;
    const w = document.createElement("span");
    w.className = "npt-wrap";
    img.parentNode.insertBefore(w, img);
    w.appendChild(img);
    return w;
  }


  // ---------- 任務頁（廚房、雪精靈、食人樹、Jhudora）：物品要什麼就顯示那個物品的市價 ----------
  const QUEST_PATH = /\/(island\/kitchen|winter\/snowfaerie|halloween\/esophagor|halloween\/witchtower|space\/coincidence|medieval\/earthfaerie|faerieland\/darkfaerie)\.phtml/;
  // quest item name: prefer <p>, drop icons/symbols (e.g. the swap arrow on Esophagor items) that are not plain English
  const questName = (d) => {
    const c = d.cloneNode(true);
    c.querySelectorAll(".npt-tag, .npt-note").forEach((x) => x.remove()); // our own price tags must not become part of the name
    return (c.querySelector("p")?.textContent || c.textContent).replace(/[^\x20-\x7E]+/g, " ").replace(/\s+/g, " ").trim();
  };
  function collectQuest() {
    if (!QUEST_PATH.test(location.pathname)) return null;
    const out = [];
    // 廚房、雪精靈：.ingredient-grid 裡每格 = 圖片 + 名稱文字
    document.querySelectorAll(".ingredient-grid > div").forEach((d) => {
      const img = d.querySelector("img");
      if (!img) return;
      out.push({ el: wrapImg(img), name: questName(d), img: imgIdOf(img.src), shopPrice: 0, priced: false, quest: true });
    });
    // Jhudora：名稱在「Where is my XXX?」這句話裡，圖片是旁邊那一張物品圖
    if (/darkfaerie/.test(location.pathname)) {
      const m = document.body.innerText.match(/Where is my (.+?)\?/);
      const img = m && [...document.querySelectorAll("img")].find((i) =>
        /images\.neopets\.com\/items\//.test(i.src) && !i.closest(".sh-dock, .sh-tile, .npt-note, .search-helper") && i.getBoundingClientRect().width >= 30);
      if (img) {
        const el = wrapImg(img);
        out.push({ el, name: m[1].trim(), img: imgIdOf(img.src), shopPrice: 0, priced: false, quest: true });
        addQuestLinks(el, m[1].trim());
      }
    }
    // 其他任務頁（太空船 Coincidence 等）：物品不一定在 .ingredient-grid 裡，改用通用找法，並在每樣物品下面補上查價連結
    if (!out.length && !/darkfaerie/.test(location.pathname)) {
      for (const c of collectGeneric()) {
        if (!c.name) continue;
        out.push({ ...c, shopPrice: 0, priced: false, quest: true });
        addQuestLinks(c.el, c.name);
      }
    }
    return out;
  }
  // 在任務物品下面補：商店精靈、保險箱、查價（itemdb）連結
  function addQuestLinks(wrap, name) {
    const host = wrap.parentElement;
    if (!host || host.querySelector(".npt-links")) return;
    if (host.querySelectorAll("img").length > 2) return; // already has Neopets' own Search Helper icons (Shop Wizard, SDB...)
    const q = encodeURIComponent(name);
    const d = document.createElement("div");
    d.className = "npt-links";
    d.innerHTML = '<a href="/shops/wizard.phtml?string=' + q + '" target="_blank" rel="noopener">商店精靈</a> · ' +
      '<a href="/safetydeposit.phtml?obj_name=' + q + '&category=0" target="_blank" rel="noopener">保險箱</a> · ' +
      '<a href="https://itemdb.com.br/search?s=' + q + '" target="_blank" rel="noopener">查價</a>';
    host.appendChild(d);
  }

  // 任務頁右下角摘要：材料市價合計（綠＝1 萬內、黃＝5 萬內、紅＝超過 5 萬）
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

  // 各種商店頁面：找出每件商品的「標籤要貼的位置、名稱、圖片編號、店價」
  function collect() {
    // 一般 NPC 商店走最快的路，不做其他頁面的判斷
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
    // 背包：只補 Karla 價格腳本查不到（顯示「?」，例如放在交易站的物品）或沒有標價的格子
    if (/\/inventory\.phtml/.test(location.pathname)) {
      return [...document.querySelectorAll(".grid-item .item-img")].map((el) => {
        const kb = el.querySelector(".idb-price-badge");
        if (kb && kb.textContent.trim() !== "?") return null; // Karla 已經標好價格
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

    // 拍賣場（列表和拍賣精靈搜尋結果）：每列一張 img.ah2_thumb，用「Current Price / 目前價格」那欄當標價
    const aucImgs = [...document.querySelectorAll("img.ah2_thumb")].filter((i) => /\/items\//.test(i.src));
    if (aucImgs.length) {
      return aucImgs.map((img) => {
        const tr = img.closest("tr");
        if (!tr) return null;
        // 找「Current Price」在第幾欄（標題「Item」橫跨圖片＋名稱兩欄，要把 colspan 算進去）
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

    // 一般 NPC 商店
    const shop = [...document.querySelectorAll(".shop-item .item-img")].map((el) => ({
      el,
      name: (el.dataset.name || el.closest(".shop-item")?.querySelector(".item-name")?.textContent || "").trim(),
      img: imgIdOf(el.style.backgroundImage),
      shopPrice: num(el.dataset.price),
    }));
    if (shop.length) return shop;

    // 幾乎廢棄的閣樓：li.attic-search-item（oname / oprice 屬性）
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

    // 隱密塔：每格是 td > form > input[type=image]，名稱在 <b>，價格寫在「Cost : 3,000,000 NP」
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

    // 其他頁面（交易站、圓頂屋車庫拍賣、二手店、Money Tree…）：通用找法
    return collectGeneric();
  }

  // 通用找法：頁面上每張物品圖（images.neopets.com/items/…），往外找「只包含這一張物品圖」的最大區塊，
  // 從區塊裡找物品名稱（data-item-name、alt、粗體字…）和標價（「1,234 NP」）
  const isItemImg = (el) => {
    if (el.closest(".npt-note, .search-helper") || el.classList.contains("searchimg")) return false;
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
      // 找只含這一張物品圖的最大外框（最多往外 6 層）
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
  const loadCache = () => { try { return JSON.parse(GM_getValue(CACHE_KEY, "{}")); } catch { return {}; } };
  const saveCache = (c) => { try { GM_setValue(CACHE_KEY, JSON.stringify(c)); } catch {} };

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

  // itemdb 回傳的格式可能是 { key: item } 或 [item, ...]，兩種都接受
  const itemsOf = (json) => (!json ? [] : Array.isArray(json) ? json : Object.values(json)).filter((x) => x && typeof x === "object" && x.name);
  const priceOf = (it) => (it.price && typeof it.price === "object" ? it.price.value : it.price) ?? null;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // 一次最多查 100 件；超過就分批，每批之間停 1.5 秒（不要狂查 itemdb）
  async function lookup(list) {
    let all = {}, last = { status: 200, json: {} };
    for (let i = 0; i < list.length; i += 100) {
      if (i) await sleep(1500);
      last = await lookupChunk(list.slice(i, i + 100));
      if (last.status !== 200) return last;
      const items = itemsOf(last.json);
      items.forEach((it, k) => (all[i + "_" + k] = it));
    }
    return { status: 200, json: all };
  }

  async function lookupChunk(list) {
    // list: [{ name, img }]
    // 1) v2：用「名稱 + 圖片編號」查，最準（同名不同物品也分得開）
    let r = await post("https://itemdb.com.br/api/v2/items/many", {
      type: "name_image_id",
      data: list.map((x) => [x.name, x.img]),
      intent: "pricer",
    });
    // 2) 不行的話退回舊版用名稱查
    if (r.status !== 200 || !itemsOf(r.json).length) {
      const r1 = await post("https://itemdb.com.br/api/v1/items/many", { name: list.map((x) => x.name) });
      if (r1.status === 200 && itemsOf(r1.json).length) r = r1;
    }
    return r;
  }

  // ---------- 畫面 ----------
  const css = document.createElement("style");
  css.textContent = `
    .npt-host { position: relative; }
    .npt-wrap { position: relative; display: inline-block; line-height: 0; }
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
    .npt-deals .toggles { display: flex; flex-wrap: wrap; gap: 4px 10px; font-size: 11.5px; color: #333; padding-bottom: 5px; margin-bottom: 2px; border-bottom: 1px solid #cfe9d9; }
    .npt-deals .toggles label { display: inline-flex; align-items: center; gap: 3px; cursor: pointer; user-select: none; }
    .npt-deals .toggles .wlbtn { border: 1px solid #9b00ff; background: #fff; color: #7b00cc; border-radius: 5px; padding: 0 6px; font: 700 11px sans-serif; cursor: pointer; }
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
    .npt-deals h4 .hbtns { display: inline-flex; align-items: center; gap: 6px; }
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
    .npt-deals .disc { margin-top: 6px; padding: 5px 7px; border-radius: 6px; background: #fff4d6; color: #7a4b00; font-size: 11.5px; line-height: 1.4; }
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
    for (const c of cells) {
      const hit = cache[c.key];
      const wl = isWl(c.name);
      c.el.querySelector(".npt-tag")?.remove();
      c.el.querySelector(".npt-sale")?.remove();
      if (!hit && !wl) continue;
      const tag = document.createElement("span");
      tag.className = "npt-tag";
      const age = hit && Date.now() - hit.t > CACHE_MS ? `\n（${Math.round((Date.now() - hit.t) / 3600000)} 小時前的價格，背景更新中）` : "";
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
        // 沒有標價的頁面：直接看市價高低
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
      const SALE = { ets: ["\u597d\u8ce3", "Easy to Sell"], regular: ["\u666e\u901a", "Regular"], hts: ["\u96e3\u8ce3", "Hard to Sell"] };
      if (hit?.s && SALE[hit.s]) {
        const sb = document.createElement("span");
        sb.className = "npt-sale " + hit.s + (c.quest ? " quest" : "");
        sb.textContent = SALE[hit.s][0];
        sb.title = SALE[hit.s][1] + (hit.sp != null ? " (" + hit.sp + "% sold)" : "") + "\nitemdb.com.br";
        c.el.appendChild(sb);
      }
      // NPC 商店：在商品名稱下面再標一次「好賣／普通／難賣」，字比較大、一眼看得到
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

  // ---------- NPC 商店：搶貨清單 ----------
  // 左下角列出值得買的商品，達標的排到商店最前面、沒利潤的淡化。
  // 按「去買」或鍵盤 Q = 幫你點那件商品一下，打開 Neopets 的購買確認視窗；
  // 視窗裡的驗證和確認都由你自己按，腳本不會自動送出。
  let topEl = null;
  let wlOpen = false;
  let lastDeals = [];
  let lastCells = null, lastCache = null;
  let onDeals = null;   // 補貨監視器掛上：每次算出搶貨清單就呼叫（自動搶用）
  let afterOpen = null; // 補貨監視器掛上：購買視窗被打開後呼叫（自動按 Yes、暫停盯貨用）
  let getAutoGrab = () => true; // 與補貨監視器的「停止搶貨」同步
  let setAutoGrab = null;
  let syncStopUi = () => { if (lastCells) dealsPanel(lastCells, lastCache); };
  const openItem = (el, isAuto = false) => {
    if (!el) return;
    (el.closest("a") || el).click(); // 自動搶時最優先立刻觸發點擊，越早啟動驗證越好
    if (afterOpen) { try { afterOpen(el); } catch {} }
    if (!isAuto) {
      el.scrollIntoView({ behavior: "instant", block: "center" });
      el.classList.remove("npt-deal-flash"); void el.offsetWidth; el.classList.add("npt-deal-flash");
    }
  };
  function dealsPanel(cells, cache) {
    if (!IS_SHOP) return;
    lastCells = cells;
    lastCache = cache;
    const deals = [];
    const seen = new Set();
    let beep = false, beepWl = false;
    for (const c of cells) {
      c.el.classList.remove("npt-deal-hl", "npt-deal-hot", "npt-deal-wl");
      c.card?.classList.remove("npt-dim", "npt-top-good", "npt-top-hot", "npt-top-wl");
      if (c.card) c.card.style.order = "";
      if (c.quest) continue;
      const hit = cache[c.key];
      const wl = isWl(c.name);
      const gain = hit && hit.v != null && c.shopPrice ? hit.v - c.shopPrice : null;
      const thr = prefs.mode in MODE_MIN ? MODE_MIN[prefs.mode] : PROFIT_GOOD; // 白名單模式 = null（只看白名單，不看利潤）
      const ok = wl || (thr != null && gain != null && gain >= thr && !(prefs.hideHts && hit.s === "hts"));
      if (!ok) {
        if (prefs.focusMode && hit) c.card?.classList.add("npt-dim"); // 還沒查到價的不淡化
        continue;
      }
      const hot = !wl && gain >= PROFIT_HOT;
      c.el.classList.add("npt-deal-hl");
      if (wl) c.el.classList.add("npt-deal-wl");
      else if (hot) c.el.classList.add("npt-deal-hot");
      if ((wl || hot) && !alerted.has(c.key)) { alerted.add(c.key); beep = true; if (wl) beepWl = true; }
      if (seen.has(c.el)) continue;
      seen.add(c.el);
      // 排序：純看利潤，最值錢的排第一
      deals.push({ c, hit, gain, wl, hot, score: gain ?? (wl ? 100000 : 0) });
    }
    if (beep) { if (!suppressAlert) alertTone(beepWl); suppressAlert = false; flashTitle(); }
    deals.sort((x, y) => y.score - x.score);
    // 商店頁面上的順序也照利潤高到低排（第一個 = 最值錢）
    if (prefs.focusMode) deals.forEach((d, i) => { if (d.c.card) d.c.card.style.order = String(-1000 + i); });
    topEl = deals.length ? deals[0].c.el : null;
    lastDeals = deals;
    if (onDeals) { try { onDeals(deals); } catch {} }

    const autoOn = getAutoGrab();
    document.querySelector(".npt-deals")?.remove();
    const box = document.createElement("div");
    box.className = "npt-deals";
    box.innerHTML =
      `<h4><span>${deals.length ? `搶貨清單：${deals.length} 件` : prefs.mode === "wl" ? "目前沒有白名單商品" : `目前沒有利潤 ≥ ${zh(MODE_MIN[prefs.mode] ?? PROFIT_GOOD)} 的商品`}</span>` +
      `<span class="hbtns"><button type="button" class="stopbtn${autoOn ? "" : " stopped"}" title="與右下角補貨監視器同步：停止自動打開購買視窗">${autoOn ? "停止搶貨" : "恢復搶貨"}</button><button type="button" class="cls" aria-label="關閉">✕</button></span></h4>` +
      (!autoOn ? `<div class="stop-notice">⛔ 自動搶貨已停止（補貨仍會提醒，按 Q 或「去買」可手動搶）</div>` : "") +
      `<div class="toggles modes">` +
      [["wl", "白名單"], ["50k", "利潤 5 萬以上"], ["10k", "利潤 1 萬以上"], ["manual", "手動（按 Q 才搶）"]]
        .map(([v, t]) => `<label><input type="radio" name="npt-mode" value="${v}"${prefs.mode === v ? " checked" : ""}>${t}</label>`).join("") +
      `</div>` +
      `<div class="toggles">` +
      `<label><input type="checkbox" data-pref="focusMode">依利潤排序＋淡化其他</label>` +
      `<label><input type="checkbox" data-pref="hideHts">不列難賣</label>` +
      `<label><input type="checkbox" data-pref="soundAlert">提示音</label>` +
      `<button type="button" class="wlbtn">白名單 ${whitelist.length}</button></div>` +
      `<div class="wlbox" hidden><textarea placeholder="一行一個完整英文品名，例如
Snowbunny Stamp"></textarea><button type="button">儲存白名單</button></div>` +
      (deals.length && HOTKEY ? `<div class="hk">⚡ 按鍵盤 ${HOTKEY.toUpperCase()} 打開第一順位商品</div>` : "");
    box.querySelector("h4 button.cls").onclick = () => box.remove();
    box.querySelector("h4 button.stopbtn").onclick = () => { if (setAutoGrab) setAutoGrab(!getAutoGrab()); };
    box.querySelectorAll("input[data-pref]").forEach((inp) => {
      inp.checked = !!prefs[inp.dataset.pref];
      inp.onchange = () => { prefs[inp.dataset.pref] = inp.checked; savePrefs(); dealsPanel(cells, cache); };
    });
    box.querySelectorAll("input[name=npt-mode]").forEach((r) => {
      r.onchange = () => { prefs.mode = r.value; savePrefs(); dealsPanel(cells, cache); };
    });
    const wlBox = box.querySelector(".wlbox");
    wlBox.hidden = !wlOpen;
    wlBox.querySelector("textarea").value = whitelist.join("\n");
    box.querySelector(".wlbtn").onclick = () => { wlOpen = !wlOpen; wlBox.hidden = !wlOpen; };
    wlBox.querySelector("button").onclick = () => {
      saveWl(wlBox.querySelector("textarea").value.split("\n"));
      wlOpen = false;
      paint(cells, cache);
      dealsPanel(cells, cache);
    };
    for (const d of deals) {
      const row = document.createElement("div");
      row.className = "row" + (d.wl ? " wl" : d.hot ? " hot" : "");
      const sale = { ets: "好賣", regular: "普通", hts: "難賣" }[d.hit?.s] || "";
      const q = encodeURIComponent(d.c.name);
      const priceLine = d.hit?.v != null
        ? `店 ${d.c.shopPrice.toLocaleString("en-US")} → 市 ${d.hit.v.toLocaleString("en-US")} <span class="gain">${d.gain >= 0 ? "+" : ""}${d.gain.toLocaleString("en-US")}</span>`
        : `店 ${d.c.shopPrice.toLocaleString("en-US")} 市價查詢中…`;
      row.innerHTML =
        `<div class="info"><div class="nmrow"><span class="nm"></span>${d.wl ? '<span class="wl-badge">白名單</span>' : d.hot ? '<span class="hot-badge">很可以買</span>' : ""}</div>` +
        `<div class="sub">${priceLine}</div>` +
        `<div class="meta">${sale ? `<span class="npt-sale-txt ${d.hit.s}">${sale}</span>` : ""}` +
        `<a href="https://itemdb.com.br/search?s=${q}" target="_blank" rel="noopener" title="在 itemdb 看行情和成交紀錄">🔗 查價</a>` +
        `<a href="/shops/wizard.phtml?string=${q}" target="_blank" rel="noopener" title="用商店精靈看玩家商店賣多少">🔗 商店精靈</a></div></div>` +
        `<button type="button" class="go">去買</button>`;
      row.querySelector(".nm").textContent = d.c.name;
      row.querySelector(".nm").title = d.c.name;
      row.querySelector(".go").onclick = () => openItem(d.c.el);
      box.appendChild(row);
    }
    const disc = document.createElement("div");
    disc.className = "disc";
    disc.textContent = WARN;
    box.appendChild(disc);
    document.body.appendChild(box);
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

  let running = false;
  async function run() {
    if (running) return;
    const found = collect().filter((c) => c.name);
    if (!found.length) {
      // 商店售罄（畫面上沒有商品）：左下角面板照樣畫出來，才能切換搶貨模式、編輯白名單、停止搶貨
      if (IS_SHOP && /[?&]type=shop\b/.test(location.search)) dealsPanel([], loadCache());
      return;
    }
    running = true;
    try { await work(found); } finally { running = false; }
  }

  async function work(found) {
    const cells = found.map((c) => ({ ...c, key: c.name + "|" + (c.img || "") }));

    // Neopets 網站語言不是英文時，商品名稱會變成中文或「????」，itemdb 對不上
    if (cells.filter((c) => /\?\?|[^\x00-\x7F]/.test(c.name)).length > cells.length / 2) {
      note('商品名稱不是英文，查不到行情。請把 Neopets 網站語言改成 <b>English</b>（網頁最下面的語言選單），再重新整理。');
      return;
    }

    const cache = loadCache();
    const now = Date.now();
    for (const k in cache) if (!cache[k] || now - cache[k].t > STALE_MAX_MS) delete cache[k];
    // 先用舊價格（7 天內）立刻標好，超過 1 小時的再到背景重查
    paint(cells, cache);
    questSummary(cells, cache);
    dealsPanel(cells, cache);

    const need = [];
    const seen = new Set();
    for (const c of cells) {
      const h = cache[c.key];
      if ((!h || h.s === undefined || now - h.t > CACHE_MS) && !seen.has(c.key)) { seen.add(c.key); need.push(c); }
    }

    if (need.length) {
      const r = await lookup(need.map((c) => ({ name: c.name, img: c.img })));
      if (r.status === 401 || r.status === 403) {
        note('查不到行情：itemdb 需要先驗證。請先打開 <a href="https://itemdb.com.br" target="_blank" rel="noopener">itemdb.com.br</a> 一次，通過驗證後再重新整理這頁。');
      } else if (r.status === 429) {
        note("itemdb 暫時限制查詢次數（查太頻繁），等幾分鐘再重新整理。");
      } else if (r.status !== 200) {
        note(`查行情失敗（狀態碼 ${r.status || "連不上"}）。可以先打開 <a href="https://itemdb.com.br" target="_blank" rel="noopener">itemdb.com.br</a> 看看是否正常。`);
      } else {
        const items = itemsOf(r.json);
        const byKey = new Map();
        for (const it of items) {
          const img = it.image?.id || (String(it.image?.url || it.image || "").match(/\/items\/([^/]+?)\.(gif|png|jpg)/i) || [])[1] || "";
          const val = { v: priceOf(it), r: it.rarity ?? null, s: it.saleStatus?.status ?? null, sp: it.saleStatus?.percent ?? null, t: now };
          byKey.set(it.name + "|" + img, val);
          if (!byKey.has(it.name + "|")) byKey.set(it.name + "|", val);
        }
        for (const c of need) {
          const got = byKey.get(c.key) || byKey.get(c.name + "|");
          // 查不到時，有舊價格就先留著舊的（只更新時間），不要蓋成「無行情」
          cache[c.key] = got || (cache[c.key]?.v != null ? { ...cache[c.key], t: now } : { v: null, r: null, s: null, sp: null, t: now });
        }
        saveCache(cache);
        paint(cells, cache);
        questSummary(cells, cache);
        dealsPanel(cells, cache);
      }
    }
  }

  // 商店頁有時候會晚一點才把商品畫出來：最多等 10 秒，等到商品出現再跑；
  // 之後商品列表換新（只看列表本身，不看標籤），再跑一次
  let tries = 0;
  (function start() {
    if (/\/inventory\.phtml/.test(location.pathname) && tries++ < 6) { setTimeout(start, 500); return; } // 先等 Karla 的價格腳本跑完
    if (!collect().length && IS_SHOP && /[?&]type=shop\b/.test(location.search) && !document.querySelector(".npt-deals")) dealsPanel([], loadCache()); // 售罄：先把面板畫出來，不用等 10 秒
    if (!collect().length && ++tries < 20) { setTimeout(start, 500); return; }
    run();
    // 交易站等頁面會動態換內容（切換分頁、翻頁），有新的東西出現就再跑一次；自己加的標籤不算
    const ours = (n) => n.nodeType !== 1 || n.matches(".npt-tag, .npt-sale, .npt-sale-txt, .npt-wrap, .npt-note, .npt-deals, #srw") || n.closest(".npt-note, .npt-deals, #srw");
    let timer = null;
    new MutationObserver((muts) => {
      if (!muts.some((m) => [...m.addedNodes].some((n) => !ours(n)))) return;
      clearTimeout(timer); timer = setTimeout(run, 600);
    }).observe(document.body, { childList: true, subtree: true });
    // 切換分頁時物品可能只是從隱藏變成顯示（沒有新增東西），所以點擊後也再檢查一次
    document.addEventListener("click", (e) => {
      if (e.target.closest?.(".npt-tag, .npt-note, .npt-deals, #srw")) return;
      clearTimeout(timer); timer = setTimeout(run, 800);
    }, true);
  })();

  // ================= 補貨監視器（v4.0 併入） =================
  // NPC 商店頁（type=shop）背景每 4～5 秒抓一次這間店，比對庫存。
  // 白名單商品新出現或庫存變多 → 響提示音、標題閃爍、桌面通知，並（預設）重新載入後自動點開該商品的購買確認視窗；
  // 網站自己的驗證通過、Yes 鈕可按後自動按 Yes（只是進議價頁，不是購買）。驗證本身腳本不碰。
  const WATCH = IS_SHOP && /[?&]type=shop\b/.test(location.search);
  if (WATCH) (function initWatcher() {
    const KEY_CFG = "srw-config-v3"; // v4.8 預設間隔改 4～5 秒，換新的儲存名稱讓預設生效（舊的 2～3 秒設定作廢）
    const KEY_LOG = "srw-restock-log-v1";
    const shopId = (location.search.match(/obj_type=(\d+)/) || [, "default"])[1];
    const jget = (k, d) => { try { return JSON.parse(GM_getValue(k, "")) ?? d; } catch { return d; } };
    const jset = (k, v) => { try { GM_setValue(k, JSON.stringify(v)); } catch {} };
    const timing = {}; // 各段時間點（毫秒時間戳），給議價頁顯示
    const cfg = Object.assign({
      minSec: 4, maxSec: 5, maxPerHour: 5, noHourCap: false, allowRegrab: true,
      autoOpen: true, autoYes: true, notify: true, running: true, smartPace: true,
    }, jget(KEY_CFG, {}));
    cfg.minSec = Math.max(2, +cfg.minSec || 4);
    cfg.maxSec = Math.max(cfg.minSec, +cfg.maxSec || 5);
    const saveCfg = () => jset(KEY_CFG, cfg);
    getAutoGrab = () => !!cfg.autoOpen;

    // 追蹤連續盯貨起點（包含補貨重整頁面），用來區分「持續盯貨期間的長間隔」與「關分頁離線空窗」
    const ALIVE_KEY = "srw-alive-" + shopId;
    const SINCE_KEY = "srw-since-" + shopId;
    let watchContinuousSince = Date.now();
    try {
      const lastAlive = +sessionStorage.getItem(ALIVE_KEY) || 0;
      const prevSince = +sessionStorage.getItem(SINCE_KEY) || 0;
      if (lastAlive && prevSince && Date.now() - lastAlive < 60000) watchContinuousSince = prevSince;
      sessionStorage.setItem(SINCE_KEY, String(watchContinuousSince));
      sessionStorage.setItem(ALIVE_KEY, String(Date.now()));
    } catch {}

    // 每小時搶貨上限：時間戳存在 Tampermonkey 儲存（跨分頁、重新整理都算）
    const HOUR_KEY = "npt-grab-hour-v1";
    const hourGrabs = () => { const a = jget(HOUR_KEY, []); return Array.isArray(a) ? a.filter((t) => Date.now() - t < 3600000) : []; };
    const hourCap = () => Math.max(1, Math.floor(+cfg.maxPerHour || 5));
    const hourFull = () => !cfg.noHourCap && hourGrabs().length >= hourCap(); // 勾「不限每小時」就永遠不算滿
    let lastCapLog = 0;
    const capNotice = () => { const n = Date.now(); if (n - lastCapLog > 60000) { lastCapLog = n; addLog(`本小時已自動搶 ${hourGrabs().length} 件，達上限 ${hourCap()} 件，暫停自動搶（按 Q 可手動搶）`); } };
    let navigating = false; // 命中後暫停盯貨（購買視窗開著）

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
    function desktopNotify(msg) {
      if (!cfg.notify || !("Notification" in window)) return;
      try {
        if (Notification.permission === "granted") new Notification("Neopets 補貨", { body: msg });
        else if (Notification.permission === "default") Notification.requestPermission();
      } catch {}
    }

    // ---------- 面板（右下角）；白名單在左下角「搶貨清單」面板編輯，兩邊共用同一份 ----------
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
    #srw input[type=number]{width:44px}
    #srw .st{font-weight:700}
    #srw .hit{background:#fde3e0;border:1px solid #c0392b;border-radius:4px;padding:4px 6px;margin:4px 0;font-weight:700}
    #srw .log{max-height:110px;overflow:auto;border-top:1px dashed #bbb;margin-top:4px;padding-top:3px;color:#555}
    #srw.min .b{display:none}
    .srw-on .npt-note{bottom:auto;top:80px}`;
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
      </div>
      <div class="row">間隔 <input type="number" class="mn" min="2" max="60" step="0.5"> ~ <input type="number" class="mx" min="2" max="120" step="0.5"> 秒 <span title="一般盯貨間隔（最低 2 秒）">ⓘ</span></div>
      <div class="row">每小時最多搶 <input type="number" class="mh" min="1" max="99" step="1"> 件 <span class="hc"></span> <span title="所有自動搶（白名單補貨、利潤達標）合計，滿了就暫停自動搶；按 Q／去買的手動搶不受限">ⓘ</span></div>
      <div class="row">
        <button class="nocap" title="勾起來就不管每小時上限（10 分鐘最多 10 件的保險仍在）">不限每小時</button>
        <button class="regrab" title="剛搶過的同一件商品，3 分鐘內也可以再搶">同一件可再搶</button>
        <button class="smart" title="補貨後 2 分鐘降速至 6~8 秒；偵測到全店清倉時進入 60 秒高速戒備 (2~3 秒)">智慧變速</button>
      </div>
      <div class="row wlinfo"></div>
      <div class="log"></div>
    </div>`;
    document.body.appendChild(box);
    const $ = (s) => box.querySelector(s);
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
      $(".log").innerHTML = logLines.map((x) => `<div>${x.replace(/</g, "&lt;")}</div>`).join("");
    }
    function refreshButtons() {
      $(".tgl").textContent = navigating ? "繼續盯貨" : (cfg.running ? "暫停盯貨" : "繼續盯貨");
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
      $(".wlinfo").textContent = `白名單 ${whitelist.length} 項（在左下角「搶貨清單」編輯）`;
    }
    setAutoGrab = (val) => {
      cfg.autoOpen = !!val;
      saveCfg();
      refreshButtons();
      updateWatchStatus();
      addLog(cfg.autoOpen ? "已恢復自動搶貨" : "已停止自動搶貨（僅提醒，按 Q 可手動搶）");
      if (cfg.autoOpen && lastDeals.length) { grabbed = false; skipLogged = false; onDeals(lastDeals); }
      syncStopUi();
    };
    refreshButtons();
    syncStopUi();
    setInterval(refreshButtons, 3000); // 白名單在另一個面板改了，這裡的數字跟著更新
    $(".tgl").onclick = () => {
      if (navigating) { navigating = false; refreshButtons(); updateWatchStatus(); schedule(0); return; }
      cfg.running = !cfg.running; saveCfg(); refreshButtons(); cfg.running ? schedule(0) : setSt("已暫停盯貨", "#888");
    };
    $(".stopgrab").onclick = () => setAutoGrab(!cfg.autoOpen);
    $(".yes").onclick = () => { cfg.autoYes = !cfg.autoYes; saveCfg(); refreshButtons(); };
    $(".nocap").onclick = () => { cfg.noHourCap = !cfg.noHourCap; saveCfg(); refreshButtons(); };
    $(".regrab").onclick = () => { cfg.allowRegrab = !cfg.allowRegrab; saveCfg(); refreshButtons(); };
    $(".smart").onclick = () => { cfg.smartPace = !cfg.smartPace; saveCfg(); refreshButtons(); };
    $(".test").onclick = () => { ding(2); desktopNotify("測試通知"); };
    $(".mh").onchange = () => { cfg.maxPerHour = Math.max(1, Math.floor(+$(".mh").value || 5)); saveCfg(); refreshButtons(); };
    $(".mn").onchange = $(".mx").onchange = () => {
      cfg.minSec = Math.max(2, +$(".mn").value || 4);
      cfg.maxSec = Math.max(cfg.minSec, +$(".mx").value || cfg.minSec + 1);
      saveCfg(); refreshButtons();
    };

    // ---------- 補貨紀錄（連續盯貨期間皆採計；歷史跨時段紀錄放寬至 90 分鐘內，排除過夜空窗與 <45 秒同波重複）----------
    let restockTimes = jget(KEY_LOG, {})[shopId] || [];
    let lastRestockAt = restockTimes.length ? restockTimes[restockTimes.length - 1] : 0;
    let clearSprintUntil = 0;

    function recordRestock() {
      const all = jget(KEY_LOG, {});
      const arr = all[shopId] || [];
      const now = Date.now();
      // 45 秒內的連續變動視為同一波補貨延遲，不重複納入週期計算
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
        // 兩次補貨皆在本次連續盯貨期間內（哪怕冷門店 40~60 分鐘）必為真實間隔；歷史跨次紀錄則放寬至 90 分鐘內
        if (arr[i - 1] >= watchContinuousSince || g <= 90 * 60000) gaps.push(g);
      }
      if (!gaps.length) {
        sumEl.textContent = `${ago} (等下次補貨)`;
        return;
      }
      gaps.sort((a, b) => a - b);
      const mid = Math.floor(gaps.length / 2);
      const medMs = gaps.length % 2 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
      sumEl.textContent = `${ago}｜約 ${(medMs / 60000).toFixed(1)} 分/次 (${gaps.length})`;
    }
    showSummary();
    setInterval(showSummary, 1000);

    // ---------- 命中處理 ----------
    // 網站的購買流程：點商品 → 確認視窗（Cloudflare 驗證）→ 按確認才帶驗證憑證進議價頁。
    // 所以不能直接跳議價網址，要在「新鮮的頁面」上點開該商品的確認視窗。
    const findLiveItem = (name) => [...document.querySelectorAll(".shop-item .item-img")].find((i) => norm(i.dataset.name) === norm(name));
    // 等網站自己的驗證通過（Yes 鈕從 disabled 變可按）後立刻按 Yes；60 秒沒通過就放棄。
    function autoConfirm() {
      const done = () => {
        obs.disconnect();
        clearTimeout(to);
        addLog("驗證已通過，自動按 Yes");
        timing.yes = Date.now();
        try { sessionStorage.setItem("npt-timing", JSON.stringify(timing)); } catch {}
        const btn = document.getElementById("confirm-link");
        if (btn) btn.click();
      };
      const check = () => {
        const btn = document.getElementById("confirm-link");
        if (btn && !btn.disabled) { done(); return true; }
        return false;
      };
      const obs = new MutationObserver(check);
      const to = setTimeout(() => {
        obs.disconnect();
        setSt("驗證沒自動通過，請手動處理", "#c0392b");
        addLog("等驗證超過 60 秒，已放棄自動按 Yes");
      }, 60000);
      if (check()) return;
      const root = document.getElementById("confirmPurchasePopup") || document.body;
      obs.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] });
    }
    // 購買視窗被打開（自動搶、按 Q、清單「去買」都算）：暫停盯貨、縮小面板、驗證後自動按 Yes；
    // 視窗被你取消（關掉）的話，盯貨自動恢復。
    afterOpen = () => {
      timing.open = Date.now();
      if (Date.now() - (timing.detect || 0) > 60000) delete timing.detect; // 不是補貨偵測觸發的（按 Q／去買），不算偵測時間
      delete timing.yes;
      navigating = true;
      refreshButtons();
      setSt("已打開購買視窗：完成驗證後自動按 Yes", "#c0392b");
      box.classList.add("min"); // 縮小面板，避免蓋住購買視窗的按鈕
      if (cfg.autoYes) autoConfirm();
      const t0 = Date.now();
      const iv = setInterval(() => {
        const pop = document.getElementById("confirmPurchasePopup");
        if (Date.now() - t0 < 1500) return;
        if (!pop || getComputedStyle(pop).display === "none") {
          clearInterval(iv);
          if (navigating) { navigating = false; refreshButtons(); updateWatchStatus(); addLog("購買視窗已關閉，恢復盯貨"); schedule(0); }
        }
      }, 400);
    };

    // 防迴圈：剛搶過的商品 3 分鐘內跳過（按「上一頁」回來會接著搶下一件，不會在同一件上無限迴圈）
    const LAST_GRAB = "npt-last-grab", GRABBED = "npt-grabbed";
    const grabbedMap = () => { try { return JSON.parse(sessionStorage.getItem(GRABBED) || "{}"); } catch { return {}; } };
    const recentlyGrabbed = (name) => { if (cfg.allowRegrab) return false; const t = grabbedMap()[norm(name)]; return !!t && Date.now() - t < 180000; };
    const markGrab = (name) => {
      const m = grabbedMap(); m[norm(name)] = Date.now();
      try { sessionStorage.setItem(GRABBED, JSON.stringify(m)); sessionStorage.setItem(LAST_GRAB, String(Date.now())); } catch {}
    };
    let grabbed = false, skipLogged = false;
    // 安全上限：10 分鐘內最多自動搶 10 件（行情是 itemdb 的參考價，萬一判斷偏差也不會一路買下去）
    const GRAB_TIMES = "npt-grab-times";
    const recentGrabs = () => { try { return JSON.parse(sessionStorage.getItem(GRAB_TIMES) || "[]").filter((t) => Date.now() - t < 600000); } catch { return []; } };
    function grab(el, name, why) {
      if (!cfg.autoOpen || !el || !el.isConnected) return;
      if (hourFull()) { capNotice(); return; } // 本小時已達上限：不開購買視窗（不設 grabbed，過一陣子自動恢復）
      grabbed = true; markGrab(name);
      { const a = hourGrabs(); a.push(Date.now()); jset(HOUR_KEY, a); refreshButtons(); }
      try {
        const a = recentGrabs(); a.push(Date.now()); sessionStorage.setItem(GRAB_TIMES, JSON.stringify(a));
        sessionStorage.setItem("npt-shop-url", location.href); // 議價頁結果出來後，回這間商店用
      } catch {}
      addLog(`自動搶：${name}（${why}）`);
      openItem(el, true); // afterOpen 會接手：暫停盯貨、驗證後自動按 Yes
    }

    // 搶貨清單（含最新行情）每次算好就會呼叫這裡：
    //   非手動模式：只要有達標商品（補貨偵測、刷新頁面、行情稍後才查到都算）就自動搶最值錢的，白名單優先；剛搶過的跳過
    //   手動模式：補貨後只提醒，按 Q 才搶第一順位
    onDeals = (deals) => {
      if (grabbed || navigating || !deals.length) return;
      const avail = deals.filter((d) => !recentlyGrabbed(d.c.name)); // 剛搶過的先跳過，接著搶下一件
      if (!avail.length) {
        if (!skipLogged) { skipLogged = true; addLog("達標商品剛搶過，這次不重複搶（按 Q 可手動搶）"); }
        return;
      }
      const restock = pendingKind !== null;
      const target = avail[0]; // avail 已依利潤由高到低排序（白名單也一樣，越賺錢越優先）
      if (!target) return;
      // 白名單／很可以買 dealsPanel 已經響過；白名單補貨在重新載入前也已響過。其餘達標商品在這裡補一次提醒。
      const needAlert = pendingKind !== "wl" && !(target.wl || target.hot);
      if (prefs.mode === "manual") {
        if (restock && needAlert) { grabbed = true; alertTone(false); flashTitle("有利潤商品 " + target.c.name); desktopNotify(`${target.c.name} 利潤 ${(target.gain ?? 0).toLocaleString("en-US")}`); addLog("手動模式：有達標商品，按 Q 搶第一順位"); }
        return;
      }
      if (!cfg.autoOpen) return;
      if (hourFull()) { capNotice(); return; }
      if (recentGrabs().length >= 10) { addLog("10 分鐘內已自動搶 10 件，達上限，不再自動搶"); grabbed = true; return; }
      if (needAlert) { alertTone(false); desktopNotify(`${target.c.name} 利潤 ${(target.gain ?? 0).toLocaleString("en-US")}`); }
      $(".hits").innerHTML = `<div class="hit">${target.wl ? "白名單" : "利潤 " + (target.gain ?? 0).toLocaleString("en-US")}：${target.c.name.replace(/</g, "&lt;")}</div>`;
      grab(target.c.el, target.c.name, target.wl ? "白名單" : "利潤 " + (target.gain ?? 0).toLocaleString("en-US"));
    };

    function hitAlert(hits, initial, fresh) {
      $(".hits").innerHTML = hits.map((h) => `<div class="hit">${initial ? "目前有貨" : "補貨"}：${h.name.replace(/</g, "&lt;")} ×${h.stock}（${h.price} NP）</div>`).join("");
      const msg = hits.map((h) => `${h.name} ×${h.stock}`).join("、");
      addLog("命中 " + msg);
      // 載入頁面時就有的貨：提示音和自動搶都交給左下角清單那邊（onDeals）處理，這裡只記錄。
      if (initial) return;
      // 背景偵測到的白名單補貨：馬上提醒。
      const doAlert = () => { alertTone(true); flashTitle("補貨 " + hits[0].name); desktopNotify(msg); };
      if (navigating) { doAlert(); return; }
      if (prefs.mode === "manual") {
        doAlert();
        if (fresh) { runSoon(); setSt("補貨了，按 Q 搶第一順位", "#c0392b"); }
        else reloadFor("wl", "補貨了，重新載入頁面…按 Q 搶第一順位");
        return;
      }
      if (!cfg.autoOpen) { doAlert(); if (fresh) runSoon(); return; }
      if (fresh) { // 新庫存已換進畫面：交給搶貨清單依利潤排序，搶最賺錢的那件（白名單和達標商品一起比）
        pendingKind = "wl"; grabbed = false; skipLogged = false;
        runSoon();
        doAlert();
        return;
      }
      const live = findLiveItem(hits[0].name);
      if (live) { // 畫面上已有這個商品（含剛換進來的）：先點開購買視窗，再響提示音
        if (!recentlyGrabbed(hits[0].name)) grab(live, hits[0].name, "白名單補貨");
        doAlert();
      } else { doAlert(); reloadFor("wl", "補貨了，重新載入頁面…"); }
    }

    function reloadFor(k, text) {
      navigating = true;
      try { sessionStorage.setItem(PENDING_KEY, JSON.stringify({ n: "", t: Date.now(), k })); } catch {}
      setSt(text, "#c0392b");
      location.reload();
    }
    // 不重新載入：把背景抓到的最新商品列表（新庫存、新購買連結）直接換進畫面，省下整頁載入的 1～3 秒。
    // 商品在 <form name="items_for_sale"> 裡（售罄時只有一行售罄訊息，補貨後換成商品）。
    function refreshLive(doc) {
      try {
        const liveForm = document.querySelector('form[name="items_for_sale"]');
        const newForm = doc.querySelector('form[name="items_for_sale"]');
        if (!liveForm || !newForm || !newForm.querySelector(".shop-item")) return false;
        liveForm.innerHTML = newForm.innerHTML;
        return true;
      } catch { return false; }
    }
    // 換進新商品後，立刻讓行情標籤／搶貨清單用新畫面重算（它正在查價的話等一下再算）
    function runSoon(tries) {
      if (!running) { run(); return; }
      if ((tries || 0) < 30) setTimeout(() => runSoon((tries || 0) + 1), 100);
    }

    // 補貨了但沒有白名單商品：搶貨模式看利潤的話，用最新行情判斷（已存的行情確定都沒利潤就不用）
    function mayQualify(changed) {
      const cache = loadCache();
      const thr = prefs.mode in MODE_MIN ? MODE_MIN[prefs.mode] : PROFIT_GOOD;
      return changed.some((it) => {
        const h = cache[it.name + "|" + (it.img || "")] || cache[it.name + "|"];
        if (!h) return true;                 // 沒存過行情：保險起見檢查
        if (Date.now() - h.t > CACHE_MS) return true; // 行情超過 1 小時：可能已過期，保險起見檢查
        if (h.v == null || !it.priceNum) return false;
        if (prefs.hideHts && h.s === "hts") return false;
        return thr != null && h.v - it.priceNum >= thr;
      });
    }
    function handleRestock(changed, hits, doc) {
      if (navigating) return;
      const wantProfit = prefs.mode !== "wl" && mayQualify(changed);
      if (!hits.length && !wantProfit) { if (prefs.mode !== "wl") addLog("補貨：已存行情都沒達標，不處理"); return; }
      const fresh = refreshLive(doc);
      if (hits.length) { hitAlert(hits, false, fresh); return; }
      if (fresh) {
        pendingKind = "profit"; grabbed = false; skipLogged = false; // 這是補貨觸發的：利潤判斷通過就自動搶（手動模式只提醒）
        setSt("補貨了，用最新行情判斷…", "#c0392b");
        runSoon();
      } else reloadFor("profit", "補貨了，重新載入檢查利潤商品…");
    }

    function updateWatchStatus() {
      if (navigating || !cfg.running) return;
      const now = Date.now();
      const suffix = cfg.autoOpen ? "" : " (已停止搶貨)";
      if (cfg.smartPace && now < clearSprintUntil) setSt("高速戒備中 (2~3秒)" + suffix, "#d35400");
      else if (cfg.smartPace && lastRestockAt && now - lastRestockAt < 120000) setSt("補貨後微降速 (6~8秒)" + suffix, "#2980b9");
      else setSt("盯貨中" + suffix, cfg.autoOpen ? "#27ae60" : "#c0392b");
    }

    // ---------- 主迴圈 ----------
    let prev = null, polling = false, failStreak = 0, backoffMs = 0;
    async function poll() {
      if (polling || navigating || !cfg.running) return;
      polling = true;
      try {
        const res = await fetch(location.href, { credentials: "include", cache: "no-store" });
        const html = await res.text();
        try { sessionStorage.setItem(ALIVE_KEY, String(Date.now())); } catch {}
        // 商店售罄期間若無新商品，直接略過 DOMParser 整頁解析，降低背景 CPU 負載
        if (res.ok && prev && prev.size === 0 && !html.includes("shop-item") && html.includes("soldOutMessage")) {
          failStreak = 0;
          $(".last").textContent = "上次檢查 " + new Date().toLocaleTimeString("en-GB");
          updateWatchStatus();
          return;
        }
        const doc = new DOMParser().parseFromString(html, "text/html");
        const items = parseShop(doc);
        const isShopPage = !!(doc.querySelector('form[name="items_for_sale"]') || doc.querySelector(".soldOutMessage"));
        if (!res.ok || !isShopPage) {
          failStreak++;
          if (failStreak < 3) {
            backoffMs = 15000; // 可能被限流：15 秒後再試
            setSt(`抓到的不是商店頁（HTTP ${res.status}），15 秒後重試（${failStreak}/3）`, "#e67e22");
            addLog(`抓到的不是商店頁（HTTP ${res.status}），退避 15 秒`);
            return;
          }
          cfg.running = false; saveCfg(); refreshButtons();
          setSt("已停止：連續 3 次抓到的不是商店頁（登出、限流或驗證？）HTTP " + res.status, "#c0392b");
          addLog("停止：回傳內容不是商店頁，請手動重新整理檢查");
          alertTone(false);
          return;
        }
        failStreak = 0;
        const cur = new Map(items.map((i) => [norm(i.name), i]));
        if (prev === null) {
          const have = items.filter((i) => wlSet.has(norm(i.name)) && i.stock > 0);
          addLog(items.length ? `開始盯貨：${items.length} 件商品，白名單現貨 ${have.length}` : "開始盯貨：目前售罄，等補貨");
          if (have.length) hitAlert(have, true);
        } else {
          // 偵測商店全店清倉（庫存從有貨突然變 0）：清倉後極高機率在 1 分鐘內補貨，啟動高速戒備
          if (prev.size > 0 && cur.size === 0) {
            clearSprintUntil = Date.now() + 60000;
            addLog("偵測到商店清倉，進入 60 秒高速戒備 (2~3秒)");
          }
          const changed = [];
          for (const [k, it] of cur) {
            const old = prev.get(k);
            if (!old || it.stock > old.stock) changed.push(it);
          }
          if (changed.length) {
            timing.detect = Date.now();
            lastRestockAt = Date.now();
            clearSprintUntil = 0;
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
        setSt("抓取失敗，稍後重試", "#e67e22");
        addLog("錯誤：" + (e && e.message));
      } finally {
        polling = false;
      }
    }

    function nextIntervalMs() {
      const now = Date.now();
      if (cfg.smartPace) {
        if (now < clearSprintUntil) return (2 + Math.random() * 1) * 1000; // 清倉後 60 秒高速戒備：2~3 秒
        if (lastRestockAt && now - lastRestockAt < 120000) {
          // 補貨後 2 分鐘微降速至 6~8 秒（兼顧防封鎖與捕捉分批補貨／清倉）
          const slowMin = Math.max(cfg.minSec, 6);
          const slowMax = Math.max(cfg.maxSec, slowMin + 2, 8);
          const wait = (slowMin + Math.random() * (slowMax - slowMin)) * 1000;
          const remain = 120000 - (now - lastRestockAt);
          return Math.min(wait, Math.max(2000, remain + 200));
        }
      }
      return (cfg.minSec + Math.random() * (cfg.maxSec - cfg.minSec)) * 1000;
    }

    // 背景計時器：用 Web Worker，分頁在背景也不會被瀏覽器降速
    let worker = null, timeoutId = null;
    function schedule(ms) {
      clearTimeout(timeoutId);
      if (!cfg.running) return;
      const wait = ms != null ? ms : nextIntervalMs();
      if (worker) { worker.postMessage(wait); return; }
      timeoutId = setTimeout(tick, wait);
    }
    async function tick() { await poll(); const w = backoffMs || null; backoffMs = 0; schedule(w); }
    try {
      const blob = new Blob(["onmessage=e=>setTimeout(()=>postMessage(1),e.data)"], { type: "application/javascript" });
      worker = new Worker(URL.createObjectURL(blob));
      worker.onmessage = tick;
    } catch { worker = null; }
    // 瀏覽器把上一頁「原樣凍結還原」（腳本不會重跑、畫面是舊的）：重新載入，並接著搶下一件
    window.addEventListener("pageshow", (e) => {
      if (!e.persisted) return;
      try { sessionStorage.setItem(PENDING_KEY, JSON.stringify({ n: "", t: Date.now(), k: "profit" })); } catch {}
      location.reload();
    });
    schedule(0);
    if (lastDeals.length) onDeals(lastDeals); // 左下角清單在這之前已經算好的話，補跑一次
  })();
})();
