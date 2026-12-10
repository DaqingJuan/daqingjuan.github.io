// ==UserScript==
// @name         Haggle Price Prefill
// @namespace    neopets-haggle-prefill
// @version      1.11
// @description  NPC shop haggle page: prefill the offer box with the shopkeeper's full asking price (no haggling); press Q (or Enter) to click the page's own submit button, or let it click Haggle for you once the offer box has a number. Never clicks while the page shows any captcha.
// @match        https://www.neopets.com/haggle.phtml*
// @grant        none
// @run-at       document-end
// @downloadURL  https://daqingjuan.github.io/neopets/scripts/haggle-prefill.user.js
// @updateURL    https://daqingjuan.github.io/neopets/scripts/haggle-prefill.user.js
// ==/UserScript==
//
// v1.11（強化價格讀取＋跨腳本備援）：
//   - 店主開價先用 v1.9 的關鍵字讀法，讀不到才用「從出價表單往上逐層找數字 + Neopoints/NP」的通用掃描（避免通用掃描抓錯數字）。
//   - 若議價頁版面異常仍讀不到開價，且「NPC 商店行情標籤」有存商店頁點擊紀錄（npt-haggle-hint），就用商品原價保底並顯示市價參考。
//
// v1.10（搭配 NPC 商店行情標籤 v6.5.0 協同優化）：
//   - 結果頁若偵測到「背包已滿（50件）」或「身上 NP 不足」，立即停止自動回商店並清除接續狀態，避免無限重複搶貨迴圈。
//   - 修正 Cloudflare Turnstile 剛載入、隱藏欄位尚未生成時可能搶先送出的競態問題，並修正 Turnstile 通過後手動按 Q 沒反應的判斷。
//   - 自動送出等待固定 60ms；回商店固定等 1.5 秒，並同步更新跨分頁節流時間戳。
//   - 左下角計時橫幅補全「就緒→送出」與「送出→結果頁」分段耗時。

