// ==UserScript==
// @name         Haggle Price Prefill
// @namespace    neopets-haggle-prefill
// @version      1.6
// @description  NPC shop haggle page: prefill the offer box with the asking price rounded down to the hundreds (87,333 -> 87,300); press Q (or Enter) to click the page's own submit button, or let it click Haggle for you once the offer box has a number. Never clicks while the page shows any captcha.
// @match        https://www.neopets.com/haggle.phtml*
// @grant        none
// @run-at       document-end
// @downloadURL  https://daqingjuan.github.io/neopets/scripts/haggle-prefill.user.js
// @updateURL    https://daqingjuan.github.io/neopets/scripts/haggle-prefill.user.js
// ==/UserScript==
//
// 用法：Tampermonkey → 新增腳本 → 整個貼上 → 存檔。
// 進到議價頁時，腳本會讀店主開的價，抹掉十位數跟個位數填進出價欄（87,333 → 87,300；低於 100 照原價）。
// 填好後按鍵盤 Q（或在出價欄按 Enter）＝幫你按頁面上的送出按鈕，一頁只送一次。
// 頁面上如果有任何人機驗證（點寵物的驗證圖、Cloudflare 驗證），Q 不作用，請自己完成驗證再送出。
// 如果店主回價（例如「不能低於 85,050」），重新載入的頁面會用新價格再填一次。
// v1.2：頁面一載入就填（不等圖片廣告載完）；自動把驗證圖捲到畫面正中間，滑鼠直接點寵物就送出；
//       綠色標籤提示「點寵物送出」。送出一定要你自己點驗證圖，腳本不會代按。
// v1.3：議價頁沒有驗證時，按 Q 直接送出；出價欄自動取得焦點，按 Enter 也能送出。
// v1.6（提速＋計時）：自動送出的等待從 300 毫秒縮到 60 毫秒；左下角顯示各段花的時間
//       （偵測→開窗→按 Yes→議價頁就緒→送出，需搭配「NPC 商店行情標籤」v4.7），結果頁另外顯示店主回的那句話，用來找還慢在哪、為什麼沒搶到。
// v1.5：搭配「NPC 商店行情標籤」v4.5 的自動搶：議價結果出來（頁面沒有出價欄）後，1.5 秒自動點店主圖片的連結回到剛才那間商店，
//       商店頁會接著搶下一件達標商品。橫幅可按「取消」（這次不回去）或「不再自動回」。只在 10 分鐘內有自動搶過才會動作；
//       議價中途（還有出價欄的頁面）不會動。
// v1.4：新增「自動按 Haggle」（預設開）：確認出價欄有數字後，自動點頁面上的 Haggle 按鈕送出。
//       出價欄旁的綠色標籤有勾選框可以關掉；頁面有任何驗證時絕不自動按；
//       安全閥：3 分鐘內最多自動送 6 次（店主一直回價時不會無限議價下去），超過就停下請你自己處理。

