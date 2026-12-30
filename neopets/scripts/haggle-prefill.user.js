// ==UserScript==
// @name         Haggle Price Prefill
// @namespace    neopets-haggle-prefill
// @version      1.22
// @description  NPC shop haggle page: prefill the offer box with the shopkeeper's full asking price (no haggling); press Q (or Enter) to click the page's own submit button, or let it click Haggle for you once the offer box has a number. Never clicks while the page shows any captcha.
// @match        https://www.neopets.com/haggle.phtml*
// @grant        none
// @run-at       document-end
// @downloadURL  https://daqingjuan.github.io/neopets/scripts/haggle-prefill.user.js
// @updateURL    https://daqingjuan.github.io/neopets/scripts/haggle-prefill.user.js
// ==/UserScript==
//
// v1.22：
//   - 結果頁改看整頁看得到的文字（不含頁首／導覽／頁尾）：認得出是成交或售罄才自動回商店；背包滿、NP 不足、認不出的頁面一律停在原頁。
//   - 戰報不再被下一件蓋掉：只沿用「同一件、還沒出結果」的紀錄。
// v1.21：
//   - 串接共用搶貨戰報（localStorage 鍵 npt-battle-log-v1，保留最近 20 筆）：寫入議價頁就緒時間、自動／手動送出時間、攔截或卡驗證原因，以及結果頁分類（成交／SOLD OUT／NP 不足／背包已滿）與回傳原文；寫入避開送出點擊前路徑。
// v1.20：
//   - 驗證頁不自動回商店，並讓補貨監視器停手；認不出的結果頁停在原頁，給「回商店」按鈕。
//   - 商店提示要圖檔名完全相同才採用（apple 不再對上 apple_pie）。
//   - 只有頁面上讀到開價、出價欄沒被改過、且有商品圖可核對時才自動送出；讀不到開價只預填。

