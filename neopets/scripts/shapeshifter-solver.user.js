// ==UserScript==
// @name         Neopets 變形大師解題（Shapeshifter Solver）
// @namespace    neopets-shapeshifter-solver
// @version      1.4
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
// - 1.1：改在背景執行緒計算（頁面不會卡），解法換成「四組中間相遇」，會顯示進度
// - 1.2：大盤面不再卡住（分桶數跟著盤面大小走，不會把記憶體吃光）
// - 1.3：形狀多的關卡（第 43 關）解得出來：四組分得更平均，解很多的盤面改用抽樣
// - 1.4：三、四種符號改用逐格搜尋（WebAssembly），第 46 關不用再算上一整天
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

  // ---------- 解題核心：把剩下的形狀分成四組，兩兩組合後「中間相遇」 ----------
  // 整個函式會丟進背景執行緒（Web Worker），所以不能引用外面的任何東西。
  // 每次 next() 做一小段並回報進度（0~1）；做完回傳 moves，確定無解回傳 null。
  // 把全部可能分成 parts 份，只算第 part 份（多個執行緒一起算）。
  function* solvePart(p, part, parts) {
    const { W, H, n, goal, shapes } = p, N = W * H, K = shapes.length;
    if (n === 3 || n === 4) return yield* solveCells(p, part, parts); // 三、四種符號解很少，改用逐格搜尋
    if (N > 64) throw new Error("盤面超過 64 格，解不了");
    const def = p.b.map((v) => (((goal - v) % n) + n) % n); // 每格還差幾次

    // 狀態＝兩個位元平面 (a, b)，每面最多兩個 32 位元字。n=3：a 是「差 1」、b 是「差 2」；n=2、4：二進位低位、高位
    const addA = (a, b, c, d) => (n === 3 ? (b | d) ^ ((a | d) ^ (b | c)) : a ^ c);
    const addB = (a, b, c, d) => (n === 3 ? (a | c) ^ ((a | d) ^ (b | c)) : n === 4 ? b ^ d ^ (a & c) : 0);
    const negA = (a, b) => (n === 3 ? b : a);
    const negB = (a, b) => (n === 3 ? a : n === 4 ? a ^ b : 0);

    // 每個形狀所有放得下的位置
    const spots = shapes.map((pts) => {
      const w = Math.max(...pts.map((q) => q[0])) + 1, h = Math.max(...pts.map((q) => q[1])) + 1, out = [];
      for (let y = 0; y + h <= H; y++) for (let x = 0; x + w <= W; x++) {
        const c = pts.map(([dx, dy]) => (y + dy) * W + x + dx);
        let m0 = 0, m1 = 0;
        for (const i of c) if (i < 32) m0 |= 1 << i; else m1 |= 1 << (i - 32);
        out.push({ x, y, c, m0, m1 });
      }
      return out;
    });
    if (spots.some((s) => !s.length)) return null;
    const total = shapes.reduce((t, s) => t + s.length, 0), need = def.reduce((t, v) => t + v, 0);
    if (total < need || (total - need) % n) return null;

    // 分四組：一樣的形狀綁在一起（只排一次）。先大的先放，再用搬移、交換把四組調到差不多大
    const same = new Map();
    shapes.forEach((pts, i) => {
      const sig = pts.map(([x, y]) => x + "," + y).sort().join(";");
      if (!same.has(sig)) same.set(sig, []);
      same.get(sig).push(i);
    });
    const cost = (ids) => { let c = 0; const m = spots[ids[0]].length; for (let i = 1; i <= ids.length; i++) c += Math.log((m - 1 + i) / i); return c; };
    // 同一種形狀太多個會讓單一組爆掉，超過四分之一就拆開
    const quarter = [...same.values()].reduce((t, ids) => t + cost(ids), 0) / 4;
    const split = (sig, ids) => (ids.length > 1 && cost(ids) > quarter
      ? [...split(sig, ids.slice(0, ids.length >> 1)), ...split(sig, ids.slice(ids.length >> 1))] : [[sig, ids]]);
    const bins = [0, 1, 2, 3].map(() => ({ cost: 0, parts: [] }));
    [...same.entries()].flatMap(([sig, ids]) => split(sig, ids))
      .map(([sig, ids]) => ({ sig, ids, cost: cost(ids) }))
      .sort((a, b) => b.cost - a.cost)
      .forEach((x) => { const bin = bins.reduce((m, b) => (b.cost < m.cost ? b : m)); bin.cost += x.cost; bin.parts.push(x); });
    // 找一個「搬過去或互換之後，兩組清單加起來變小」的動作來做，做到沒得改善
    const improve = () => {
      for (const P of bins) for (const Q of bins) {
        if (P === Q) continue;
        for (let i = 0; i < P.parts.length; i++) for (let j = -1; j < Q.parts.length; j++) {
          const x = P.parts[i], y = Q.parts[j], d = x.cost - (y ? y.cost : 0);
          if (Math.exp(P.cost - d) + Math.exp(Q.cost + d) >= (Math.exp(P.cost) + Math.exp(Q.cost)) * (1 - 1e-9)) continue;
          if (y) { P.parts[i] = y; Q.parts[j] = x; } else { P.parts.splice(i, 1); Q.parts.push(x); }
          P.cost -= d; Q.cost += d;
          return true;
        }
      }
      return false;
    };
    while (improve());
    bins.sort((a, b) => b.cost - a.cost);
    bins.forEach((bin) => {
      bin.parts.sort((a, b) => (a.sig < b.sig ? -1 : a.sig > b.sig ? 1 : 0)); // 一樣的形狀要排在一起，才認得出重複
      bin.ids = bin.parts.flatMap((x) => x.ids);
      bin.sig = bin.parts.flatMap((x) => x.ids.map(() => x.sig));
    });

    // 解很多的盤面（兩種符號、形狀一多就有上百萬組解）不必全部列出來，每組隨機抽一部分就夠。
    // 抽樣後預期的解太少（常見於三、四種符號）就不能抽，只能全部列；列不下就算不出來
    const odds = bins.reduce((t, bin) => t + Math.min(bin.cost, Math.log(1.5e6)), 0) - N * Math.log(n); // 抽樣後預期幾組解（取 log）
    const dense = odds > Math.log(1000), limit = dense ? 1.5e6 : 4e6; // 每組清單最多幾個
    let sampled = false;

    // 把一組形狀的放法列出來
    const build = ({ ids, sig }) => {
      let L = { size: 1, a0: new Int32Array(1), a1: new Int32Array(1), b0: new Int32Array(1), b1: new Int32Array(1), ch: new Uint8Array(0) };
      ids.forEach((s, t) => {
        const S = spots[s], dup = t > 0 && sig[t - 1] === sig[t];
        let full = 0;
        for (let e = 0; e < L.size; e++) full += S.length - (dup ? L.ch[e * t + t - 1] : 0);
        if (full > limit && !dense) throw new Error("形狀太多，這一關超出能算的範圍");
        const size = Math.min(full, limit), step = full / size; // 超過上限就平均地隨機抽
        if (full > size) sampled = true;
        const M = { size, a0: new Int32Array(size), a1: new Int32Array(size), b0: new Int32Array(size), b1: new Int32Array(size), ch: new Uint8Array(size * (t + 1)) };
        const pick = (o) => (full > size ? (o + Math.random()) * step : o); // 第 o 個拿全部組合裡的第幾個
        let o = 0, off = 0, at = pick(0);
        for (let e = 0; e < L.size; e++) {
          const from = dup ? L.ch[e * t + t - 1] : 0, end = off + S.length - from;
          for (; o < size && at < end; at = pick(++o)) {
            const k = from + Math.floor(at - off), { m0, m1 } = S[k];
            M.a0[o] = addA(L.a0[e], L.b0[e], m0, 0); M.a1[o] = addA(L.a1[e], L.b1[e], m1, 0);
            M.b0[o] = addB(L.a0[e], L.b0[e], m0, 0); M.b1[o] = addB(L.a1[e], L.b1[e], m1, 0);
            for (let j = 0; j < t; j++) M.ch[o * (t + 1) + j] = L.ch[e * t + j];
            M.ch[o * (t + 1) + t] = k;
          }
          off = end;
        }
        L = M;
      });
      return L;
    };
    const lists = [build(bins[0]), build(bins[3]), build(bins[1]), build(bins[2])]; // A = 0+1，B = 2+3

    // 用最常被蓋到的 k 格分桶，一次只處理一桶。桶數跟著盤面大小走：
    // 桶太少的話一桶就上千萬組，每個執行緒要好幾 GB，整台電腦卡住
    const hits = new Array(N).fill(0);
    spots.forEach((S) => S.forEach((s) => s.c.forEach((c) => hits[c]++)));
    const sizeA = lists[0].size * lists[1].size;
    // 一桶約 25 萬組；清單很大時放到跟清單一樣多（最多 100 萬），免得時間都花在翻桶子
    const per = Math.min(1 << 20, Math.max(1 << 18, lists[0].size));
    const kMax = Math.min(N, Math.floor((22 * Math.LN2) / Math.log(n) + 1e-9)); // 桶數最多約 400 萬
    const k = Math.max(0, Math.min(kMax, Math.round(Math.log(sizeA / per) / Math.log(n))));
    const cells = hits.map((h, i) => [h, i]).sort((a, b) => b[0] - a[0]).slice(0, k).map((x) => x[1]);
    const KM = (1 << k) - 1, keys = n ** k;
    // 分桶鍵（兩個位元平面 a、b）編成 0..keys-1；n=3 用三進位，陣列才不會白白放大
    const tri = new Int32Array(n === 3 ? 1 << k : 0);
    for (let m = 1; m < tri.length; m++) tri[m] = 3 * tri[m >> 1] + (m & 1);
    const keyNo = (a, b) => (n === 3 ? tri[a] + 2 * tri[b] : a | (b << k));
    for (const L of lists) {
      const key = new Int32Array(L.size), start = new Int32Array(keys + 1), order = new Int32Array(L.size);
      const most = Math.min(L.size, keys), used = new Int32Array(most), ua = new Int32Array(most), ub = new Int32Array(most);
      let filled = 0;
      for (let e = 0; e < L.size; e++) {
        let a = 0, b = 0;
        cells.forEach((c, j) => {
          const w = c < 32 ? 0 : 1, bit = c & 31;
          a |= (((w ? L.a1[e] : L.a0[e]) >>> bit) & 1) << j;
          b |= (((w ? L.b1[e] : L.b0[e]) >>> bit) & 1) << j;
        });
        const q = (key[e] = keyNo(a, b));
        if (!start[q + 1]++) { used[filled] = q; ua[filled] = a; ub[filled] = b; filled++; }
      }
      for (let q = 0; q < keys; q++) start[q + 1] += start[q];
      const at = start.slice(0, keys);
      for (let e = 0; e < L.size; e++) order[at[key[e]]++] = e;
      L.start = start; L.order = order; L.used = used.subarray(0, filled); L.ua = ua.subarray(0, filled); L.ub = ub.subarray(0, filled);
    }
    // 分桶鍵的 (a, b) − (c, d)
    const subA = (a, b, c, d) => addA(a, b, negA(c, d), negB(c, d)) & KM;
    const subB = (a, b, c, d) => addB(a, b, negA(c, d), negB(c, d)) & KM;

    // 目標（分成狀態字）與它在分桶格子上的樣子
    let g0 = 0, g1 = 0, h0 = 0, h1 = 0;
    def.forEach((v, i) => {
      const bitA = n === 3 ? v === 1 : (v & 1) === 1, bitB = n === 3 ? v === 2 : (v & 2) === 2;
      if (bitA) { if (i < 32) g0 |= 1 << i; else g1 |= 1 << (i - 32); }
      if (bitB) { if (i < 32) h0 |= 1 << i; else h1 |= 1 << (i - 32); }
    });
    let goalA = 0, goalB = 0;
    cells.forEach((c, j) => { const v = def[c]; if (n === 3 ? v === 1 : v & 1) goalA |= 1 << j; if (n === 3 ? v === 2 : v & 2) goalB |= 1 << j; });

    let cap = 0, mask = 0, stamp, t0, t1, t2, t3, ti, tj, gen = 0;
    const grow = (want) => {
      cap = 1024; while (cap < want * 2) cap *= 2; mask = cap - 1;
      stamp = new Int32Array(cap); t0 = new Int32Array(cap); t1 = new Int32Array(cap); t2 = new Int32Array(cap); t3 = new Int32Array(cap); ti = new Int32Array(cap); tj = new Int32Array(cap);
    };
    const hash = (a, b, c, d) => {
      let h = Math.imul(a ^ Math.imul(b, 0x9e3779b1), 0x85ebca6b) ^ Math.imul(c ^ Math.imul(d, 0xc2b2ae35), 0x27d4eb2f);
      h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d);
      return (h ^ (h >>> 13)) & mask;
    };
    // X 的第 u 個小桶，要配 Y 裡哪個小桶，兩者相加才是 (ta, tb)
    const mate = (X, u, ta, tb) => keyNo(subA(ta, tb, X.ua[u], X.ub[u]), subB(ta, tb, X.ua[u], X.ub[u]));
    const count = (X, Y, ta, tb) => { let c = 0; for (let u = 0; u < X.used.length; u++) { const q = X.used[u], r = mate(X, u, ta, tb); c += (X.start[q + 1] - X.start[q]) * (Y.start[r + 1] - Y.start[r]); } return c; };
    const [A, B, C, D] = lists;

    // 處理一桶：A、B 兩組相加存進表，再用 C、D 兩組反查
    const bucket = (ta, tb) => {
      const ra = subA(goalA, goalB, ta, tb), rb = subB(goalA, goalB, ta, tb), na = count(A, B, ta, tb);
      if (!na || !count(C, D, ra, rb)) return null;
      if (na * 2 > cap) grow(na);
      gen++;
      for (let u = 0; u < A.used.length; u++) {
        const q = A.used[u], r = mate(A, u, ta, tb);
        for (let x = A.start[q]; x < A.start[q + 1]; x++) {
          const i = A.order[x], a0 = A.a0[i], a1 = A.a1[i], b0 = A.b0[i], b1 = A.b1[i];
          for (let y = B.start[r]; y < B.start[r + 1]; y++) {
            const j = B.order[y], c0 = B.a0[j], c1 = B.a1[j], d0 = B.b0[j], d1 = B.b1[j];
            const s0 = addA(a0, b0, c0, d0), s1 = addA(a1, b1, c1, d1), s2 = addB(a0, b0, c0, d0), s3 = addB(a1, b1, c1, d1);
            let h = hash(s0, s1, s2, s3);
            while (stamp[h] === gen && (t0[h] !== s0 || t1[h] !== s1 || t2[h] !== s2 || t3[h] !== s3)) h = (h + 1) & mask;
            if (stamp[h] !== gen) { stamp[h] = gen; t0[h] = s0; t1[h] = s1; t2[h] = s2; t3[h] = s3; ti[h] = i; tj[h] = j; }
          }
        }
      }
      for (let u = 0; u < C.used.length; u++) {
        const q = C.used[u], r = mate(C, u, ra, rb);
        for (let x = C.start[q]; x < C.start[q + 1]; x++) {
          const i = C.order[x], a0 = C.a0[i], a1 = C.a1[i], b0 = C.b0[i], b1 = C.b1[i];
          for (let y = D.start[r]; y < D.start[r + 1]; y++) {
            const j = D.order[y], c0 = D.a0[j], c1 = D.a1[j], d0 = D.b0[j], d1 = D.b1[j];
            const s0 = addA(a0, b0, c0, d0), s1 = addA(a1, b1, c1, d1), s2 = addB(a0, b0, c0, d0), s3 = addB(a1, b1, c1, d1);
            // 需要 A+B = 目標 − (C+D)
            const u0 = negA(s0, s2), u2 = negB(s0, s2), u1 = negA(s1, s3), u3 = negB(s1, s3);
            const v0 = addA(g0, h0, u0, u2), v1 = addA(g1, h1, u1, u3), v2 = addB(g0, h0, u0, u2), v3 = addB(g1, h1, u1, u3);
            let h = hash(v0, v1, v2, v3);
            while (stamp[h] === gen) {
              if (t0[h] === v0 && t1[h] === v1 && t2[h] === v2 && t3[h] === v3) return [ti[h], tj[h], i, j];
              h = (h + 1) & mask;
            }
          }
        }
      }
      return null;
    };

    for (let i = part; i < keys; i += parts) {
      let v = i, ta = 0, tb = 0;
      for (let j = 0; j < k; j++, v = Math.floor(v / n)) {
        const d = v % n;
        if (n === 3 ? d === 1 : d & 1) ta |= 1 << j;
        if (n === 3 ? d === 2 : d & 2) tb |= 1 << j;
      }
      const found = bucket(ta, tb);
      if (found) {
        const moves = new Array(K), order = [bins[0], bins[3], bins[1], bins[2]];
        order.forEach((bin, g) => {
          const L = lists[g], w = bin.ids.length;
          bin.ids.forEach((s, t) => { const q = spots[s][L.ch[found[g] * w + t]]; moves[s] = { x: q.x, y: q.y, c: q.c }; });
        });
        const end = p.b.slice();
        moves.forEach((m) => m.c.forEach((c) => (end[c] = (end[c] + 1) % n)));
        if (end.some((val) => val !== goal)) throw new Error("解答檢查沒過");
        return moves;
      }
      yield (i + parts) / keys;
    }
    // 全部組合都看過才能說無解；抽樣的沒抽到不算
    if (sampled) throw new Error("這次沒抽到解法，重新整理頁面再試一次");
    return null;
  }

  // ---------- 三、四種符號：逐格搜尋 ----------
  // 照順序處理每一格：決定哪些還沒用的形狀「從這一格開始放」，讓這一格剛好變成目標。
  // 可以多翻的次數有限，走錯很快就被剪掉；這類盤面比四組中間相遇快非常多。搜尋本體組成 WebAssembly 來跑。
  // 介面跟 solvePart 一樣，也是整個丟進背景執行緒，不能引用外面的東西。
  function* solveCells(p, part, parts) {
    const { W, H, n, goal, shapes } = p, N = W * H, K = shapes.length;
    if (N > 64 || K > 32) throw new Error("盤面超過 64 格或形狀超過 32 個，解不了");
    const def = p.b.map((v) => (((goal - v) % n) + n) % n);

    // 組出搜尋函式 go(i, from, a, b, slack, used)：i 現在的格子、from 這一格還能選的形狀、
    // a/b 每格還差幾次（二進位低位/高位）、slack 還能多翻幾輪、used 用過的形狀
    const buildSearch = (ALL, dupMask) => {
      const u = (v) => { const o = []; do { const b = v & 127; v >>>= 7; o.push(v ? b | 128 : b); } while (v); return o; };
      const s = (v) => { const o = []; for (;;) { const b = v & 127; v >>= 7; if ((v === 0 && !(b & 64)) || (v === -1 && b & 64)) { o.push(b); return o; } o.push(b | 128); } };
      const I32 = 0x7f, I64 = 0x7e, VOID = 0x40, END = 0x0b;
      const get = (x) => [0x20, ...u(x)], set = (x) => [0x21, ...u(x)], tee = (x) => [0x22, ...u(x)];
      const c32 = (v) => [0x41, ...s(v | 0)], c64 = (v) => [0x42, ...s(v)];
      const load32 = (off) => [0x28, 2, ...u(off)], load64 = [0x29, 3, 0], store32 = (off) => [0x36, 2, ...u(off)];
      const ADD = 0x6a, SUB = 0x6b, AND = 0x71, OR = 0x72, XOR = 0x73, SHL = 0x74, CTZ = 0x68, EQ = 0x46, EQZ = 0x45, GES = 0x4e;
      const AND64 = 0x83, OR64 = 0x84, XOR64 = 0x85, SHRU64 = 0x88, POP64 = 0x7b, WRAP = 0xa7, EXT = 0xad;
      const IF = [0x04, VOID], ELSE = 0x05, LOOP = [0x03, VOID], AGAIN = [0x0d, 0], RET = 0x0f, SELF = [0x10, 0];
      const not64 = [...c64(-1), XOR64], not32 = [...c32(-1), XOR];
      // 參數 0~5：i from a b slack used；區域變數：6 avail、7 bit、8 s、9 rest、10 m、11 z、12 done、13 base
      const need = [...get(2), ...get(3), OR64];
      const next = n === 3
        ? [...get(3), ...get(10), AND64, ...get(2), ...get(10), ...not64, AND64, OR64, ...get(11), ...get(3), ...get(10), ...not64, AND64, OR64]
        : [...get(2), ...get(10), XOR64, ...get(3), ...get(10), ...get(2), ...not64, AND64, XOR64];
      const body = [
        // 這一格到目標了、也沒有「再不放就沒地方放」的形狀 → 往下一格
        ...need, ...get(0), EXT, SHRU64, WRAP, ...c32(1), AND, EQZ, ...IF,
        ...get(0), ...c32(2), SHL, ...load32(16640), ...get(5), ...not32, AND, EQZ, ...IF,
        ...get(0), ...c32(1), ADD, ...c32(N), EQ, ...IF,
        ...get(5), ...c32(ALL), EQ, ...IF, ...c32(1), RET, END,
        ELSE,
        ...get(0), ...c32(1), ADD, ...c32(-1), ...get(2), ...get(3), ...get(4), ...get(5), ...SELF, ...IF, ...c32(1), RET, END,
        END, END, END,
        // avail：能從這一格起放、沒用過、輪得到的形狀（一樣的形狀要照順序用）
        ...get(0), ...c32(2), SHL, ...load32(16384), ...get(5), ...not32, AND, ...get(1), AND,
        ...get(5), ...not32, ...c32(1), SHL, ...c32(dupMask), AND, ...not32, AND, ...tee(6),
        EQZ, ...IF, ...c32(0), RET, END,
        ...need, ...not64, ...set(12),
        ...get(0), ...c32(8), SHL, ...set(13),
        ...LOOP,
        ...get(6), ...c32(0), ...get(6), SUB, AND, ...set(7),
        ...get(6), CTZ, ...set(8),
        ...get(6), ...get(7), XOR, ...set(6),
        ...get(13), ...get(8), ...c32(3), SHL, ADD, ...load64, ...tee(10),
        ...get(12), AND64, ...tee(11),
        POP64, WRAP, ...not32, ...c32(1), ADD, ...get(4), ADD, ...tee(9),
        ...c32(0), GES, ...IF,
        ...get(0), ...c32(-2), ...get(8), SHL, ...next, ...get(9), ...get(5), ...get(7), OR, ...SELF, ...IF,
        ...get(8), ...c32(2), SHL, ...get(0), ...store32(16896), ...c32(1), RET,
        END, END,
        ...get(6), ...AGAIN,
        END,
        ...c32(0), END,
      ];
      const vec = (items) => [...u(items.length), ...items.flat()];
      const name = (t) => [...u(t.length), ...[...t].map((c) => c.charCodeAt(0))];
      const section = (id, bytes) => [id, ...u(bytes.length), ...bytes];
      const code = [...vec([[4, I32], [3, I64], [1, I32]]), ...body];
      return new Uint8Array([
        0, 97, 115, 109, 1, 0, 0, 0,
        ...section(1, vec([[0x60, ...vec([[I32], [I32], [I64], [I64], [I32], [I32]]), ...vec([[I32]])]])),
        ...section(2, vec([[...name("e"), ...name("m"), 2, 0, 1]])),
        ...section(3, vec([[0]])),
        ...section(7, vec([[...name("go"), 0, 0]])),
        ...section(10, vec([[...u(code.length), ...code]])),
      ]);
    };

    // 大的形狀排前面，一樣的形狀排在一起
    const sig = (s) => s.map(([x, y]) => y * 100 + x).sort((a, b) => a - b).join(",");
    const order = shapes.map((_, i) => i).sort((a, b) => shapes[b].length - shapes[a].length || sig(shapes[a]).localeCompare(sig(shapes[b])));
    const ALL = (K === 32 ? -1 : (1 << K) - 1) | 0; // 31 個形狀時 (1 << K) - 1 會超出 32 位元整數
    let dupMask = 0;
    order.forEach((i, s) => { if (s && sig(shapes[order[s - 1]]) === sig(shapes[i])) dupMask |= 1 << s; });

    // 每個形狀只記在它「最先蓋到的那一格」
    const memory = new WebAssembly.Memory({ initial: 1 });
    const M = new BigUint64Array(memory.buffer, 0, 2048), canAnchor = new Int32Array(memory.buffer, 16384, 64);
    const mustUsed = new Int32Array(memory.buffer, 16640, 64), path = new Int32Array(memory.buffer, 16896, 32);
    const at = {}, last = order.map(() => -1);
    order.forEach((i, s) => {
      const pts = shapes[i], w = Math.max(...pts.map((q) => q[0])) + 1, h = Math.max(...pts.map((q) => q[1])) + 1;
      for (let y = 0; y + h <= H; y++) for (let x = 0; x + w <= W; x++) {
        const c = pts.map(([dx, dy]) => (y + dy) * W + x + dx), a = Math.min(...c);
        M[a * 32 + s] = c.reduce((m, v) => m | (1n << BigInt(v)), 0n);
        canAnchor[a] |= 1 << s;
        at[a * 32 + s] = { x, y, c };
        last[s] = Math.max(last[s], a);
      }
    });
    if (last.includes(-1)) return null;
    for (let i = 0; i < N; i++) last.forEach((a, s) => { if (a <= i) mustUsed[i] |= 1 << s; });
    const total = shapes.reduce((t, s) => t + s.length, 0), need = def.reduce((t, v) => t + v, 0);
    if (total < need || (total - need) % n) return null;

    const finish = (picks) => {
      const moves = new Array(K);
      picks.forEach(([s, i]) => { const q = at[i * 32 + s]; moves[order[s]] = { x: q.x, y: q.y, c: q.c }; });
      const end = p.b.slice();
      moves.forEach((m) => m.c.forEach((c) => (end[c] = (end[c] + 1) % n)));
      if (end.some((v) => v !== goal)) throw new Error("解答檢查沒過");
      return moves;
    };

    // 先把搜尋樹的前幾層展開成幾千份工作，各個執行緒分著做
    let a0 = 0n, b0 = 0n;
    def.forEach((v, i) => { if (v & 1) a0 |= 1n << BigInt(i); if (v & 2) b0 |= 1n << BigInt(i); });
    const popcount = (v) => { let c = 0; for (; v; v &= v - 1n) c++; return c; };
    let tasks = [[0, -1, a0, b0, (total - need) / n, 0, []]];
    while (tasks.length && tasks.length < 4000) {
      const more = [];
      for (const [i, from, a, b, slack, used, picks] of tasks) {
        if (!(((a | b) >> BigInt(i)) & 1n) && !(mustUsed[i] & ~used)) {
          if (i + 1 < N) more.push([i + 1, -1, a, b, slack, used, picks]);
          else if (used === ALL) return finish(picks);
        }
        for (let avail = canAnchor[i] & ~used & from & ~((~used << 1) & dupMask); avail; avail &= avail - 1) {
          const s = 31 - Math.clz32(avail & -avail), m = M[i * 32 + s], z = m & ~(a | b), rest = slack - popcount(z);
          if (rest < 0) continue;
          more.push([i, -2 << s, n === 3 ? (b & m) | (a & ~m) : a ^ m, n === 3 ? z | (b & ~m) : b ^ (m & ~a), rest, used | (1 << s), [...picks, [s, i]]]);
        }
      }
      tasks = more;
    }

    // 網頁不准編譯 WebAssembly（CSP）時，改用同一套邏輯的一般 JavaScript，慢一些但一樣解得出來
    const plainSearch = () => {
      const word = (v, k) => Number(BigInt.asIntN(32, v >> k));
      const lo = new Int32Array(M.length), hi = new Int32Array(M.length);
      M.forEach((v, k) => { lo[k] = word(v, 0n); hi[k] = word(v, 32n); });
      const bits = (v) => {
        v -= (v >>> 1) & 0x55555555;
        v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
        return Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
      };
      const rec = (i, from, a0, a1, b0, b1, slack, used) => {
        if (!((i < 32 ? a0 | b0 : a1 | b1) & (1 << (i & 31))) && !(mustUsed[i] & ~used)) {
          if (i + 1 === N) { if (used === ALL) return true; }
          else if (rec(i + 1, -1, a0, a1, b0, b1, slack, used)) return true;
        }
        let avail = canAnchor[i] & ~used & from & ~((~used << 1) & dupMask);
        const d0 = ~(a0 | b0), d1 = ~(a1 | b1);
        while (avail) {
          const bit = avail & -avail, s = 31 - Math.clz32(bit), m0 = lo[i * 32 + s], m1 = hi[i * 32 + s], z0 = m0 & d0, z1 = m1 & d1;
          avail ^= bit;
          const rest = slack - bits(z0) - bits(z1);
          if (rest < 0) continue;
          if (n === 3
            ? rec(i, -2 << s, (b0 & m0) | (a0 & ~m0), (b1 & m1) | (a1 & ~m1), z0 | (b0 & ~m0), z1 | (b1 & ~m1), rest, used | bit)
            : rec(i, -2 << s, a0 ^ m0, a1 ^ m1, b0 ^ (m0 & ~a0), b1 ^ (m1 & ~a1), rest, used | bit)) { path[s] = i; return true; }
        }
        return false;
      };
      return (i, from, a, b, slack, used) => rec(i, from, word(a, 0n), word(a, 32n), word(b, 0n), word(b, 32n), slack, used);
    };

    let go;
    try { go = new WebAssembly.Instance(new WebAssembly.Module(buildSearch(ALL, dupMask)), { e: { m: memory } }).exports.go; }
    catch { go = plainSearch(); }
    for (let t = part; t < tasks.length; t += parts) {
      const [i, from, a, b, slack, used, picks] = tasks[t];
      path.fill(-1);
      if (go(i, from, a, b, slack, used)) {
        path.forEach((cell, s) => { if (cell >= 0) picks.push([s, cell]); });
        return finish(picks);
      }
      yield (t + parts) / tasks.length;
    }
    return null;
  }

  // 丟給幾個背景執行緒分頭算，頁面不會卡；網站不讓開背景執行緒時，改成分小段在頁面上算
  let workers = [], cancelled = false;
  const stopWorkers = () => { workers.forEach((w) => w.terminate()); workers = []; };
  async function solveInPage(p, onProgress) {
    const g = solvePart(p, 0, 1);
    while (!cancelled) {
      const until = Date.now() + 50;
      let s;
      do { s = g.next(); } while (!s.done && Date.now() < until);
      if (s.done) return s.value;
      onProgress(s.value);
      await sleep(0);
    }
    return new Promise(() => {}); // 面板已關掉，不用回應
  }
  function solve(p, onProgress) {
    const code = `const solveCells = ${solveCells};
const solvePart = ${solvePart};
onmessage = (e) => {
  try {
    const g = solvePart(...e.data);
    let s, last = 0;
    while (!(s = g.next()).done) if (Date.now() - last > 250) { last = Date.now(); postMessage({ frac: s.value }); }
    postMessage({ done: true, moves: s.value });
  } catch (err) { postMessage({ error: err.message }); }
};`;
    return new Promise((resolve, reject) => {
      // 清單大的盤面，每個執行緒吃的記憶體比較多，少開幾個（全部加起來約 1.5 GB 以內）
      const combos = p.shapes.reduce((t, s) => t + Math.log(Math.max(1, (p.W - Math.max(...s.map((q) => q[0]))) * (p.H - Math.max(...s.map((q) => q[1]))))), 0);
      const most = combos - p.W * p.H * Math.log(p.n) > Math.log(1000) ? 1.5e6 : 4e6;
      const mb = 100 + (Math.min(most, Math.exp(combos / 4)) * 4 * 90) / 1e6;
      const parts = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 4) - 1, p.n > 2 ? 6 : Math.floor(1500 / mb))); // 逐格搜尋幾乎不吃記憶體
      const frac = new Array(parts).fill(0);
      let left = parts, fellBack = false;
      const fallback = () => { if (fellBack) return; fellBack = true; stopWorkers(); solveInPage(p, onProgress).then(resolve, reject); };
      try {
        const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
        for (let i = 0; i < parts; i++) {
          const w = new Worker(url);
          workers.push(w);
          w.onerror = (e) => { e.preventDefault(); fallback(); };
          w.onmessage = ({ data }) => {
            if (data.error) { stopWorkers(); reject(new Error(data.error)); }
            else if (!data.done) { frac[i] = data.frac; onProgress(Math.min(...frac)); }
            else if (data.moves) { stopWorkers(); resolve(data.moves); }
            else { frac[i] = 1; if (--left === 0) { stopWorkers(); resolve(null); } }
          };
          w.postMessage([p, i, parts]);
        }
      } catch { fallback(); }
    });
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
  $("h4 button").onclick = () => { cfg.auto = false; save(); cancelled = true; stopWorkers(); box.remove(); };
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

  const info = `第 ${p.lv} 關，${p.W}×${p.H}，${p.n} 種符號，剩 ${p.shapes.length} 個形狀`;
  msg.textContent = `${info}，計算中…`;
  // 解法暫存：放完一步後，下一頁直接用剩下的步驟，不用重算
  const CK = "ss-solver-plan";
  const keyOf = (b, shapes) => JSON.stringify([b, shapes]);
  function cached() {
    try {
      const c = JSON.parse(sessionStorage.getItem(CK) || "null");
      if (c && c.key === keyOf(p.b, p.shapes)) return c.moves;
    } catch {}
    return null;
  }
  function remember(moves) {
    const b = p.b.slice();
    moves[0].c.forEach((c) => { b[c] = (b[c] + 1) % p.n; });
    try { sessionStorage.setItem(CK, JSON.stringify({ key: keyOf(b, p.shapes.slice(1)), moves: moves.slice(1) })); } catch {}
  }

  setTimeout(async () => {
    const t0 = Date.now();
    let moves;
    try {
      moves = cached() || await solve(p, (f) => { msg.textContent = `${info}，計算中 ${(f * 100).toFixed(1)}%（${Math.round((Date.now() - t0) / 1000)} 秒）…`; });
    } catch (e) {
      halt(`第 ${p.lv} 關算不出來：${e.message}`);
      return;
    }
    if (!moves) { halt(`第 ${p.lv} 關無解（可能之前放錯一步），要重新開始。`); return; }
    remember(moves);
    const m = moves[0];
    const anchor = [...document.querySelectorAll('a[href*="process_shapeshifter"]')]
      .find((a) => new RegExp(`posx=${m.x}&(amp;)?posy=${m.y}$`).test(a.getAttribute("href") || ""));
    // 標出下一步蓋到的格子
    const imgs = {};
    document.querySelectorAll('img[name^="i"]').forEach((im) => { const mm = im.name.match(/^i(\d+)_(\d+)$/); if (mm) imgs[+mm[2] * p.W + +mm[1]] = im; });
    m.c.forEach((c) => imgs[c] && imgs[c].classList.add("sss-hit"));
    if (imgs[m.y * p.W + m.x]) imgs[m.y * p.W + m.x].classList.add("sss-anchor");
    msg.textContent = `第 ${p.lv} 關有解（${Date.now() - t0} ms）。綠框＝下一步，紅框是形狀左上角。`;
    list.innerHTML = moves.map((mv, i) => `<li class="${i ? "" : "now"}">第 ${mv.x + 1} 欄、第 ${mv.y + 1} 列</li>`).join("");
    next = anchor || null;
    if (!next) { halt("找不到下一步的連結，請手動放。"); return; }
    nextBtn.onclick = () => next.click();
    tick();
  }, 50);
})();