(function () {
  'use strict';

  function floorHundreds(n) {
    return n >= 100 ? Math.floor(n / 100) * 100 : n;
  }

  function findInput() {
    return document.querySelector('input[name="current_offer"]') ||
      [...document.querySelectorAll('form input[type="text"], form input[type="number"], form input:not([type])')]
        .find(i => i.offsetParent !== null);
  }

  // 只在店主說的話裡找價格，避開頁首的 NP 餘額
  function findAskingPrice(input) {
    const scopes = [];
    const said = [...document.querySelectorAll('p, div, td, span, b')]
      .filter(e => /shopkeeper|says|less than|want/i.test(e.textContent) && /Neopoints/i.test(e.textContent))
      .sort((a, b) => a.textContent.length - b.textContent.length);
    if (said[0]) scopes.push(said[0]);
    if (input && input.form) scopes.push(input.form.parentElement || input.form);
    for (const el of scopes) {
      const nums = [...el.textContent.matchAll(/([\d][\d,]*)\s*Neopoints/gi)]
        .map(m => parseInt(m[1].replace(/,/g, ''), 10))
        .filter(n => n > 0);
      if (nums.length) return nums[nums.length - 1]; // 最後一個 = 店主最新開價
    }
    return null;
  }

  function setValue(input, v) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, String(v));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  const HOTKEY = 'q';  // 送出熱鍵（"" = 停用）

  // 自動按 Haggle：開關存在 localStorage，預設開
  const AUTO_KEY = 'hpp-auto-haggle';
  const autoOn = () => { try { return localStorage.getItem(AUTO_KEY) !== '0'; } catch (e) { return true; } };
  const setAuto = (v) => { try { localStorage.setItem(AUTO_KEY, v ? '1' : '0'); } catch (e) {} };
  // 安全閥：3 分鐘內最多自動送 6 次
  const CNT_KEY = 'hpp-auto-count', MAX_AUTO = 6, WINDOW_MS = 180000;
  function autoQuotaOk() {
    let arr = [];
    try { arr = JSON.parse(sessionStorage.getItem(CNT_KEY) || '[]').filter(t => Date.now() - t < WINDOW_MS); } catch (e) {}
    return arr.length < MAX_AUTO;
  }
  function autoQuotaUse() {
    let arr = [];
    try { arr = JSON.parse(sessionStorage.getItem(CNT_KEY) || '[]').filter(t => Date.now() - t < WINDOW_MS); } catch (e) {}
    arr.push(Date.now());
    try { sessionStorage.setItem(CNT_KEY, JSON.stringify(arr)); } catch (e) {}
  }

  // 驗證圖（點寵物送出的那張圖）或 Cloudflare 驗證
  function findCaptcha(input) {
    const form = (input && input.form) || document;
    return form.querySelector('input[type="image"]') ||
      document.querySelector('input[type="image"][src*="captcha"], img[src*="captcha"], .cf-turnstile, [id*="turnstile"], iframe[src*="challenges.cloudflare.com"]');
  }

  // 頁面自己的送出按鈕（只找真的按鈕，不直接送表單）
  function findSubmit(input) {
    const form = (input && input.form) || document;
    return [...form.querySelectorAll('button[type="submit"], input[type="submit"], button:not([type])')]
      .find(b => b.offsetParent !== null && !b.disabled) || null;
  }

  function badge(input, price, offer, hint) {
    input.parentElement && input.parentElement.querySelector('.hpp-badge') && input.parentElement.querySelector('.hpp-badge').remove();
    input.parentElement && input.parentElement.querySelector('.hpp-auto') && input.parentElement.querySelector('.hpp-auto').remove();
    const b = document.createElement('span');
    b.className = 'hpp-badge';
    b.textContent = ' ← ' + price.toLocaleString() + ' → ' + offer.toLocaleString() + '　' + hint;
    b.style.cssText = 'margin-left:6px;padding:2px 6px;border-radius:4px;background:#2e7d32;color:#fff;font:bold 12px sans-serif;';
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

  let target = null, submitted = false;

  // Q：幫你按頁面上的送出按鈕（有驗證就不動作）
  document.addEventListener('keydown', (e) => {
    if (!HOTKEY || !target || submitted) return;
    if (e.key.toLowerCase() !== HOTKEY || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    // 在別的輸入框打字時不攔；出價欄裡按 Q 也算送出（出價欄只能打數字）
    if (e.target !== target && e.target.closest && e.target.closest('input, textarea, select, [contenteditable]')) return;
    e.preventDefault();
    if (findCaptcha(target)) return; // 有驗證：自己完成
    const btn = findSubmit(target);
    if (!btn) return;
    submitted = true;
    btn.click();
  }, true);

  // 計時顯示：從商店頁偵測補貨開始，每一段花了多久（資料來自行情標籤寫在 sessionStorage 的 npt-timing）
  function timingBadge(label, extra) {
    let t = null;
    try { t = JSON.parse(sessionStorage.getItem('npt-timing') || 'null'); } catch (e) {}
    if (!t || !t.open || !t.yes || Date.now() - t.yes > 120000) return;
    const now = Date.now();
    const f = (a, b) => (a && b ? ((b - a) / 1000).toFixed(1) + 's' : '–');
    let txt = '⏱ ';
    if (t.detect) txt += '偵測→開窗 ' + f(t.detect, t.open) + '｜';
    txt += '開窗→按Yes ' + f(t.open, t.yes) + '｜按Yes→' + label + ' ' + f(t.yes, now);
    if (t.detect) txt += '｜共 ' + f(t.detect, now);
    if (extra) txt += '\n' + extra;
    let el = document.querySelector('.hpp-timing');
    if (!el) {
      el = document.createElement('div');
      el.className = 'hpp-timing';
      el.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:99999;max-width:360px;white-space:pre-wrap;background:#222c;color:#fff;padding:5px 9px;border-radius:7px;font:12px/1.4 sans-serif;';
      (document.body || document.documentElement).appendChild(el);
    }
    el.textContent = txt;
    try { t.ready = t.ready || now; sessionStorage.setItem('npt-timing', JSON.stringify(t)); } catch (e) {}
  }
  // 結果頁上店主說的那句話（成交、價格太低、賣完了、驗證失敗…），顯示出來方便判斷為什麼沒搶到
  function resultText() {
    const lines = (document.body ? document.body.innerText : '').split('\n').map(x => x.trim()).filter(Boolean);
    const hit = lines.find(x => /thank|sold out|cannot|can't|won't|sorry|unable|verify|accept|offer|not enough|afford/i.test(x) && x.length < 200);
    return hit ? '結果：' + hit : '';
  }

  // 自動搶流程：議價結果頁（沒有出價欄）→ 點店主圖片的連結回原本那間商店，商店頁接著搶下一件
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
    timingBadge('結果頁', resultText());
    const id = (shop.match(/obj_type=(\d+)/) || [])[1];
    const links = [...document.querySelectorAll('a[href*="objects.phtml"]')]
      .filter(a => /type=shop/.test(a.href) && (!id || new RegExp('obj_type=' + id + '(&|$)').test(a.href)));
    const link = links.find(a => a.querySelector('img')) || links[0] || null; // 優先店主圖片的連結
    const bar = document.createElement('div');
    bar.style.cssText = 'position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:99999;background:#1f9d55;color:#fff;padding:6px 12px;border-radius:8px;font:bold 13px sans-serif;box-shadow:0 2px 8px #0005;';
    bar.textContent = '🔙 1.5 秒後回商店繼續搶 ';
    const mk = (t, fn) => { const b = document.createElement('button'); b.textContent = t; b.style.cssText = 'margin-left:6px;font:inherit;padding:1px 7px;border-radius:5px;border:0;cursor:pointer;'; b.onclick = fn; bar.appendChild(b); };
    const timer = setTimeout(() => {
      try { sessionStorage.setItem('npt-pending-hit', JSON.stringify({ n: '', t: Date.now(), k: 'profit' })); } catch (e) {}
      if (link) link.click(); else location.href = shop;
    }, 1500);
    mk('取消', () => { clearTimeout(timer); bar.remove(); });
    mk('不再自動回', () => { clearTimeout(timer); try { localStorage.setItem('hpp-auto-return', '0'); } catch (e) {} bar.remove(); });
    (document.body || document.documentElement).appendChild(bar);
    return true;
  }

  let tries = 0;
  (function start() {
    const input = findInput();
    if (!input && returnToShopIfGrabbing()) return; // 議價結果頁：回商店
    const price = findAskingPrice(input);
    if ((!input || !price) && tries++ < 20) { setTimeout(start, 150); return; }
    if (!input || !price) return;
    target = input;
    const cap = findCaptcha(input);
    const btn = findSubmit(input);
    const hint = cap ? '這頁有驗證，請自己完成驗證再送出'
      : btn ? (HOTKEY ? '按 ' + HOTKEY.toUpperCase() + ' 或 Enter 送出' : '按 Enter 送出')
      : '找不到送出按鈕，請自己送出';
    // 頁面預設會放 0；只有你自己打了非 0 的數字才不蓋掉
    let offer = parseInt(String(input.value).replace(/,/g, ''), 10) || 0;
    if (!offer) { offer = floorHundreds(price); setValue(input, offer); }
    badge(input, price, offer, hint);
    timingBadge('議價頁就緒');
    // 驗證圖或送出按鈕捲到畫面正中間；出價欄取得焦點，按 Enter 就能送
    (cap || btn || input).scrollIntoView({ behavior: 'instant', block: 'center' });
    if (!cap) { try { input.focus({ preventScroll: true }); input.select && input.select(); } catch (err) {} }

    // 自動按 Haggle：出價欄確認有數字、沒有任何驗證、有送出按鈕、開關開著、沒超過安全閥
    if (autoOn() && !cap && btn && offer > 0 && !submitted) {
      if (!autoQuotaOk()) {
        badge(input, price, offer, '已連續自動議價太多次，改由你自己送出');
        return;
      }
      setTimeout(() => {
        const v = parseInt(String(input.value).replace(/,/g, ''), 10) || 0;
        const b2 = findSubmit(input);
        if (submitted || findCaptcha(input) || !b2 || v <= 0 || !autoOn()) return;
        submitted = true;
        autoQuotaUse();
        try { const t = JSON.parse(sessionStorage.getItem('npt-timing') || 'null'); if (t) { t.submit = Date.now(); sessionStorage.setItem('npt-timing', JSON.stringify(t)); } } catch (e) {}
        b2.click();
      }, 60);
    }
  })();
})();
