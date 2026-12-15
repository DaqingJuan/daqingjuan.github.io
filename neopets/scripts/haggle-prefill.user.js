// ==UserScript==
// @name         Haggle Price Prefill
// @namespace    neopets-haggle-prefill
// @version      1.15
// @description  NPC shop haggle page: prefill the offer box with the shopkeeper's full asking price (no haggling); press Q (or Enter) to click the page's own submit button, or let it click Haggle for you once the offer box has a number. Never clicks while the page shows any captcha.
// @match        https://www.neopets.com/haggle.phtml*
// @grant        none
// @run-at       document-end
// @downloadURL  https://daqingjuan.github.io/neopets/scripts/haggle-prefill.user.js
// @updateURL    https://daqingjuan.github.io/neopets/scripts/haggle-prefill.user.js
// ==/UserScript==
//
// v1.15：
//   - 修正：頁面上的餘額（You have … on hand）被當成店主開價，會把自己的 NP 餘額（例如 2,000 萬）填進出價並自動送出。現在讀價時排除餘額行。
//   - 自動送出需要市價比對：沒有市價時只填入，不自動送出，提示自己按。
// v1.14：
//   - 併入磁碟版 v1.11 的讀價備援：前面的讀法都讀不到時，再依「店主說話」關鍵字與店主頭像附近的文字找開價。
//   - 其餘行為與 v1.13 相同。

