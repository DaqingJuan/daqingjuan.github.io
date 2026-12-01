// ==UserScript==
// @name         Haggle Price Prefill
// @namespace    neopets-haggle-prefill
// @version      1.3
// @description  NPC shop haggle page: prefill the offer box with the asking price rounded down to the hundreds (87,333 -> 87,300); press Q (or Enter) to click the page's own submit button. Disabled whenever the page shows any captcha.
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
    const b = document.createElement('span');
    b.className = 'hpp-badge';
    b.textContent = ' ← ' + price.toLocaleString() + ' → ' + offer.toLocaleString() + '　' + hint;
    b.style.cssText = 'margin-left:6px;padding:2px 6px;border-radius:4px;background:#2e7d32;color:#fff;font:bold 12px sans-serif;';
    input.insertAdjacentElement('afterend', b);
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

  let tries = 0;
  (function start() {
    const input = findInput();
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
    // 驗證圖或送出按鈕捲到畫面正中間；出價欄取得焦點，按 Enter 就能送
    (cap || btn || input).scrollIntoView({ behavior: 'instant', block: 'center' });
    if (!cap) { try { input.focus({ preventScroll: true }); input.select && input.select(); } catch (err) {} }
  })();
})();
