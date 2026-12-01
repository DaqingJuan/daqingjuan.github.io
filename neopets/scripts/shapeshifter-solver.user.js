// ==UserScript==
// @name         Neopets 變形大師解題（Shapeshifter Solver）
// @namespace    neopets-shapeshifter-solver
// @version      1.0
// @description  Shapeshifter：自動算出每個形狀要放哪裡，標出下一步；可勾「自動連續破關」一路往上衝高分榜
// @match        https://www.neopets.com/medieval/shapeshifter.phtml*
// @match        https://www.neopets.com/medieval/process_shapeshifter.phtml*
// @grant        none
// @run-at       document-idle
// @downloadURL  https://daqingjuan.github.io/neopets/scripts/shapeshifter-solver.user.js
// @updateURL    https://daqingjuan.github.io/neopets/scripts/shapeshifter-solver.user.js
// ==/UserScript==
//
// 變形大師（Shapeshifter）解題器
// - 進遊戲頁自動讀盤面、符號循環、目前形狀和後面所有形狀，算出整關的解法
// - 盤面上用綠框標出「下一步」要放的位置，右下角面板列出全部步驟
// - 按「下一步」放一個形狀；勾「自動連續破關」會自己一步一步放、過關後自動開下一關
// - 可設「打到第幾關停」，輸了或算不出來會停下來
// 分數＝目前關卡數；每過一個新關卡 Neopets 會直接給 NP。
// 注意：自動連續破關屬於自動操作，Neopets 規定不能用機器人，有被凍結帳號的風險，自己評估。

