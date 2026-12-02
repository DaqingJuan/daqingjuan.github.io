// ==UserScript==
// @name         NPC 商店行情標籤
// @namespace    neopets-npc-price-tag
// @version      4.1
// @description  在 NPC 商店、隱密塔、閣樓、交易站、拍賣場、圓頂屋車庫拍賣、二手店、Money Tree 等頁面，以及廚房／雪精靈／食人樹／Jhudora 任務頁，於物品圖片左上角顯示 itemdb 市價（資料來源 itemdb.com.br）；NPC 商店頁另有補貨監視器：背景盯貨，白名單商品補貨時提醒並自動打開購買視窗
// @match        https://www.neopets.com/objects.phtml*
// @match        https://www.neopets.com/faerieland/hiddentower938.phtml*
// @match        https://www.neopets.com/halloween/garage.phtml*
// @match        https://www.neopets.com/island/tradingpost.phtml*
// @match        https://www.neopets.com/winter/igloo.phtml*
// @match        https://www.neopets.com/winter/igloo2.phtml*
// @match        https://www.neopets.com/thriftshoppe/*
// @match        https://www.neopets.com/donations.phtml*
// @match        https://www.neopets.com/inventory.phtml*
// @match        https://www.neopets.com/auctions.phtml*
// @match        https://www.neopets.com/genie.phtml*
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
//   綠色＝市價 10 萬以上　黃色＝1 萬～10 萬　灰色＝1 萬以下
// 滑鼠移到標籤上可以看到店價、市價、價差和稀有度。
//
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
  const MODE_MIN = { wl: null, "50k": 50000, "10k": 10000 }; // 搶貨模式的利潤門檻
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
  const DEFAULT_WL = `
Love Bomb
Nerkmid Coin
Kreludan Engineering
Interplanetary Communications
Neopets 27th Birthday Goodie Bag
NeoQuest Hero Stamp
Chocolate Peanuts With Peas
Strawberry Bomb
Green Varwolf Morphing Potion
Glittery Scorchstone
How Purples Got Their Spots
Yellow Varwolf Morphing Potion
Beam Me Aboard
Blue Varwolf Morphing Potion
ARGH!!!! DONNA STAMP
Red Varwolf Morphing Potion
Floral Maractite Coin
Bat Thing Usuki
Gold Mote Stamp
Choco Spray
Wise Gnorbu Stamp
Chocolate Sandwich
Mummified Hot Dog
Cyodrake Collectable Charm
Leaf Taco
Miri Stamp
Chocoon
Koya Korbat Huntress
Crunchy Chocolate Grarrl
Chocolate Lipstick
Angelpuss Stamp
Purple Twirly Shell
Creamy Chocolate Pie
Chocolately Cheese Wedges
Gold Draik Egg
Battle Slices Stamp
Queen Fyora Usuki Doll
Foil Food Shop Stamp
Battle Uni Stamp
Magical Mallow Chia Pop
Skeith Defender Stamp
Xantan Stamp
Terask Stamp
Edmund Stamp
Holographic Virtupets Stamp
Maraquan Draik Maractite Coin
Alabaster Chesterdrawers Stamp
Shumi Telescope Stamp
Chococherry Blumaroo Ears
Mastermind Plushie
Igneot Stamp
Holographic Magax Stamp
Golden Dubloon Stamp
Lord Kass Quiguki
King Terask Plushie
Upside Down Island Acara Stamp
Darigan Moehog Stamp
Baseball Kacheek Stamp
Flaming Meerca Stamp
Golden Shell
Superior Reflection Shield
Grave Danger Petpet Stamp
Haunted Mansion Stamp
Gallion Collectable Charm
Meruth
Giant Ghostkerchief Coin
Kiss the Mortog Stamp
Holographic Usukicon Stamp
Woodland Eyrie Morphing Potion
NeoQuest Logo Stamp
Double Printed Evil Fuzzle Stamp
Marillis Harbane
Youve Been Hexed!
World of Neopia Globe Bookshelf Decor
Garden Bench
Doglefox Plushie Bookshelf Decor
Hungry Fungus
Talinia Stamp
Lord Kass Gnome
Magical Rainbow Aisha Plushie
Magical Green Krawk Plushie
Pandaphant
Faerie Bori Morphing Potion
Duel Bazuka
The Voodoo Techo
Olde Zafara
Snowbunny Stamp
Crystal Kauvara Coin
A Chia Halloween
Meridellian Draik Stamp
Horace Stamp
Shenkuu Cherry Blossom Bookshelf Wallpaper
Jacques Stamp
Magical Red Koi Plushie
Magical Red Skeith Plushie
Waking the Draik
Guardian of Fire Magic Plushie
Tigerfruit Collectable Charm
Magical Red Krawk Plushie
Brass Usuki Coin
Luxury Beach Scene Faerie Snowglobe
Drackonack Stamp
Guardian Of Spectral Magic Stamp
Baelia Charm
Dazzling Verdant Collectable Scarab
Magical Blue Tonu Plushie
Magical Blue Krawk Plushie
Magical Yellow Skeith Plushie
Magical Purple Blumaroo Plushie
Halloween Chia Morphing Potion
Blue PaintBrush Collectable Charm
Morris Stamp
Magical Cloud Lenny Plushie
Champion
Larnikin Coin
Magical Red Blumaroo Plushie
Magical Red Gelert Plushie
Woodland Pteri Morphing Potion
Royal Girl Kyrii Morphing Potion
Red Draik Morphing Potion
Darigan Draik Morphing Potion
Choker of the Deep
Monoceraptor Plushie
Neopian Heroes
Icy Doughnutfruit
Hilda the Hedgewitch Stamp
Oscar Stamp
Beating Sloth
Cloud Lenny Plushie
Magical Green Wocky Plushie
Rainbow Tuskaninny Plushie
Halloween Cybunny Morphing Potion
Grimtooth Stamp
Doughnutfruit
Kreludor Versus Neopia
Holographic Coltzans Shrine Stamp
Super Nova Coin
Starry Draik Plushie
Magical Green Koi Plushie
Disco Print Bed
Magical Green Kiko Plushie
Spotted Blue Collectable Scarab
Magical Red Grarrl Plushie
Techo Statue Collectable Charm
Anklet of the Deep
Sargug
Usukicon Year 9 Usuki
Shoyru Pink Aviator Jacket
Gondolier Usuki
Jellybean Tree
Lightning Lizard Plushie
Mallow Coin
Neopet V2 Coin
Magical Red Lenny Plushie
Magical Blue Nimmo Plushie
Magical Red Kiko Plushie
Streaked Maractite Coin
Werewolf Usuki
Siona
Magical Tomato Chia Pop
Mipsy Stamp
Ready to Roll Stamp
Roberta Plushie
Magical Yellow Lenny Plushie
Magical Red Nimmo Plushie
Quiguki Musketeer
Magical Pea Chia Pop
Magical Spotted Blumaroo Plushie
Rainbow Flotsam Morphing Potion
Green Jetsam Morphing Potion
Desert Ixi Morphing Potion
Wrawk the Merciless Plushie
Hubrid Nox
Queen Fyora Stamp
Royal Boy Kyrii Morphing Potion
Darigan Ixi Morphing Potion
Darigan Kau Morphing Potion
My Life As A Lenny
Spite Doll
Acara Ice Cream Surprise
Fiery Doughnutfruit
Shadow Gulch Stamp
Meerca Spy Stamp
Magical Yellow Kiko Plushie
Nibbled Cooking Pot Stamp
Lord Kass Card
Magical Blue Kacheek Plushie
Green Kacheek Morphing Potion
Baby Chomby Morphing Potion
Striped Nimmo Morphing Potion
Magical Blue Flotsam Plushie
Sidney Plushie
Plushie Kiko Morphing Potion
Electric Ixi Morphing Potion
Negg Faerie Stamp
Secrets of Tombola
Fire Ixi Morphing Potion
Blue Doughnutfruit
Magical Blue Kiko Plushie
Darigan Wocky Morphing Potion
Striped Jetsam Morphing Potion
Meridell Toy Box
Desert Chomby Morphing Potion
Lord Kass Usuki
Wraith Grundo Morphing Potion
Fun Icy Cheese Pop
Red Shoyru Morphing Potion
Money Tree Coin
Spotted Koi Plushie
Christmas Wocky Morphing Potion
Magical Red Yurble Plushie
Magical Yellow Yurble Plushie
Sword Of Apocalypse Stamp
Ghost Kiko Morphing Potion
Baby Kau Morphing Potion
Purple Doughnutfruit
Sasha Stamp
Foil Slorg Stamp
Magical Red Wocky Plushie
Bottle of Bubbles Sand
Baby Jetsam Morphing Potion
Big Beefy Hot Dog
Plushie Skeith Morphing Potion
Zoomik
Staff of Supernova
Gold Velvet Chair
Christmas Uni Morphing Potion
Lost Desert Usuki
Finding Illusen
Ice Apple
Faerie Ruki Morphing Potion
Spotted Kougra Morphing Potion
Shock Lizard Plushie
Striped Xweetok Morphing Potion
Magical Carrot Chia Pop
Silver Doughnutfruit
Blue Kau Morphing Potion
Feather Bow and Arrow
Island Blumaroo Morphing Potion
Magical MSP Poogle Plushie
Magical Blue Shoyru Plushie
Cheese Pillow
Meridell Usuki Queen
Striped Kau Morphing Potion
Neopian Times Newspaper Bookshelf Decor
Maraquan Grarrl Morphing Potion
Starry Draik Morphing Potion
Plushie Bori Morphing Potion
Boraxis Plushie
Plushie Scorchio Morphing Potion
Maractite Krawk Morphing Potion
Green Doughnutfruit
Von Roos Castle Stamp
NeoQuest II Esophagor Stamp
Green Draik Morphing Potion
Dark Battle Duck Stamp
Tyrannian Usuki Reject
Halloween Blumaroo Morphing Potion
Geraptiku Stamp
Red Brick Bath Tub
Blue Zafara Morphing Potion
Ramtor Stamp
Meepit Muffins
Jelly Garden Fountain
Frozen Lizard Plushie
Halloween Grarrl Morphing Potion
Island Skeith Morphing Potion
Jolly Pumpkin
Sugar Tonu Skull
Magical Onion Chia Pop
Full Zafara Armour
Cloud Grarrl Morphing Potion
Transparent Skeith Morphing Potion
Snow Eyrie Morphing Potion
Halloween Kau Morphing Potion
Water Usul Morphing Potion
Magical Lime Chia Pop
Magical Coconut Chia Pop
Usuki Defender
Halloween Aisha Morphing Potion
Kass Toy Box
Disco Bruce Plushie
Magical Durian Chia Pop
Halloween Hissi Morphing Potion
Halloween Meerca Morphing Potion
Taiko Standing Drum Collectable Charm
Khan the Unstoppable
Zafara Double Agent Stamp
Magical Yellow Wocky Plushie
Woodland Bori Morphing Potion
Little Brother Usuki
Anubits Stamp
French Onion Soup
Darigan Draik Egg
Lenny Witchcraft
Gooseberry Crepe
Gors The Mighty Stamp
Magical Juppie Swirl Chia Pop
Baby JubJub Morphing Potion
Desert Lutari Morphing Potion
Island Wocky Morphing Potion
Halloween Kyrii Morphing Potion
Desert Flotsam Morphing Potion
Biyako Stamp
Baby Korbat Morphing Potion
Shiny Monoceraptor Stamp
Meridell Usuki King
Plantcake
Magical Green Elephante Toy
Maraquan Usul Morphing Potion
Wraith Scorchio Morphing Potion
Graduate Usuki
Grundo Warehouse Stamp
Magical Starry Lupe Plushie
Jahbal Stamp
Brown Bruce Morphing Potion
Greater Yellow Collectable Scarab
Halloween Techo Morphing Potion
A History of Chias
Baby Koi Morphing Potion
Yellow Gelert Morphing Potion
Earth Faerie Doll
Rainbow Doughnutfruit
Giant Jeran Plushie
Shadow Blumaroo Morphing Potion
Island Mynci Morphing Potion
Quilin
Faerie Birdhouse
Purple Draik Morphing Potion
Green Chia Morphing Potion
Snow Bori Morphing Potion
Fire Skeith Morphing Potion
Misaligned Printer Stamp
Blue Bori Morphing Potion
Maractite Peophin Morphing Potion
Grapefruit Cake
The Future of Fire
Advanced Kreludan Physics
Full Skeith Armour
Island Grundo Morphing Potion
Desert Blumaroo Morphing Potion
Faerie Draik Morphing Potion
Darigan Bori Morphing Potion
Darigan Blumaroo Morphing Potion
Silver Buzzer Coin
I Love Lord Kass Bed
Cloud Cybunny Morphing Potion
Mini Giant Jelly
Blue Kiko Morphing Potion
Faerie Skeith Morphing Potion
Rainbow Cybunny Negg
Pteri Egg Shot
Candy Floss Carrot
Glowing Table
Faerie Lupe Morphing Potion
Usuki Dream Jetski
Tiger Sofa
Blue Krawk Morphing Potion
Yellow Wocky Morphing Potion
Water Acara Morphing Potion
Yellow Skeith Morphing Potion
Ghost Draik Morphing Potion
Tomos Stamp
Halloween Ixi Morphing Potion
Plushie Korbat Morphing Potion
Island Poogle Morphing Potion
White Skeith Morphing Potion
Baby Acara Morphing Potion
Zafara War
Black and Yellow Collectable Scarab
Cloud Scorchio Morphing Potion
Island Cybunny Morphing Potion
Baby Uni Morphing Potion
Desert Scorchio Morphing Potion
Maractite Draik Morphing Potion
Count Von Roo Plushie Stamp
Desert Aisha Morphing Potion
Magical Plum Chia Pop
Mootix Table
Red Zafara Morphing Potion
Shadow Skeith Morphing Potion
Pink Chokato
Darigan Grarrl Morphing Potion
Island JubJub Morphing Potion
Fire Kiko Morphing Potion
Shadow Ruki Morphing Potion
Magical Strawberry Chia Pop
Yellow Doughnutfruit
Yellow Lenny Morphing Potion
Pan Galactic Gargle Slushie
Woodland Skeith Morphing Potion
Maractite Hissi Morphing Potion
Fountain of Youth
Year 9 Usuki
Valentines Girl Usuki
Pirate Captain Usuki
Transparent Lenny Morphing Potion
Souper Bowl
Island Bruce Morphing Potion
Zombie Buzz Morphing Potion
Island Krawk Morphing Potion
Stealthy Krawk Morphing Potion
Magical Aubergine Chia Pop
Darigan Spectre Stamp
Yellow Draik Morphing Potion
Super Hero Usuki
Electric Grarrl Morphing Potion
Christmas Kougra Morphing Potion
Magical Green Tonu Plushie
Magical Orange Chia Pop
Starry Skeith Morphing Potion
Magical Peach Chia Pop
Sloth Evil Coconut
Yellow Kacheek Morphing Potion
Trigonometry Hyperbolics
Shadow Chomby Morphing Potion
Disco Birdhouse
Magical Pepper Chia Pop
Vegetarian Sloth Wrap
Plushie Bruce Morphing Potion
Snow PaintBrush Coin
Fire Nimmo Morphing Potion
Erisim T-Shirt
Darigan Mynci Morphing Potion
Red Kacheek Morphing Potion
Yellow Molten
`.split('\n').map((s) => s.trim()).filter(Boolean);

  // 搶貨白名單：完整英文品名，一行一個，不分大小寫、忽略標點；沒存過就用上面的預設清單
  const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  let whitelist = (() => {
    try { const v = JSON.parse(GM_getValue(WL_KEY, "null")); if (Array.isArray(v)) return v; } catch {}
    return DEFAULT_WL.slice();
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
  let suppressAlert = false;
  try {
    const p = JSON.parse(sessionStorage.getItem(PENDING_KEY) || "null");
    if (p && Date.now() - p.t < 120000) suppressAlert = true;
    sessionStorage.removeItem(PENDING_KEY);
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
      if (img) out.push({ el: wrapImg(img), name: m[1].trim(), img: imgIdOf(img.src), shopPrice: 0, priced: false, quest: true });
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
    .npt-deals h4 { margin: 0 0 6px; font-size: 14px; display: flex; justify-content: space-between; align-items: center; }
    .npt-deals h4 button { border: 0; background: none; cursor: pointer; color: #888; font: inherit; }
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
  const openItem = (el) => {
    if (!el) return;
    el.scrollIntoView({ behavior: "instant", block: "center" });
    el.classList.remove("npt-deal-flash"); void el.offsetWidth; el.classList.add("npt-deal-flash");
    (el.closest("a") || el).click();
  };
  function dealsPanel(cells, cache) {
    if (!IS_SHOP) return;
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
      const thr = MODE_MIN[prefs.mode] ?? PROFIT_GOOD;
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
      deals.push({ c, hit, gain, wl, hot, score: gain ?? 0 });
    }
    if (beep) { if (!suppressAlert) alertTone(beepWl); suppressAlert = false; flashTitle(); }
    deals.sort((x, y) => y.score - x.score);
    // 商店頁面上的順序也照利潤高到低排（第一個 = 最值錢）
    if (prefs.focusMode) deals.forEach((d, i) => { if (d.c.card) d.c.card.style.order = String(-1000 + i); });
    topEl = deals.length ? deals[0].c.el : null;

    document.querySelector(".npt-deals")?.remove();
    const box = document.createElement("div");
    box.className = "npt-deals";
    box.innerHTML =
      `<h4><span>${deals.length ? `搶貨清單：${deals.length} 件` : prefs.mode === "wl" ? "目前沒有白名單商品" : `目前沒有利潤 ≥ ${zh(MODE_MIN[prefs.mode] ?? PROFIT_GOOD)} 的商品`}</span><button type="button" aria-label="關閉">✕</button></h4>` +
      `<div class="toggles modes">` +
      [["wl", "白名單"], ["50k", "利潤 5 萬以上"], ["10k", "利潤 1 萬以上"]]
        .map(([v, t]) => `<label><input type="radio" name="npt-mode" value="${v}"${prefs.mode === v ? " checked" : ""}>${t}</label>`).join("") +
      `</div>` +
      `<div class="toggles">` +
      `<label><input type="checkbox" data-pref="focusMode">依利潤排序＋淡化其他</label>` +
      `<label><input type="checkbox" data-pref="hideHts">不列難賣</label>` +
      `<label><input type="checkbox" data-pref="soundAlert">提示音</label>` +
      `<button type="button" class="wlbtn">白名單 ${whitelist.length}</button></div>` +
      `<div class="wlbox" hidden><textarea placeholder="一行一個完整英文品名，例如&#10;Snowbunny Stamp"></textarea><button type="button">儲存白名單</button></div>` +
      (deals.length && HOTKEY ? `<div class="hk">⚡ 按鍵盤 ${HOTKEY.toUpperCase()} 打開第一順位商品</div>` : "");
    box.querySelector("h4 button").onclick = () => box.remove();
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
        ? `店 ${d.c.shopPrice.toLocaleString("en-US")} → 市 ${d.hit.v.toLocaleString("en-US")}　<span class="gain">${d.gain >= 0 ? "+" : ""}${d.gain.toLocaleString("en-US")}</span>`
        : `店 ${d.c.shopPrice.toLocaleString("en-US")}　市價查詢中…`;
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
    if (!found.length) return;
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
  // NPC 商店頁（type=shop）背景每 5～8 秒抓一次這間店，比對庫存。
  // 白名單商品新出現或庫存變多 → 響提示音、標題閃爍、桌面通知，並（預設）重新載入後自動點開該商品的購買確認視窗；
  // 網站自己的驗證通過、Yes 鈕可按後自動按 Yes（只是進議價頁，不是購買）。驗證本身腳本不碰。
  const WATCH = IS_SHOP && /[?&]type=shop\b/.test(location.search);
  if (WATCH) (function initWatcher() {
    const KEY_CFG = "srw-config-v1";
    const KEY_LOG = "srw-restock-log-v1";
    const shopId = (location.search.match(/obj_type=(\d+)/) || [, "?"])[1];
    const jget = (k, d) => { try { return JSON.parse(GM_getValue(k, "")) ?? d; } catch { return d; } };
    const jset = (k, v) => { try { GM_setValue(k, JSON.stringify(v)); } catch {} };
    const cfg = Object.assign({ minSec: 5, maxSec: 8, autoOpen: true, autoYes: true, notify: true, running: true }, jget(KEY_CFG, {}));
    const saveCfg = () => jset(KEY_CFG, cfg);
    let navigating = false; // 命中後暫停盯貨（購買視窗開著）

    function parseShop(doc) {
      return [...doc.querySelectorAll(".shop-item")].map((el) => {
        const img = el.querySelector(".item-img");
        const name = (img && img.dataset.name) || (el.querySelector("b") || {}).textContent || "";
        const stockTxt = [...el.querySelectorAll(".item-stock")].map((p) => p.textContent).join(" ");
        const m = stockTxt.match(/(\d[\d,]*)\s+in stock/i);
        return { name: name.trim(), price: (img && img.dataset.price) || "", stock: m ? parseInt(m[1].replace(/,/g, ""), 10) : 0 };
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
    #srw{position:fixed;right:10px;bottom:10px;z-index:99999;width:270px;font:12px/1.4 system-ui,sans-serif;color:#222;background:#fffdf5;border:2px solid #c0392b;border-radius:8px;box-shadow:0 2px 10px #0004}
    #srw *{box-sizing:border-box}
    #srw .h{display:flex;justify-content:space-between;align-items:center;padding:5px 8px;background:#c0392b;color:#fff;border-radius:5px 5px 0 0;font-weight:700;cursor:pointer}
    #srw .b{padding:7px 8px}
    #srw .row{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:3px 0}
    #srw button{font:inherit;padding:2px 7px;border:1px solid #999;border-radius:4px;background:#fff;cursor:pointer}
    #srw button.on{background:#27ae60;color:#fff;border-color:#27ae60}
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
    box.innerHTML = `<div class="h"><span>🔴 補貨監視器</span><span class="sum">…</span></div>
    <div class="b">
      <div class="row"><span class="st">啟動中</span><span class="last"></span></div>
      <div class="hits"></div>
      <div class="row">
        <button class="tgl">暫停</button>
        <button class="open">命中開購買視窗</button>
        <button class="yes">驗證後自動按 Yes</button>
        <button class="test">測試音</button>
      </div>
      <div class="row">間隔 <input type="number" class="mn" min="4" max="60"> ~ <input type="number" class="mx" min="4" max="120"> 秒</div>
      <div class="row wlinfo"></div>
      <div class="log"></div>
    </div>`;
    document.body.appendChild(box);
    const $ = (s) => box.querySelector(s);
    $(".h").addEventListener("click", () => box.classList.toggle("min"));
    const setSt = (t, color) => { const e = $(".st"); e.textContent = t; e.style.color = color || ""; };
    const logLines = [];
    function addLog(t) {
      logLines.unshift(new Date().toLocaleTimeString("en-GB") + " " + t);
      logLines.length = Math.min(logLines.length, 30);
      $(".log").innerHTML = logLines.map((x) => `<div>${x.replace(/</g, "&lt;")}</div>`).join("");
    }
    function refreshButtons() {
      $(".tgl").textContent = navigating ? "繼續盯貨" : (cfg.running ? "暫停" : "繼續");
      $(".open").classList.toggle("on", cfg.autoOpen);
      $(".yes").classList.toggle("on", cfg.autoYes);
      $(".mn").value = cfg.minSec; $(".mx").value = cfg.maxSec;
      $(".wlinfo").textContent = `白名單 ${whitelist.length} 項（在左下角「搶貨清單」編輯）`;
    }
    refreshButtons();
    setInterval(refreshButtons, 3000); // 白名單在另一個面板改了，這裡的數字跟著更新
    $(".tgl").onclick = () => {
      if (navigating) { navigating = false; refreshButtons(); setSt("盯貨中", "#27ae60"); schedule(0); return; }
      cfg.running = !cfg.running; saveCfg(); refreshButtons(); cfg.running ? schedule(0) : setSt("已暫停", "#888");
    };
    $(".open").onclick = () => { cfg.autoOpen = !cfg.autoOpen; saveCfg(); refreshButtons(); };
    $(".yes").onclick = () => { cfg.autoYes = !cfg.autoYes; saveCfg(); refreshButtons(); };
    $(".test").onclick = () => { ding(2); desktopNotify("測試通知"); };
    $(".mn").onchange = $(".mx").onchange = () => {
      cfg.minSec = Math.max(4, +$(".mn").value || 5);
      cfg.maxSec = Math.max(cfg.minSec, +$(".mx").value || cfg.minSec + 3);
      saveCfg(); refreshButtons();
    };

    // ---------- 補貨紀錄 ----------
    function recordRestock() {
      const all = jget(KEY_LOG, {});
      const arr = all[shopId] || [];
      arr.push(Date.now());
      all[shopId] = arr.slice(-30);
      jset(KEY_LOG, all);
    }
    function showSummary() {
      const arr = jget(KEY_LOG, {})[shopId] || [];
      if (arr.length < 2) { $(".sum").textContent = arr.length ? "1 次補貨紀錄" : ""; return; }
      const gaps = arr.slice(1).map((t, i) => t - arr[i]);
      const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length / 60000;
      $(".sum").textContent = `平均 ${avg.toFixed(1)} 分/次 (${arr.length})`;
    }
    showSummary();

    // ---------- 命中處理 ----------
    // 網站的購買流程：點商品 → 確認視窗（Cloudflare 驗證）→ 按確認才帶驗證憑證進議價頁。
    // 所以不能直接跳議價網址，要在「新鮮的頁面」上點開該商品的確認視窗。
    const findLiveItem = (name) => [...document.querySelectorAll(".shop-item .item-img")].find((i) => norm(i.dataset.name) === norm(name));
    // 等網站自己的驗證通過（Yes 鈕從 disabled 變可按）才按 Yes；60 秒沒通過就放棄，改由你手動處理。
    function autoConfirm() {
      const t0 = Date.now();
      const iv = setInterval(() => {
        const btn = document.getElementById("confirm-link");
        if (!btn) { clearInterval(iv); return; }
        if (!btn.disabled) {
          clearInterval(iv);
          addLog("驗證已通過，自動按 Yes");
          btn.click();
        } else if (Date.now() - t0 > 60000) {
          clearInterval(iv);
          setSt("驗證沒自動通過，請手動處理", "#c0392b");
          addLog("等驗證超過 60 秒，已放棄自動按 Yes");
        }
      }, 100);
    }
    function hitAlert(hits, initial) {
      $(".hits").innerHTML = hits.map((h) => `<div class="hit">${initial ? "目前有貨" : "補貨"}：${h.name.replace(/</g, "&lt;")} ×${h.stock}（${h.price} NP）</div>`).join("");
      const msg = hits.map((h) => `${h.name} ×${h.stock}`).join("、");
      addLog("命中 " + msg);
      // 背景偵測到的補貨：馬上提醒。載入頁面時就有的貨，提示音由左下角清單那邊響，這裡不重複。
      if (!initial) { alertTone(true); flashTitle("補貨 " + hits[0].name); desktopNotify(msg); }
      if (!cfg.autoOpen || navigating) return;
      const first = hits[0];
      const live = findLiveItem(first.name);
      if (live) {
        navigating = true;
        refreshButtons();
        setSt("已打開購買視窗：完成驗證後自動按 Yes", "#c0392b");
        addLog("打開購買視窗：" + first.name + "（盯貨已暫停，按「繼續盯貨」恢復）");
        box.classList.add("min"); // 縮小面板，避免蓋住購買視窗的按鈕
        openItem(live);
        if (cfg.autoYes) autoConfirm();
      } else if (!initial) {
        // 畫面還是舊的：重新載入後再點開
        navigating = true;
        try { sessionStorage.setItem(PENDING_KEY, JSON.stringify({ n: first.name, t: Date.now() })); } catch {}
        setSt("補貨了，重新載入頁面…", "#c0392b");
        location.reload();
      }
    }

    // ---------- 主迴圈 ----------
    let prev = null, polling = false;
    async function poll() {
      if (polling || navigating || !cfg.running) return;
      polling = true;
      try {
        const res = await fetch(location.href, { credentials: "include", cache: "no-store" });
        const html = await res.text();
        const doc = new DOMParser().parseFromString(html, "text/html");
        const items = parseShop(doc);
        const isShopPage = !!(doc.querySelector('form[name="items_for_sale"]') || doc.querySelector(".soldOutMessage"));
        if (!res.ok || !isShopPage) {
          cfg.running = false; saveCfg(); refreshButtons();
          setSt("已停止：抓到的不是商店頁（登出、限流或驗證？）HTTP " + res.status, "#c0392b");
          addLog("停止：回傳內容不是商店頁，請手動重新整理檢查");
          alertTone(false);
          return;
        }
        const cur = new Map(items.map((i) => [norm(i.name), i]));
        if (prev === null) {
          const have = items.filter((i) => wlSet.has(norm(i.name)) && i.stock > 0);
          addLog(items.length ? `開始盯貨：${items.length} 件商品，白名單現貨 ${have.length}` : "開始盯貨：目前售罄，等補貨");
          if (have.length) hitAlert(have, true);
        } else {
          const changed = [];
          for (const [k, it] of cur) {
            const old = prev.get(k);
            if (!old || it.stock > old.stock) changed.push(it);
          }
          if (changed.length) {
            recordRestock(); showSummary();
            addLog(`補貨偵測：${changed.length} 項變動`);
            const hits = changed.filter((i) => wlSet.has(norm(i.name)));
            if (hits.length) hitAlert(hits, false);
          }
        }
        prev = cur;
        $(".last").textContent = "上次檢查 " + new Date().toLocaleTimeString("en-GB");
        if (!navigating) setSt("盯貨中", "#27ae60");
      } catch (e) {
        setSt("抓取失敗，稍後重試", "#e67e22");
        addLog("錯誤：" + (e && e.message));
      } finally {
        polling = false;
      }
    }

    // 背景計時器：用 Web Worker，分頁在背景也不會被瀏覽器降速
    let worker = null, timeoutId = null;
    function schedule(ms) {
      clearTimeout(timeoutId);
      if (!cfg.running) return;
      const wait = ms != null ? ms : (cfg.minSec + Math.random() * (cfg.maxSec - cfg.minSec)) * 1000;
      if (worker) { worker.postMessage(wait); return; }
      timeoutId = setTimeout(tick, wait);
    }
    async function tick() { await poll(); schedule(); }
    try {
      const blob = new Blob(["onmessage=e=>setTimeout(()=>postMessage(1),e.data)"], { type: "application/javascript" });
      worker = new Worker(URL.createObjectURL(blob));
      worker.onmessage = tick;
    } catch { worker = null; }
    schedule(0);
  })();
})();