(function () {
  'use strict';

  const HIGH_PRICE_RATIO = 1.5;      // 開價高於市價超過 1.5 倍時視為異常並攔截
  const SHOP_PRICE_MAX_RATIO = 1.35; // 開價高於商店原價超過 1.35 倍時攔截
  const SHOP_PRICE_MIN_RATIO = 0.5;  // 開價低於商店原價 0.5 倍時攔截（防抓到無關小數字）

  // ---------- 戰報共用讀寫（與 NPC 商店行情標籤 v6.9.4 同步） ----------
  const BATTLE_KEY = 'npt-battle-log-v1';
  const BATTLE_MAX = 20;
  function getTiming() {
    try { return JSON.parse(sessionStorage.getItem('npt-timing') || 'null'); } catch (e) { return null; }
  }
  function saveTiming(t) {
    try { sessionStorage.setItem('npt-timing', JSON.stringify(t)); } catch (e) {}
  }
  function upsertBattle(id, patch) {
    if (!id) return;
    try {
      const raw = JSON.parse(localStorage.getItem(BATTLE_KEY) || '[]');
      const list = Array.isArray(raw) ? raw : [];
      const idx = list.findIndex(x => x && x.id === id);
      if (idx >= 0) {
        Object.assign(list[idx], patch);
      } else {
        list.unshift(Object.assign({ id, at: Date.now() }, patch));
        if (list.length > BATTLE_MAX) list.length = BATTLE_MAX;
      }
      localStorage.setItem(BATTLE_KEY, JSON.stringify(list));
    } catch (e) {}
  }
  function ensureTiming(hintData) {
    let t = getTiming();
    // 只沿用「同一件、還沒出結果」的紀錄，否則手動買下一件會把上一筆蓋掉
    const sameItem = !t?.name || !hintData?.name || t.name === hintData.name;
    const fresh = t && t.id && !t.resultAt && sameItem && Date.now() - (t.open || t.yes || t.ready || 0) < 180000;
    if (fresh) return t;
    const now = Date.now();
    t = {
      id: 'h-' + now + '-' + Math.random().toString(36).slice(2, 6),
      name: hintData?.name || '',
      wl: !!hintData?.isWl,
      auto: false,
      open: hintData?.t || null,
    };
    saveTiming(t);
    return t;
  }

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

  const EXCLUDE_SEL = 'header, nav, footer, #header, #footer, .nav-top__2020, [id*="npanchor"], [class*="np-text"], .hpp-badge, .hpp-auto, .hpp-timing, script, style, noscript';
  const BALANCE_TEXT = /on hand|bank balance|balance|current np|餘額/i;
  const INLINE_BALANCE = /you\s+have\s+[\d,]+\s*(?:neopoints|np)\s*(?:on\s+hand)?/gi;
  const KEEPER_SPEECH = /shopkeeper|says|want at least|not take less than|won't take less than|go lower than|asking|for this|for it|less than/i;

  function cleanLinesOf(root) {
    if (!root || (root.closest && root.closest(EXCLUDE_SEL))) return [];
    const clone = root.cloneNode(true);
    clone.querySelectorAll(EXCLUDE_SEL).forEach(el => el.remove());
    clone.querySelectorAll('br').forEach(br => br.replaceWith('\n'));
    clone.querySelectorAll('p, div, td, th, tr, li, center, h1, h2, h3, h4, form').forEach(el => {
      el.prepend('\n');
      el.append('\n');
    });
    return (clone.textContent || '')
      .split('\n')
      .map(line => line.replace(INLINE_BALANCE, '').replace(/\s+/g, ' ').trim())
      .filter(line => line && !BALANCE_TEXT.test(line));
  }

  function npNumbersIn(root) {
    const out = [];
    for (const line of cleanLinesOf(root)) {
      out.push(...extractNpNumbers(line));
    }
    return out;
  }

  function findAskingPriceByKeyword() {
    const mainRoot = document.querySelector('#content, .content, #main, main') || document.body;
    const lines = cleanLinesOf(mainRoot);
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!KEEPER_SPEECH.test(lines[i])) continue;
      const nums = extractNpNumbers(lines[i]);
      if (nums.length) return nums[nums.length - 1];
    }
    return null;
  }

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

  function hintPriceOnPage(hintData) {
    if (!hintData || !hintData.price) return null;
    const nums = cleanLinesOf(document.body).join(' ').match(/\d[\d,]*/g) || [];
    return nums.some(t => parseInt(t.replace(/,/g, ''), 10) === hintData.price) ? hintData.price : null;
  }

  function findAskingPrice(input) {
    const kw = findAskingPriceByKeyword();
    if (kw) return kw;

    const kp = findAskingPriceByKeeper();
    if (kp) return kp;

    let cur = (input && input.form) || input;
    for (let depth = 0; depth < 4 && cur && cur.parentElement; depth++) {
      cur = cur.parentElement;
      if (cur === document.body || cur.id === 'content' || cur.id === 'main' || cur.tagName === 'MAIN') break;
      const nums = npNumbersIn(cur);
      if (nums.length) return nums[nums.length - 1];
    }

    const mainRoot = document.querySelector('#content, .content, #main, main') || document.body;
    const mainNums = npNumbersIn(mainRoot);
    if (mainNums.length) return mainNums[0];

    return null;
  }

  function validateOffer(val, shopPrice, marketPrice) {
    if (!val || val <= 0) return { ok: false, reason: '⛔ 出價數字無效，已攔截' };
    if (shopPrice > 0) {
      if (val > shopPrice * SHOP_PRICE_MAX_RATIO) {
        return {
          ok: false,
          reason: `⛔ 開價異常過高（讀到 ${val.toLocaleString()}，超過商店原價 ${shopPrice.toLocaleString()} 的 ${SHOP_PRICE_MAX_RATIO} 倍），已攔截！`
        };
      }
      if (val < shopPrice * SHOP_PRICE_MIN_RATIO) {
        return {
          ok: false,
          reason: `⛔ 開價異常過低（讀到 ${val.toLocaleString()}，低於商店原價 ${shopPrice.toLocaleString()} 的 ${SHOP_PRICE_MIN_RATIO} 倍），疑似抓錯數字，已攔截！`
        };
      }
    }
    if (marketPrice > 0 && val > marketPrice * HIGH_PRICE_RATIO) {
      return {
        ok: false,
        reason: `⛔ 抓到異常高價（超過市價 ${HIGH_PRICE_RATIO} 倍），已攔截填入與自動送出！`
      };
    }
    return { ok: true, reason: '' };
  }

  const HAGGLE_HINT_KEY = 'npt-haggle-hint';
  function pageItemImages() {
    const html = document.body ? document.body.innerHTML : '';
    return new Set([...html.matchAll(/\/items\/([^/"')?]+?)\.(?:gif|png|jpg)/gi)].map(m => m[1]));
  }
  function readHaggleHint() {
    try {
      const raw = JSON.parse(sessionStorage.getItem(HAGGLE_HINT_KEY) || 'null');
      if (!raw || !raw.price || Date.now() - raw.t > 120000) return null;
      const imgs = pageItemImages();
      if (raw.img && imgs.size) return imgs.has(raw.img) ? { ...raw, strong: true } : null;
      if (raw.name && (document.body?.innerText || '').toLowerCase().includes(raw.name.toLowerCase())) return { ...raw, strong: false };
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

  function badge(input, price, offer, hint, marketPrice = null, isError = false, shopPrice = null) {
    input.parentElement && input.parentElement.querySelector('.hpp-badge') && input.parentElement.querySelector('.hpp-badge').remove();
    input.parentElement && input.parentElement.querySelector('.hpp-auto') && input.parentElement.querySelector('.hpp-auto').remove();
    const b = document.createElement('span');
    b.className = 'hpp-badge';
    b.textContent = hint;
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
  let battleId = null;

  function recordManualSubmit() {
    const t = getTiming();
    if (!t || !t.id || t.submit) return;
    const now = Date.now();
    t.submit = now;
    t.submitAuto = false;
    saveTiming(t);
    upsertBattle(t.id, { submit: now, submitAuto: false, outcome: '手動送出→等結果' });
  }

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
    recordManualSubmit();
  }, true);

  // 補記手動按送出、Enter 或點寵物驗證圖送出的時間
  document.addEventListener('submit', () => {
    if (!submitted) { submitted = true; recordManualSubmit(); }
  }, true);
  document.addEventListener('click', (e) => {
    if (submitted) return;
    const hit = e.target.closest?.('form input[type="image"], form button[type="submit"], form input[type="submit"]');
    if (hit) recordManualSubmit();
  }, true);

  function timingBadge(label, extra) {
    const t = getTiming();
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
    t.ready = t.ready || now;
    saveTiming(t);
  }

  // 結果頁看得到的文字，一個區塊一行；不含頁首／導覽／頁尾，也不含隱藏的元素
  function resultLines() {
    if (!document.body) return [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const lines = [];
    let lastBlock = null;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      const text = node.textContent.replace(/\s+/g, ' ').trim();
      if (!text || !el || el.closest(EXCLUDE_SEL)) continue;
      if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true })) continue;
      const block = el.closest('p, div, td, th, li, center, h1, h2, h3, h4, form, body');
      if (block === lastBlock) lines[lines.length - 1] += ' ' + text;
      else lines.push(text);
      lastBlock = block;
    }
    return lines;
  }

  // 只有這些字樣代表「這次交易結束、可以回商店」
  const DONE_TEXT = /accept(?:s|ed)? your offer|i accept|added to your inventory|sold out/i;
  const POOR_TEXT = /not enough neopoints|can'?t afford|cannot afford|(?:do not|don'?t) have enough (?:neopoints|np)/i;
  const FULL_TEXT = /carrying too many|inventory is full|(?:can ?not|can'?t) carry|50 items/i;

  function resultRawLine() {
    return resultLines().find(x => /thank|sold out|cannot|can't|won't|sorry|unable|verify|accept|offer|not enough|have enough|afford|carrying|50 items/i.test(x) && x.length < 220) || '';
  }

  function challengePage() {
    if (/just a moment|attention required|verify you are/i.test(document.title)) return true;
    if (document.querySelector('#challenge-form, #challenge-running, #cf-challenge-running')) return true;
    return /verify (?:that )?you(?:'re| are)(?: a)? human|checking your browser|unusual traffic/i.test(document.body?.innerText || '');
  }
  function verificationPending() {
    if (challengePage() || document.querySelector('input[type="image"][src*="captcha"], img[src*="captcha"]')) return true;
    const tok = document.querySelector('input[name="cf-turnstile-response"]');
    return tok ? !tok.value : !!document.querySelector('.cf-turnstile, [id*="turnstile"]:not(script), iframe[src*="challenges.cloudflare.com"]');
  }
  function markBlocked() {
    try {
      const c = JSON.parse(localStorage.getItem('npt-global-coord-v1') || '{}') || {};
      c.blockedAt = Date.now();
      c.tabId = 'haggle';
      localStorage.setItem('npt-global-coord-v1', JSON.stringify(c));
    } catch (e) {}
  }
  function recordBattleResult() {
    const t = getTiming();
    if (!t || !t.id || t.resultAt) return;
    if (Date.now() - (t.open || t.yes || t.ready || 0) > 180000) return;
    const now = Date.now();
    const rawRes = resultRawLine();
    const bodyTxt = resultLines().join(' ');
    let outcome = '⚠ 其他結果';
    if (challengePage()) outcome = '⛔ 遇到驗證頁';
    else if (/accept(?:s|ed)? your offer|i accept|added to your inventory/i.test(bodyTxt)) outcome = '✅ 成交';
    else if (/sold out/i.test(bodyTxt)) outcome = '❌ SOLD OUT';
    else if (POOR_TEXT.test(bodyTxt)) outcome = '⛔ NP 不足';
    else if (FULL_TEXT.test(bodyTxt)) outcome = '⛔ 背包已滿';
    else if (/not take less|won'?t take less|go lower/i.test(bodyTxt)) outcome = '⚠ 店主拒價';
    t.resultAt = now;
    saveTiming(t);
    upsertBattle(t.id, { resultAt: now, outcome, raw: rawRes || '' });
  }

  function topBar(text, color) {
    const bar = document.createElement('div');
    bar.style.cssText = `position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:99999;background:${color};color:#fff;padding:7px 14px;border-radius:8px;font:bold 13px sans-serif;box-shadow:0 2px 8px #0005;`;
    bar.textContent = text;
    (document.body || document.documentElement).appendChild(bar);
    return bar;
  }
  function addButton(bar, text, fn) {
    const b = document.createElement('button');
    b.textContent = text;
    b.style.cssText = 'margin-left:6px;font:inherit;padding:1px 7px;border-radius:5px;border:0;cursor:pointer;';
    b.onclick = fn;
    bar.appendChild(b);
  }
  const VERIFY_STOP = '⛔ 這頁要求驗證，已停止自動回商店（請自己完成驗證）';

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

    if (challengePage()) {
      topBar(VERIFY_STOP, '#c0392b');
      return true;
    }

    const pageText = resultLines().join(' ');
    if (FULL_TEXT.test(pageText) || POOR_TEXT.test(pageText)) {
      try { sessionStorage.removeItem('npt-last-grab'); } catch (e) {}
      topBar('⛔ 背包已滿或 NP 不足，已停止自動回商店（請先清理背包或補錢）', '#c0392b');
      return true;
    }

    const id = (shop.match(/obj_type=(\d+)/) || [])[1];
    const links = [...document.querySelectorAll('a[href*="objects.phtml"]')]
      .filter(a => /type=shop/.test(a.href) && (!id || new RegExp('obj_type=' + id + '(&|$)').test(a.href)));
    const link = links.find(a => a.querySelector('img')) || links[0] || null;

    // 認不出的頁面一律停住，就算上面有回商店的連結
    if (!DONE_TEXT.test(pageText)) {
      if (verificationPending()) { markBlocked(); topBar(VERIFY_STOP, '#c0392b'); return true; }
      const stop = topBar('⚠ 認不出這是成交或售罄頁，沒有自動回商店', '#b8790f');
      addButton(stop, '回商店', () => { location.href = shop; });
      return true;
    }
    const waitMs = 1400 + Math.floor(Math.random() * 900);

    const bar = topBar(`🔙 ${(waitMs / 1000).toFixed(1)} 秒後回商店繼續搶 `, '#1f9d55');
    const timer = setTimeout(() => {
      if (verificationPending()) {
        if (challengePage()) markBlocked();
        bar.remove();
        topBar(VERIFY_STOP, '#c0392b');
        return;
      }
      try {
        sessionStorage.setItem('npt-pending-hit', JSON.stringify({ n: '', t: Date.now(), k: 'profit' }));
        const c = JSON.parse(localStorage.getItem('npt-global-coord-v1') || '{}') || {};
        c.lastPollAt = Date.now();
        localStorage.setItem('npt-global-coord-v1', JSON.stringify(c));
      } catch (e) {}
      if (link) link.click(); else location.href = shop;
    }, waitMs);
    addButton(bar, '取消', () => { clearTimeout(timer); bar.remove(); });
    addButton(bar, '不再自動回', () => { clearTimeout(timer); try { localStorage.setItem('hpp-auto-return', '0'); } catch (e) {} bar.remove(); });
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
    const hasOffer = !!document.querySelector('input[name="current_offer"]');
    if (!hasOffer) {
      if (tries++ < 3) { setTimeout(start, 200); return; }
      if (challengePage()) markBlocked();
      recordBattleResult();
      returnToShopIfGrabbing();
      return;
    }
    const hintData = readHaggleHint();
    const domPrice = hintPriceOnPage(hintData) || findAskingPrice(input);
    const usedFallback = !domPrice && tries >= 3 && hintData && !hintData.used;
    const price = domPrice || (usedFallback ? hintData.price : null);
    const prefilled = input ? (parseInt(String(input.value).replace(/,/g, ''), 10) || 0) : 0;

    if ((!input || (!price && !prefilled)) && tries++ < 20) { setTimeout(start, 150); return; }
    if (!input) return;

    const shopPrice = hintData?.price || null;
    const marketPrice = hintData?.market || null;
    const isWl = !!hintData?.isWl;
    const readyAt = Date.now();
    const t = ensureTiming(hintData);
    battleId = t.id;
    t.ready = t.ready || readyAt;
    if (!t.name && hintData?.name) t.name = hintData.name;
    saveTiming(t);

    if (!price && !prefilled) {
      target = input;
      badge(input, null, 0, '讀不到店主開價，請自己填價再送出（自動送出已略過）\n頁面上寫的：' + pageClues(input), marketPrice, true, shopPrice);
      setTimeout(() => upsertBattle(battleId, { name: t.name, wl: !!(t.wl || isWl), ready: readyAt, outcome: '⚠ 讀不到店主開價' }), 0);
      return;
    }

    const candidateOffer = prefilled || price;
    const check = validateOffer(candidateOffer, shopPrice, marketPrice);
    if (!check.ok) {
      target = input;
      lockedHighPrice = true;
      badge(input, price, 0, check.reason, marketPrice, true, shopPrice);
      setTimeout(() => upsertBattle(battleId, { name: t.name, wl: !!(t.wl || isWl), ready: readyAt, outcome: '⛔ 異常開價已攔截', raw: check.reason }), 0);
      return;
    }

    if (hintData && !hintData.used) markHaggleHintUsed();
    target = input;
    const cap = petCaptcha(input);
    const btn = findSubmit(input);
    const fbTag = usedFallback ? '（商店原價備援）' : (!marketPrice && isWl && shopPrice ? '（白名單原價核驗）' : '');
    const hint = (cap ? '這頁有驗證圖，請自己完成驗證再送出'
      : (btn && !isTurnstilePending()) ? (HOTKEY ? '按 ' + HOTKEY.toUpperCase() + ' 或 Enter 送出' : '按 Enter 送出')
      : '送出按鈕還不能按，等網站驗證…') + fbTag;

    let offer = prefilled;
    if (!offer && price) { offer = price; setValue(input, offer); }

    const canAutoSubmit = Boolean(domPrice && offer === domPrice && hintData?.strong !== false && (marketPrice || (isWl && shopPrice)));
    const whyNot = !domPrice ? '頁面上讀不到開價'
      : offer !== domPrice ? '出價欄的數字和讀到的開價不同'
      : hintData && !hintData.strong ? '頁面上沒有商品圖可核對'
      : '缺少市價或白名單原價比對';
    const blockNote = !canAutoSubmit && autoOn()
      ? `\n⚠ ${whyNot}，未自動送出，請確認價格後自己按`
      : '';
    badge(input, price, offer, hint + blockNote, marketPrice, false, shopPrice);
    timingBadge('議價頁就緒');

    (cap || btn || input).scrollIntoView({ behavior: 'instant', block: 'center' });
    if (!cap) { try { input.focus({ preventScroll: true }); input.select && input.select(); } catch (err) {} }

    const initOutcome = cap ? '⚠ 等手動點寵物驗證'
      : (!canAutoSubmit && autoOn()) ? `⚠ 未自動送出(${whyNot})`
      : autoOn() ? '議價頁就緒→準備自動送出' : '議價頁就緒→等手動送出';
    setTimeout(() => upsertBattle(battleId, {
      name: t.name || hintData?.name || '(議價頁)',
      wl: !!(t.wl || isWl),
      ready: readyAt,
      outcome: initOutcome,
    }), 0);

    if (autoOn() && !submitted && canAutoSubmit) autoSubmit(input, price, offer, shopPrice, marketPrice);
  })();

  function autoSubmit(input, price, offer, shopPrice = null, marketPrice = null) {
    const t0 = Date.now();
    const say = (msg, isError = false) => badge(input, price, offer, msg, marketPrice, isError, shopPrice);
    const iv = setInterval(() => {
      if (submitted || submitting || lockedHighPrice) { clearInterval(iv); return; }
      if (!autoOn()) { clearInterval(iv); return; }
      const v = parseInt(String(input.value).replace(/,/g, ''), 10) || 0;
      if (v <= 0) { clearInterval(iv); say('出價欄是空的，不自動送出，請自己填'); return; }
      if (petCaptcha(input)) {
        clearInterval(iv);
        say('這頁有驗證圖，請自己完成驗證再送出');
        upsertBattle(battleId, { outcome: '⚠ 等手動點寵物驗證' });
        return;
      }
      const b = findSubmit(input);
      if (b && !isTurnstilePending()) {
        clearInterval(iv);
        if (!autoQuotaOk()) {
          say('這件商品已自動議價太多次（或全部合計過多），改由你自己送出');
          upsertBattle(battleId, { outcome: '⚠ 自動議價次數達上限' });
          return;
        }
        submitting = true;
        const jitter = 120 + Math.floor(Math.random() * 140);
        setTimeout(() => {
          if (submitted || !autoOn() || lockedHighPrice || !autoQuotaOk() || petCaptcha(input) || isTurnstilePending()) {
            submitting = false;
            return;
          }
          const liveVal = parseInt(String(input.value).replace(/,/g, ''), 10) || 0;
          const liveCheck = validateOffer(liveVal, shopPrice, marketPrice);
          if (!liveCheck.ok) {
            lockedHighPrice = true;
            submitting = false;
            say(liveCheck.reason, true);
            upsertBattle(battleId, { outcome: '⛔ 送前防呆攔截', raw: liveCheck.reason });
            return;
          }
          if (liveVal !== offer) {
            submitting = false;
            say('出價欄的數字被改過，不自動送出，請自己確認', true);
            return;
          }
          const liveBtn = findSubmit(input);
          if (!liveBtn) { submitting = false; return; }
          submitted = true;
          submitting = false;
          const subAt = Date.now();
          // 先點擊送出，點擊後立刻寫入戰報與計時（不拖慢送單）
          liveBtn.click();
          autoQuotaUse();
          const t = getTiming();
          if (t) {
            t.submit = subAt;
            t.submitAuto = true;
            saveTiming(t);
            upsertBattle(t.id, { submit: subAt, submitAuto: true, outcome: '已自動送出→等結果' });
          }
        }, jitter);
        return;
      }
      if (Date.now() - t0 > 15000) {
        clearInterval(iv);
        say('等了 15 秒送出按鈕還是不能按（網站驗證沒過？），請自己處理');
        upsertBattle(battleId, { outcome: '⚠ 等送出驗證逾時(15s)' });
      }
    }, 40);
  }
})();