(() => {
  "use strict";
  if (window.__ssSolver) return;
  window.__ssSolver = true;

  const LS = "ss-solver-cfg";
  let cfg = { auto: false, stopAt: 999, delay: 900 };
  try { Object.assign(cfg, JSON.parse(localStorage.getItem(LS) || "{}")); } catch {}
  const save = () => { try { localStorage.setItem(LS, JSON.stringify(cfg)); } catch {} };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const jitter = () => cfg.delay * (0.7 + Math.random() * 0.6);

  // ---------- 讀盤面 ----------
  function parse() {
    const scripts = [...document.scripts].map((s) => s.textContent).join("\n");
    const cells = [...scripts.matchAll(/imgLocStr\[(\d+)\]\[(\d+)\]\s*=\s*"(\w+)"/g)].map((m) => [+m[1], +m[2], m[3]]);
    if (!cells.length) return null;
    const cyc = [...document.querySelectorAll('img[src*="/shapeshifter/"]')]
      .filter((i) => /\/\w+_\d+\.gif/.test(i.src) && !i.closest("a"))
      .map((i) => ({ n: i.src.split("/").pop().split("_")[0], g: !!(i.closest("td") && /GOAL/.test(i.closest("td").innerText)) }));
    const syms = cyc.slice(0, -1).map((x) => x.n); // 最後一個是繞回第一個
    const goalN = (cyc.find((x) => x.g) || {}).n;
    const goal = syms.indexOf(goalN);
    const shapes = [...document.querySelectorAll("table")]
      .filter((t) => t.querySelector('img[src*="square"]') && ![...t.querySelectorAll("table")].some((x) => x.querySelector('img[src*="square"]')))
      .map((t) => {
        const pts = [];
        [...t.rows].forEach((r, y) => [...r.cells].forEach((c, x) => { if (c.querySelector('img[src*="square"]')) pts.push([x, y]); }));
        return pts;
      });
    const W = Math.max(...cells.map((c) => c[0])) + 1, H = Math.max(...cells.map((c) => c[1])) + 1;
    const b = new Array(W * H).fill(0);
    cells.forEach(([x, y, n]) => { b[y * W + x] = syms.indexOf(n); });
    const lv = +((document.body.innerText.match(/LEVEL\s+(\d+)/) || [])[1] || 0);
    if (goal < 0 || !shapes.length || b.some((v) => v < 0)) return null;
    return { lv, W, H, b, n: syms.length, goal, shapes };
  }

  // ---------- 解題：深度優先＋剪枝（放的順序不影響結果，所以先放大的）----------
  function solve(p, budgetMs = 120000) {
    const { W, H, n, goal } = p, N = W * H;
    const def = p.b.map((v) => (((goal - v) % n) + n) % n); // 每格還要被蓋幾次
    const sh = p.shapes.map((pts, i) => {
      const w = Math.max(...pts.map((a) => a[0])) + 1, h = Math.max(...pts.map((a) => a[1])) + 1;
      const pos = [];
      for (let y = 0; y + h <= H; y++) for (let x = 0; x + w <= W; x++) pos.push({ x, y, c: pts.map(([a, bb]) => (y + bb) * W + x + a) });
      return { i, size: pts.length, sig: JSON.stringify(pts), pos };
    });
    const order = sh.slice().sort((a, b) => b.size - a.size || (a.sig < b.sig ? -1 : a.sig > b.sig ? 1 : 0));
    const K = order.length;
    // cap[k]：第 k 個以後總共能蓋幾格；reach[k][c]：第 k 個以後最多能蓋到格子 c 幾次
    const cap = new Array(K + 1).fill(0), reach = [];
    reach[K] = new Int16Array(N);
    for (let k = K - 1; k >= 0; k--) {
      cap[k] = cap[k + 1] + order[k].size;
      const r = new Int16Array(reach[k + 1]), hit = new Uint8Array(N);
      order[k].pos.forEach((P) => P.c.forEach((c) => (hit[c] = 1)));
      for (let c = 0; c < N; c++) r[c] += hit[c];
      reach[k] = r;
    }
    let tot = def.reduce((a, b) => a + b, 0);
    const res = new Array(K);
    const t0 = Date.now();
    let nodes = 0, timeout = false;
    const dfs = (k) => {
      if (k === K) return tot === 0;
      if (tot > cap[k] || (cap[k] - tot) % n) return false;
      const R = reach[k];
      for (let c = 0; c < N; c++) if (def[c] > R[c]) return false;
      if ((++nodes & 4095) === 0 && Date.now() - t0 > budgetMs) { timeout = true; return false; }
      const S = order[k];
      const start = k > 0 && order[k - 1].sig === S.sig ? res[k - 1] : 0; // 一樣的形狀不重複排列
      for (let pi = start; pi < S.pos.length; pi++) {
        const C = S.pos[pi].c;
        let d = 0;
        for (const c of C) { d += def[c] > 0 ? -1 : n - 1; def[c] = (def[c] + n - 1) % n; }
        tot += d; res[k] = pi;
        if (dfs(k + 1)) return true;
        for (const c of C) def[c] = (def[c] + 1) % n;
        tot -= d;
        if (timeout) return false;
      }
      return false;
    };
    const ok = dfs(0);
    if (!ok) return { ok, timeout, ms: Date.now() - t0 };
    const moves = new Array(K);
    order.forEach((S, k) => { const P = S.pos[res[k]]; moves[S.i] = { x: P.x, y: P.y, c: P.c }; });
    return { ok, moves, ms: Date.now() - t0 };
  }

  // ---------- 面板 ----------
  const css = document.createElement("style");
  css.textContent = `
    .sss { position: fixed; right: 12px; bottom: 12px; z-index: 99999; width: 270px; max-height: 70vh; overflow: auto;
      font: 13px/1.45 -apple-system, "PingFang TC", "Microsoft JhengHei", sans-serif; color: #222;
      background: #fff8e6; border: 2px solid #c0392b; border-radius: 10px; padding: 8px 10px; box-shadow: 0 4px 14px rgba(0,0,0,.2); }
    .sss h4 { margin: 0 0 4px; font-size: 14px; display: flex; justify-content: space-between; }
    .sss h4 button { border: 0; background: none; cursor: pointer; color: #888; font: inherit; }
    .sss .msg { margin: 4px 0; }
    .sss .row { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin: 4px 0; }
    .sss button.go { border: 0; border-radius: 6px; padding: 5px 10px; background: #c0392b; color: #fff; font: 700 12px sans-serif; cursor: pointer; }
    .sss input[type=number] { width: 56px; }
    .sss ol { margin: 4px 0 0; padding-left: 20px; font-size: 12px; color: #555; }
    .sss ol li.now { color: #c0392b; font-weight: 700; }
    .sss .warn { font-size: 11.5px; color: #8a5a00; margin-top: 4px; }
    img.sss-hit { outline: 3px solid #27ae60; outline-offset: -3px; }
    img.sss-anchor { outline: 3px solid #c0392b; outline-offset: -3px; }
  `;
  document.head.appendChild(css);
  const box = document.createElement("div");
  box.className = "sss";
  box.innerHTML =
    `<h4><span>🔷 變形大師解題</span><button type="button" aria-label="關閉">✕</button></h4>` +
    `<div class="msg">讀取中…</div>` +
    `<div class="row"><button type="button" class="go next">下一步</button>` +
    `<label><input type="checkbox" class="auto">自動連續破關</label></div>` +
    `<div class="row">打到第 <input type="number" class="stop" min="1"> 關停　間隔 <input type="number" class="dly" min="300" step="100"> 毫秒</div>` +
    `<ol></ol><div class="warn">⚠ 自動連續破關屬於自動操作，有被凍結帳號的風險，自己評估。</div>`;
  document.body.appendChild(box);
  const $ = (s) => box.querySelector(s);
  const msg = $(".msg"), list = $("ol"), auto = $(".auto"), stop = $(".stop"), dly = $(".dly"), nextBtn = $(".next");
  auto.checked = cfg.auto; stop.value = cfg.stopAt; dly.value = cfg.delay;
  $("h4 button").onclick = () => { cfg.auto = false; save(); box.remove(); };
  auto.onchange = () => { cfg.auto = auto.checked; save(); if (cfg.auto) tick(); };
  stop.onchange = () => { cfg.stopAt = Math.max(1, +stop.value || 999); save(); };
  dly.onchange = () => { cfg.delay = Math.max(300, +dly.value || 900); save(); };

  const halt = (text) => { cfg.auto = false; auto.checked = false; save(); msg.textContent = text; };

  // ---------- 結果頁（贏 / 輸 / 開新局）----------
  const pageText = document.body.innerText;
  const initForm = [...document.forms].find((f) => /process_shapeshifter\.phtml\?type=init/.test(f.getAttribute("action") || ""));
  const p = parse();
  let next = null;

  function tick() {
    if (!cfg.auto) return;
    setTimeout(() => {
      if (!cfg.auto) return;
      if (next) next.click();
      else if (initForm && !/You Lost/i.test(pageText)) initForm.submit();
    }, jitter());
  }

  if (!p) {
    nextBtn.style.display = "none";
    if (/max neopoints on this game/i.test(pageText)) {
      halt("今天這個遊戲的 NP 已經拿滿，伺服器不讓過關了。明天（NST 午夜後）再回遊戲頁按「下一步」接著打。");
    } else if (/You Won/i.test(pageText)) {
      const lv = +((pageText.match(/LEVEL\s+(\d+)/) || [])[1] || 0);
      if (lv >= cfg.stopAt) { halt(`第 ${lv} 關過關！已到設定的第 ${cfg.stopAt} 關，停下來。`); return; }
      msg.textContent = `第 ${lv} 關過關 🎉` + (cfg.auto ? " 自動開下一關…" : "，按頁面上的按鈕開下一關。");
      tick();
    } else if (/You Lost/i.test(pageText)) {
      halt("這關輸了（可能之前手動放錯）。按頁面上的按鈕重新開始。");
    } else {
      msg.textContent = initForm ? "按頁面上的按鈕開始遊戲。" : "這頁沒有盤面。";
      if (initForm && cfg.auto) tick();
    }
    return;
  }

  msg.textContent = `第 ${p.lv} 關，${p.W}×${p.H}，${p.n} 種符號，剩 ${p.shapes.length} 個形狀，計算中…`;
  // 解法暫存：放完一步後，下一頁直接用剩下的步驟，不用重算
  const CK = "ss-solver-plan";
  const keyOf = (b, shapes) => JSON.stringify([b, shapes]);
  function cached() {
    try {
      const c = JSON.parse(sessionStorage.getItem(CK) || "null");
      if (c && c.key === keyOf(p.b, p.shapes)) return { ok: true, moves: c.moves, ms: 0 };
    } catch {}
    return null;
  }
  function remember(r) {
    const b = p.b.slice();
    r.moves[0].c.forEach((c) => { b[c] = (b[c] + 1) % p.n; });
    try { sessionStorage.setItem(CK, JSON.stringify({ key: keyOf(b, p.shapes.slice(1)), moves: r.moves.slice(1) })); } catch {}
  }

  setTimeout(() => {
    const r = cached() || solve(p);
    if (r.ok) remember(r);
    if (!r.ok) {
      halt(r.timeout ? `第 ${p.lv} 關算太久（${Math.round(r.ms / 1000)} 秒）沒算完，先停。` : `第 ${p.lv} 關無解（可能之前放錯一步），要重新開始。`);
      return;
    }
    const m = r.moves[0];
    const anchor = [...document.querySelectorAll('a[href*="process_shapeshifter"]')]
      .find((a) => new RegExp(`posx=${m.x}&(amp;)?posy=${m.y}$`).test(a.getAttribute("href") || ""));
    // 標出下一步蓋到的格子
    const imgs = {};
    document.querySelectorAll('img[name^="i"]').forEach((im) => { const mm = im.name.match(/^i(\d+)_(\d+)$/); if (mm) imgs[+mm[2] * p.W + +mm[1]] = im; });
    m.c.forEach((c) => imgs[c] && imgs[c].classList.add("sss-hit"));
    if (imgs[m.y * p.W + m.x]) imgs[m.y * p.W + m.x].classList.add("sss-anchor");
    msg.textContent = `第 ${p.lv} 關有解（${r.ms} ms）。綠框＝下一步，紅框是形狀左上角。`;
    list.innerHTML = r.moves.map((mv, i) => `<li class="${i ? "" : "now"}">第 ${mv.x + 1} 欄、第 ${mv.y + 1} 列</li>`).join("");
    next = anchor || null;
    if (!next) { halt("找不到下一步的連結，請手動放。"); return; }
    nextBtn.onclick = () => next.click();
    tick();
  }, 50);
})();