(function () {
  'use strict';

  const HIGH_PRICE_RATIO = 1.5; // 開價高於市價超過 1.5 倍時視為異常並攔截

  function findInput() {
    return document.querySelector('input[name="current_offer"]') ||
      [...document.querySelectorAll('form input[type="text"], form input[type="number"], form input:not([type])')]
        .find(i => i.offsetParent !== null);
  }

  function extractNpNumbers(text) {
    return [...String(text || '').matchAll(/([\d][\d,]*)\s*(?:Neopoints|NP\b|新幣)/gi)]
      .map(m => parseInt(m[1].replace(/,/g, ''), 10))
      .filter(n => n > 0);
  }

  // 餘額行（You have … on hand、Bank、Balance）不是店家開價，一律排除
  const BALANCE_TEXT = /on hand|bank balance|balance|current np|餘額/i;
  // 逐個元素取數字（略過頁首、導覽列、外掛標籤與含餘額的整塊容器），回傳依頁面順序的數字
  function npNumbersIn(root) {
    if (!root) return [];
    const out = [];
    const els = [root, ...root.querySelectorAll('p, div, td, th, span, li, b, strong, font, center, label, h1, h2, h3, h4')];
    for (const el of els) {
      if (el.closest && el.closest('header, nav, footer, #header, #footer, .nav-top__2020, [id*="npanchor"], [class*="np-text"], .hpp-badge, .hpp-auto, .hpp-timing, script, style')) continue;
      const t = (el.innerText || el.textContent || '').trim();
      if (!t || BALANCE_TEXT.test(t)) continue;
      out.push(...extractNpNumbers(t));
    }
    return out;
  }

  // 備援一：找含「店主說話」關鍵字的區塊（只在前面的讀法都讀不到時才用）
  function findAskingPriceByKeyword(input) {
    const scopes = [];
    const said = [...document.querySelectorAll('p, div, td, span, b')]
      .filter(e => /shopkeeper|says|less than|want|offer/i.test(e.textContent) && /Neopoints|\bNP\b/i.test(e.textContent))
      .sort((a, b) => a.textContent.length - b.textContent.length);
    if (said[0]) scopes.push(said[0]);
    if (input && input.form) scopes.push(input.form.parentElement || input.form);
    for (const el of scopes) {
      const nums = npNumbersIn(el);
      if (nums.length) return nums[nums.length - 1];
    }
    return null;
  }
  // 備援二：店主頭像附近的對話文字
  function findAskingPriceByKeeper() {
    const keeperImg = document.querySelector('img[src*="shopkeepers"], img[src*="/shops/"]');
    if (!keeperImg) return null;
    let box = keeperImg.parentElement;
    for (let k = 0; k < 3 && box && box !== document.body; k++) {
      const nums = npNumbersIn(box);
      if (nums.length) return nums[nums.length - 1];
      box = box.parentElement;
    }
    return null;
  }

  function findAskingPrice(input) {
    // 1. 優先在出價表單附近找數字
    let cur = (input && input.form) || input;
    for (let depth = 0; depth < 4 && cur && cur.parentElement; depth++) {
      cur = cur.parentElement;
      if (cur === document.body || cur.id === 'content' || cur.id === 'main' || cur.tagName === 'MAIN') break;
      const nums = npNumbersIn(cur);
      if (nums.length) return nums[0];
    }

    const kw = findAskingPriceByKeyword(input);
    if (kw) return kw;
    const kp = findAskingPriceByKeeper();
    if (kp) return kp;
    // 2. 退回主內容區（排除頁首、餘額、外掛標籤），取第一個符合的 NP 數字
    const mainRoot = document.querySelector('#content, .content, #main, main') || document.body;
    const mainNums = npNumbersIn(mainRoot);
    if (mainNums.length) return mainNums[0];

    return null;
  }

  const HAGGLE_HINT_KEY = 'npt-haggle-hint';
  function readHaggleHint() {
    try {
      const raw = JSON.parse(sessionStorage.getItem(HAGGLE_HINT_KEY) || 'null');
      if (!raw || !raw.price || Date.now() - raw.t > 120000) return null;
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
  const AUTO_KEY = 'hpp-auto-haggle';
  const autoOn = () => { try { return localStorage.getItem(AUTO_KEY) !== '0'; } catch (e) { return true; } };
  const setAuto = (v) => { try { localStorage.setItem(AUTO_KEY, v ? '1' : '0'); } catch (e) {} };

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

  function petCaptcha(input) {
    const form = (input && input.form) || document;
    return form.querySelector('input[type="image"]') ||
      document.querySelector('input[type="image"][src*="captcha"], img[src*="captcha"]');
  }

  function isTurnstilePending() {
    const cf = document.querySelector('.cf-turnstile, [id*="turnstile"], iframe[src*="challenges.cloudflare.com"]');
    const tok = document.querySelector('input[name="cf-turnstile-response"]');
    if (tok && !tok.value) return true;
    if (cf && (!tok || !tok.value)) return true;
    return false;
  }

  function findSubmit(input) {
    const form = (input && input.form) || document;
    return [...form.querySelectorAll('button[type="submit"], input[type="submit"], button:not([type])')]
      .find(b => b.offsetParent !== null && !b.disabled) || null;
  }

  function badge(input, price, offer, hint, marketPrice = null, isError = false) {
    input.parentElement && input.parentElement.querySelector('.hpp-badge') && input.parentElement.querySelector('.hpp-badge').remove();
    input.parentElement && input.parentElement.querySelector('.hpp-auto') && input.parentElement.querySelector('.hpp-auto').remove();
    const b = document.createElement('span');
    b.className = 'hpp-badge';
    const mktTxt = marketPrice ? `（市價約 ${marketPrice.toLocaleString()}）` : '';
    b.textContent = ' ← ' + (price ? price.toLocaleString() : '?') + ' → ' + (offer ? offer.toLocaleString() : '?') + mktTxt + ' ' + hint;
    b.style.cssText = `margin-left:6px;padding:2px 6px;border-radius:4px;background:${isError ? '#c0392b' : '#2e7d32'};color:#fff;font:bold 12px sans-serif;white-space:pre-wrap;display:inline-block;max-width:540px;vertical-align:top;`;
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

  let target = null, submitted = false, submitting = false, lockedHighPrice = false;

  document.addEventListener('keydown', (e) => {
    if (!HOTKEY || !target || submitted || lockedHighPrice) return;
    if (e.key.toLowerCase() !== HOTKEY || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    if (e.target !== target && e.target.closest && e.target.closest('input, textarea, select, [contenteditable]')) return;
    e.preventDefault();
    if (petCaptcha(target) || isTurnstilePending()) return;
    const btn = findSubmit(target);
    if (!btn) return;
    submitted = true;
    btn.click();
  }, true);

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

    const isFullOrPoor =
      /carrying too many items|you can't carry any more|inventory is full|50 items/i.test(rawRes) ||
      /not enough neopoints|can't afford|cannot afford/i.test(rawRes);

    if (isFullOrPoor) {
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
    const waitMs = 1400 + Math.floor(Math.random() * 900);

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
    const usedFallback = !domPrice && tries >= 3 && hintData && !hintData.used;
    const price = domPrice || (usedFallback ? hintData.price : null);
    const prefilled = input ? (parseInt(String(input.value).replace(/,/g, ''), 10) || 0) : 0;

    if ((!input || (!price && !prefilled)) && tries++ < 20) { setTimeout(start, 150); return; }
    if (!input) return;
    if (!price && !prefilled) {
      target = input;
      badge(input, null, 0, '讀不到店主開價，請自己填價再送出（自動送出已略過）\n頁面上寫的：' + pageClues(input), hintData?.market || null, true);
      return;
    }

    const marketPrice = hintData?.market || null;
    if (price && marketPrice && price > marketPrice * HIGH_PRICE_RATIO) {
      target = input;
      lockedHighPrice = true;
      badge(
        input,
        price,
        0,
        `⛔ 抓到異常高價（超過市價 ${HIGH_PRICE_RATIO} 倍），已攔截填入與自動送出！`,
        marketPrice,
        true
      );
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
    // 沒有市價可比對時只填入、不自動送出，避免未經比對的價格直接出價
    const noMarket = !marketPrice && autoOn();
    badge(input, price, offer, noMarket ? hint + '\n⚠ 沒有市價可比對，未自動送出，請確認價格後自己按' : hint, marketPrice, false);
    timingBadge('議價頁就緒');

    (cap || btn || input).scrollIntoView({ behavior: 'instant', block: 'center' });
    if (!cap) { try { input.focus({ preventScroll: true }); input.select && input.select(); } catch (err) {} }

    if (autoOn() && !submitted && marketPrice) autoSubmit(input, price, offer, marketPrice);
  })();

  function autoSubmit(input, price, offer, marketPrice = null) {
    const t0 = Date.now();
    const say = (msg, isError = false) => badge(input, price, offer, msg, marketPrice, isError);
    const iv = setInterval(() => {
      if (submitted || submitting || lockedHighPrice) { clearInterval(iv); return; }
      if (!autoOn()) { clearInterval(iv); return; }
      const v = parseInt(String(input.value).replace(/,/g, ''), 10) || 0;
      if (v <= 0) { clearInterval(iv); say('出價欄是空的，不自動送出，請自己填'); return; }
      if (petCaptcha(input)) { clearInterval(iv); say('這頁有驗證圖，請自己完成驗證再送出'); return; }
      const b = findSubmit(input);
      if (b && !isTurnstilePending()) {
        clearInterval(iv);
        if (!autoQuotaOk()) { say('這件商品已自動議價太多次（或全部合計過多），改由你自己送出'); return; }
        submitting = true;
        const jitter = 120 + Math.floor(Math.random() * 140);
        setTimeout(() => {
          if (submitted || !autoOn() || lockedHighPrice || !autoQuotaOk() || petCaptcha(input) || isTurnstilePending()) {
            submitting = false;
            return;
          }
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