(function () {
  'use strict';

  function findInput() {
    return document.querySelector('input[name="current_offer"]') ||
      [...document.querySelectorAll('form input[type="text"], form input[type="number"], form input:not([type])')]
        .find(i => i.offsetParent !== null);
  }

  // 從文字中擷取所有緊接 Neopoints / NP / 新幣 的正整數
  function extractNpNumbers(text) {
    return [...String(text || '').matchAll(/([\d][\d,]*)\s*(?:Neopoints|NP\b|新幣)/gi)]
      .map(m => parseInt(m[1].replace(/,/g, ''), 10))
      .filter(n => n > 0);
  }

  // 先用舊的「店主說的話」關鍵字讀法（v1.9 一直在用），讀不到才用下面的通用掃描
  function findAskingPriceByKeyword(input) {
    const scopes = [];
    const said = [...document.querySelectorAll('p, div, td, span, b')]
      .filter(e => /shopkeeper|says|less than|want|offer/i.test(e.textContent) && /Neopoints|\bNP\b/i.test(e.textContent))
      .sort((a, b) => a.textContent.length - b.textContent.length);
    if (said[0]) scopes.push(said[0]);
    if (input && input.form) scopes.push(input.form.parentElement || input.form);
    for (const el of scopes) {
      const nums = extractNpNumbers(el.textContent);
      if (nums.length) return nums[nums.length - 1];
    }
    return null;
  }

  // 多層級搜尋店主開價（不依賴特定英文動詞，並排除頁首 NP 餘額）
  function findAskingPrice(input) {
    const kw = findAskingPriceByKeyword(input);
    if (kw) return kw;
    // 1. 從出價欄表單往上找 1～5 層（停在主要內容容器內，不會碰到頁首導覽列）
    let cur = (input && input.form) || input;
    for (let depth = 0; depth < 5 && cur && cur.parentElement; depth++) {
      cur = cur.parentElement;
      if (cur === document.body || cur.id === 'content' || cur.id === 'main' || cur.tagName === 'MAIN') break;
      const nums = extractNpNumbers(cur.textContent);
      if (nums.length) return nums[nums.length - 1];
    }

    // 2. 直接找店主頭像附近的對話區塊
    const keeperImg = document.querySelector('img[src*="shopkeepers"], img[src*="/shops/"]');
    if (keeperImg) {
      let box = keeperImg.parentElement;
      for (let k = 0; k < 3 && box && box !== document.body; k++) {
        const nums = extractNpNumbers(box.textContent);
        if (nums.length) return nums[nums.length - 1];
        box = box.parentElement;
      }
    }

    // 3. 退回主內容區，複製節點並剔除頁首／餘額／本腳本標籤後再比對
    const mainRoot = document.querySelector('#content, .content, #main, main') || document.body;
    if (mainRoot) {
      const clone = mainRoot.cloneNode(true);
      clone.querySelectorAll('header, nav, footer, #header, #footer, .nav-top__2020, [id*="npanchor"], [class*="np-text"], .hpp-badge, .hpp-auto, .hpp-timing, script, style')
        .forEach(el => el.remove());
      const nums = extractNpNumbers(clone.textContent);
      if (nums.length) return nums[nums.length - 1];
    }

    return null;
  }

  // 讀取由「NPC 商店行情標籤」在點擊商品時寫入的備援開價
  const HAGGLE_HINT_KEY = 'npt-haggle-hint';
  function readHaggleHint() {
    try {
      const raw = JSON.parse(sessionStorage.getItem(HAGGLE_HINT_KEY) || 'null');
      if (!raw || !raw.price || Date.now() - raw.t > 120000) return null;
      // 確認當前議價頁確實是該商品（比對圖片 ID 或頁面品名）
      const pageHtml = document.body ? document.body.innerHTML : '';
      const imgMatch = raw.img && pageHtml.includes('/items/' + raw.img);
      const nameMatch = raw.name && (document.body?.innerText || '').toLowerCase().includes(raw.name.toLowerCase());
      if (imgMatch || nameMatch) return raw;
    } catch (e) {}
    return null;
  }
  function markHaggleHintUsed() {
    try {
      const raw = JSON.parse(sessionStorage.getItem(HAGGLE_HINT_KEY) || 'null');
      if (raw) { raw.used = true; sessionStorage.setItem(HAGGLE_HINT_KEY, JSON.stringify(raw)); }
    } catch (e) {}
  }

  function setValue(input, v) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, String(v));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  const HOTKEY = 'q';

  // 自動按 Haggle：開關存在 localStorage，預設開
  const AUTO_KEY = 'hpp-auto-haggle';
  const autoOn = () => { try { return localStorage.getItem(AUTO_KEY) !== '0'; } catch (e) { return true; } };
  const setAuto = (v) => { try { localStorage.setItem(AUTO_KEY, v ? '1' : '0'); } catch (e) {} };

  // 安全閥：每件商品各自 3 分鐘最多自動送 6 次，全部合計最多 20 次
  const CNT_KEY = 'hpp-auto-count', MAX_PER_ITEM = 6, MAX_ALL = 20, WINDOW_MS = 180000;
  const itemId = (location.search.match(/obj_info_id=(\d+)/) || [])[1] || '?';
  function quotaArr() {
    try { return JSON.parse(sessionStorage.getItem(CNT_KEY) || '[]').filter(x => x && x.t && Date.now() - x.t < WINDOW_MS); } catch (e) { return []; }
  }
  function autoQuotaOk() { const a = quotaArr(); return a.filter(x => x.id === itemId).length < MAX_PER_ITEM && a.length < MAX_ALL; }
  function autoQuotaUse() {
    const a = quotaArr(); a.push({ t: Date.now(), id: itemId });
    try { sessionStorage.setItem(CNT_KEY, JSON.stringify(a)); } catch (e) {}
  }

  // 一定要人點的驗證圖（點寵物那種）
  function petCaptcha(input) {
    const form = (input && input.form) || document;
    return form.querySelector('input[type="image"]') ||
      document.querySelector('input[type="image"][src*="captcha"], img[src*="captcha"]');
  }

  // Cloudflare Turnstile 是否仍在驗證中
  function isTurnstilePending() {
    const cf = document.querySelector('.cf-turnstile, [id*="turnstile"], iframe[src*="challenges.cloudflare.com"]');
    const tok = document.querySelector('input[name="cf-turnstile-response"]');
    if (tok && !tok.value) return true;
    if (cf && (!tok || !tok.value)) return true;
    return false;
  }

  // 頁面自己的送出按鈕
  function findSubmit(input) {
    const form = (input && input.form) || document;
    return [...form.querySelectorAll('button[type="submit"], input[type="submit"], button:not([type])')]
      .find(b => b.offsetParent !== null && !b.disabled) || null;
  }

  function badge(input, price, offer, hint, marketPrice = null) {
    input.parentElement && input.parentElement.querySelector('.hpp-badge') && input.parentElement.querySelector('.hpp-badge').remove();
    input.parentElement && input.parentElement.querySelector('.hpp-auto') && input.parentElement.querySelector('.hpp-auto').remove();
    const b = document.createElement('span');
    b.className = 'hpp-badge';
    const mktTxt = marketPrice ? `（市價約 ${marketPrice.toLocaleString()}）` : '';
    b.textContent = ' ← ' + (price ? price.toLocaleString() : '?') + ' → ' + (offer ? offer.toLocaleString() : '?') + mktTxt + ' ' + hint;
    b.style.cssText = 'margin-left:6px;padding:2px 6px;border-radius:4px;background:#2e7d32;color:#fff;font:bold 12px sans-serif;white-space:pre-wrap;display:inline-block;max-width:540px;vertical-align:top;';
    input.insertAdjacentElement('afterend', b);
    const lab = document.createElement('label');
    lab.className = 'hpp-auto';
    lab.style.cssText = 'margin-left:8px;font:12px sans-serif;cursor:pointer;';
    const cb = document.createElement('input');
    cb.type = 'checkbox'; cb.checked = autoOn(); cb.style.verticalAlign = 'middle';
    cb.addEventListener('change', () => setAuto(cb.checked));
    lab.appendChild(cb); lab.appendChild(document.createTextNode(' 自動按 Haggle'));
    b.insertAdjacentElement('afterend', lab);
  }

  let target = null, submitted = false, submitting = false;

  // Q：幫你按頁面上的送出按鈕
  document.addEventListener('keydown', (e) => {
    if (!HOTKEY || !target || submitted) return;
    if (e.key.toLowerCase() !== HOTKEY || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    if (e.target !== target && e.target.closest && e.target.closest('input, textarea, select, [contenteditable]')) return;
    e.preventDefault();
    if (petCaptcha(target) || isTurnstilePending()) return;
    const btn = findSubmit(target);
    if (!btn) return;
    submitted = true;
    btn.click();
  }, true);

  // 計時顯示
  function timingBadge(label, extra) {
    let t = null;
    try { t = JSON.parse(sessionStorage.getItem('npt-timing') || 'null'); } catch (e) {}
    if (!t || !t.open || !t.yes || Date.now() - t.yes > 120000) return;
    const now = Date.now();
    const f = (a, b) => (a && b ? ((b - a) / 1000).toFixed(2) + 's' : '–');
    let txt = '⏱ ';
    if (t.detect) txt += '偵測→開窗 ' + f(t.detect, t.open) + '｜';
    txt += '開窗→Yes ' + f(t.open, t.yes);
    if (label === '結果頁' && t.submit) {
      txt += '｜Yes→送出 ' + f(t.yes, t.submit) + '｜送出→結果 ' + f(t.submit, now);
    } else {
      txt += '｜Yes→' + label + ' ' + f(t.yes, now);
    }
    if (t.detect) txt += '｜共 ' + f(t.detect, now);
    if (extra) txt += '\n' + extra;
    let el = document.querySelector('.hpp-timing');
    if (!el) {
      el = document.createElement('div');
      el.className = 'hpp-timing';
      el.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:99999;max-width:380px;white-space:pre-wrap;background:#222c;color:#fff;padding:5px 9px;border-radius:7px;font:12px/1.4 sans-serif;';
      (document.body || document.documentElement).appendChild(el);
    }
    el.textContent = txt;
    try { t.ready = t.ready || now; sessionStorage.setItem('npt-timing', JSON.stringify(t)); } catch (e) {}
  }

  function resultRawLine() {
    const lines = (document.body ? document.body.innerText : '').split('\n').map(x => x.trim()).filter(Boolean);
    return lines.find(x => /thank|sold out|cannot|can't|won't|sorry|unable|verify|accept|offer|not enough|afford|carrying|50 items/i.test(x) && x.length < 220) || '';
  }

  // 自動搶流程：議價結果頁（沒有出價欄）→ 回原本那間商店
  let returning = false;
  function returnToShopIfGrabbing() {
    if (returning) return true;
    let last = 0, shop = null;
    try { last = +sessionStorage.getItem('npt-last-grab') || 0; shop = sessionStorage.getItem('npt-shop-url'); } catch (e) {}
    if (!last || Date.now() - last > 600000 || !shop) return false;
    let on = true;
    try { on = localStorage.getItem('hpp-auto-return') !== '0'; } catch (e) {}
    if (!on) return false;
    returning = true;

    const rawRes = resultRawLine();
    timingBadge('結果頁', rawRes ? '結果：' + rawRes : '');

    if (/carrying too many|inventory is full|50 items|not enough|afford/i.test(rawRes)) {
      try { sessionStorage.removeItem('npt-last-grab'); } catch (e) {}
      const warnBar = document.createElement('div');
      warnBar.style.cssText = 'position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:99999;background:#c0392b;color:#fff;padding:7px 14px;border-radius:8px;font:bold 13px sans-serif;box-shadow:0 2px 8px #0005;';
      warnBar.textContent = '⛔ 背包已滿或 NP 不足，已停止自動回商店（請先清理背包或補錢）';
      (document.body || document.documentElement).appendChild(warnBar);
      return true;
    }

    const id = (shop.match(/obj_type=(\d+)/) || [])[1];
    const links = [...document.querySelectorAll('a[href*="objects.phtml"]')]
      .filter(a => /type=shop/.test(a.href) && (!id || new RegExp('obj_type=' + id + '(&|$)').test(a.href)));
    const link = links.find(a => a.querySelector('img')) || links[0] || null;
    const waitMs = 1500;

    const bar = document.createElement('div');
    bar.style.cssText = 'position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:99999;background:#1f9d55;color:#fff;padding:6px 12px;border-radius:8px;font:bold 13px sans-serif;box-shadow:0 2px 8px #0005;';
    bar.textContent = `🔙 ${(waitMs / 1000).toFixed(1)} 秒後回商店繼續搶 `;
    const mk = (t, fn) => { const b = document.createElement('button'); b.textContent = t; b.style.cssText = 'margin-left:6px;font:inherit;padding:1px 7px;border-radius:5px;border:0;cursor:pointer;'; b.onclick = fn; bar.appendChild(b); };
    const timer = setTimeout(() => {
      try {
        sessionStorage.setItem('npt-pending-hit', JSON.stringify({ n: '', t: Date.now(), k: 'profit' }));
        const c = JSON.parse(localStorage.getItem('npt-global-coord-v1') || '{}') || {};
        c.lastPollAt = Date.now();
        localStorage.setItem('npt-global-coord-v1', JSON.stringify(c));
      } catch (e) {}
      if (link) link.click(); else location.href = shop;
    }, waitMs);
    mk('取消', () => { clearTimeout(timer); bar.remove(); });
    mk('不再自動回', () => { clearTimeout(timer); try { localStorage.setItem('hpp-auto-return', '0'); } catch (e) {} bar.remove(); });
    (document.body || document.documentElement).appendChild(bar);
    return true;
  }

  function pageClues(input) {
    const area = (input.form && (input.form.parentElement || input.form)) || document.body;
    const lines = (area.innerText || '').split('\n').map(x => x.trim()).filter(Boolean);
    return lines.slice(0, 8).join(' / ').slice(0, 300) || '（附近沒有文字）';
  }

  let tries = 0;
  (function start() {
    const input = findInput();
    if (!input && returnToShopIfGrabbing()) return;
    const domPrice = findAskingPrice(input);
    const hintData = readHaggleHint();
    // 前 3 次優先等議價頁文字載入；若第 3 次仍讀不到文字，直接啟用商店頁傳來的備援開價
    const usedFallback = !domPrice && tries >= 3 && hintData && !hintData.used;
    const price = domPrice || (usedFallback ? hintData.price : null);
    const prefilled = input ? (parseInt(String(input.value).replace(/,/g, ''), 10) || 0) : 0;

    if ((!input || (!price && !prefilled)) && tries++ < 20) { setTimeout(start, 150); return; }
    if (!input) return;
    if (!price && !prefilled) {
      target = input;
      badge(input, null, 0, '讀不到店主開價，請自己填價再送出（自動送出已略過）\n頁面上寫的：' + pageClues(input));
      return;
    }

    if (hintData && !hintData.used) markHaggleHintUsed();
    target = input;
    const cap = petCaptcha(input);
    const btn = findSubmit(input);
    const fbTag = usedFallback ? '（商店原價備援）' : '';
    const hint = (cap ? '這頁有驗證圖，請自己完成驗證再送出'
      : (btn && !isTurnstilePending()) ? (HOTKEY ? '按 ' + HOTKEY.toUpperCase() + ' 或 Enter 送出' : '按 Enter 送出')
      : '送出按鈕還不能按，等網站驗證…') + fbTag;

    let offer = prefilled;
    if (!offer && price) { offer = price; setValue(input, offer); }
    const marketPrice = hintData?.market || null;
    badge(input, price, offer, hint, marketPrice);
    timingBadge('議價頁就緒');

    (cap || btn || input).scrollIntoView({ behavior: 'instant', block: 'center' });
    if (!cap) { try { input.focus({ preventScroll: true }); input.select && input.select(); } catch (err) {} }

    if (autoOn() && !submitted) autoSubmit(input, price, offer, marketPrice);
  })();

  function autoSubmit(input, price, offer, marketPrice = null) {
    const t0 = Date.now();
    const say = (msg) => badge(input, price, offer, msg, marketPrice);
    const iv = setInterval(() => {
      if (submitted || submitting) { clearInterval(iv); return; }
      if (!autoOn()) { clearInterval(iv); return; }
      const v = parseInt(String(input.value).replace(/,/g, ''), 10) || 0;
      if (v <= 0) { clearInterval(iv); say('出價欄是空的，不自動送出，請自己填'); return; }
      if (petCaptcha(input)) { clearInterval(iv); say('這頁有驗證圖，請自己完成驗證再送出'); return; }
      const b = findSubmit(input);
      if (b && !isTurnstilePending()) {
        clearInterval(iv);
        if (!autoQuotaOk()) { say('這件商品已自動議價太多次（或全部合計過多），改由你自己送出'); return; }
        submitting = true;
        const jitter = 60;
        setTimeout(() => {
          if (submitted || !autoOn() || petCaptcha(input) || isTurnstilePending()) { submitting = false; return; }
          const liveBtn = findSubmit(input);
          if (!liveBtn) { submitting = false; return; }
          submitted = true;
          submitting = false;
          autoQuotaUse();
          try {
            const t = JSON.parse(sessionStorage.getItem('npt-timing') || 'null');
            if (t) { t.submit = Date.now(); sessionStorage.setItem('npt-timing', JSON.stringify(t)); }
          } catch (e) {}
          liveBtn.click();
        }, jitter);
        return;
      }
      if (Date.now() - t0 > 15000) { clearInterval(iv); say('等了 15 秒送出按鈕還是不能按（網站驗證沒過？），請自己處理'); }
    }, 40);
  }
})();
