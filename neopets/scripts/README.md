# 尼奧腳本工具箱

Neopets 用的 Tampermonkey 腳本。完整說明和安裝按鈕在下載頁：
https://daqingjuan.github.io/neopets/scripts/

## 自己做的（放在這個資料夾）

| 腳本 | 用途 | 更新日期 | 安裝 |
|---|---|---|---|
| NPC 商店行情標籤 | NPC 商店、拍賣場、交易站等頁面，在物品圖片左上角顯示 itemdb 市價（v1.7 起也支援索禮任務頁，v1.8 加入女巫塔，v1.9 加入太空船 Coincidence，v2.0 標示好賣／普通／難賣，v2.4～2.6 NPC 商店左下角列出利潤 ≥ 1 萬的商品，5 萬以上紅色標「很可以買」，附查價／商店精靈連結和「去買」按鈕；v2.7 價格暫存改 1 小時、加上自行確認警語；v3.0 搶貨加速：舊價格 0 秒先標、背景更新，達標商品置頂＋其他淡化，搶貨白名單，提示音＋分頁標題閃爍，按 Q 打開第一順位商品） | 2026-12-30；v5.2 面板新增「不限每小時」「同一件可再搶」、白名單先開窗再響音；v5.1 Jhudora 任務頁補回商店精靈／保險箱／查價快捷連結；v5.0 拆分：只留搶貨相關頁面（NPC 商店、閣樓、隱密塔、車庫拍賣、索禮任務），純看行情的頁面改由「物品行情顯示」負責；v4.3 拿掉內建白名單；v4.2 多一項手動模式（按 Q 才搶）；v4.1 搶貨三模式（白名單／利潤 5 萬以上／1 萬以上），清單與商店頁面依利潤高到低排序；v4.0 併入補貨監視器：NPC 商店頁背景每 5～8 秒盯貨，白名單商品補貨時叮咚提醒、自動打開購買視窗，網站驗證通過後自動按 Yes 進議價頁（可關）；白名單合為一份；v4.4 修正利潤模式補貨後自動搶（重新載入判斷利潤、驗證通過後自動按 Yes，Q／去買也會自動按 Yes，加防迴圈冷卻）；v4.5 按上一頁回來接著搶下一件、10 分鐘最多自動搶 10 件；v4.6 利潤模式一般載入也自動搶、修正白名單模式誤算利潤商品；v4.7 提速：補貨後不重新載入、盯貨間隔 2～3 秒、各段計時；v4.8 為避免補貨封鎖，盯貨間隔改 4～5 秒（最低 3 秒）；v4.9 新增每小時最多自動搶幾件（預設 5，可調）；v6.0 穩定性重構（防疊加輪詢、10 秒逾時、退避 15→30→60 秒、補貨不漏算）；v6.1 間隔預設 4～8 秒、拿掉高速戒備改清倉提醒、連續盯 1 小時休息 5 分鐘 | [npc-price-tag.user.js](https://daqingjuan.github.io/neopets/scripts/npc-price-tag.user.js) ）。v6.9.6 按 Yes 後會等議價頁出來（最多 15 秒），期間不重開、不重搶；你自己按了 Yes，腳本不會再按一次；itemdb 回 429 後 5 分鐘內不查價；改點別件後不再寫進上一筆戰報。v6.9.5 模式快選改為純白名單、百萬以上、50 萬以上、10 萬以上、手動(Q)，可另填「自訂利潤 NP」；修正戰報總耗時計算。v6.9.2 搶貨清單可收起成最左下角的小標籤，其他功能照常執行。v6.9.1 搶貨清單底下的橘色警語拿掉，面板變矮。v6.9.0 行情過舊或 itemdb 標記有疑慮的只列出、不自動搶；遇到驗證、403、429、登出就停手，要自己按「繼續盯貨」才恢復；自動按 Yes 只對當下那個購買視窗有效。v6.8.2 移除「更新名單」，加回同名行情對應修正；v6.8.1 修復白名單議價卡住、查價中放行高價名單與大貨。v6.7.1 白名單一律優先（有貨立刻搶，不等查價）；查價中只放行白名單。v6.7.0 高價名單（利潤 10 萬以上自動收錄，或「品名 | 市價」匯入；名單內商品不查價）、購買視窗偵測與自然延遲改用 Worker 背景計時；併入 v6.6.1 極速分流。v6.6.2 修正購買視窗關閉未成交後，同一波補貨後面的大貨不再自動搶。v6.6 改純利潤導向：搶貨排序只看利潤，白名單只決定是否納入、不再凌駕利潤；查價未完成前不自動搶；補貨無法局部更新時改整頁重載後依利潤判斷。v6.2–6.5：停止後自動重試、帳號切換偵測、多分頁共用節流、疑似 RS Ban 自動停手。 |
| 議價自動填價 | NPC 商店議價頁自動填好出價（v1.22 背包滿、NP 不足、認不出的結果頁一律停在原頁，不自動回商店；戰報不再被下一件蓋掉；v1.21 加上共用搶貨戰報；v1.20 驗證頁不自動回商店；商店提示要商品圖完全相同才用；讀不到開價只預填、不自動送出；認不出的結果頁停在原頁給「回商店」按鈕；v1.19 送出後一律回商店；v1.18 讀價優先用商店原價；v1.17 畫面不再顯示原價與市價；v1.16 商店原價防呆與送出前終檢；v1.15 排除餘額行、無市價不自動送出；v1.14 讀不到開價時再用店主關鍵字與頭像附近文字備援）：v1.9 起直接填店主開的原價、不議價（原本是抹掉十位數跟個位數，87,333 → 87,300），不碰驗證；v1.2 載入就填；v1.3 按 Q 或 Enter 送出（頁面有驗證時不作用）；v1.4 填好價自動按 Haggle（預設開、可關，有驗證不按，3 分鐘最多 6 次）；v1.5 自動搶後議價結果出來自動點店主圖片回商店繼續搶；v1.6 送出等待縮短、顯示各段計時和店主回的話；v1.7 修正自動議價有時沒動作（等按鈕可按、上限改每件各自算、沒送出會寫原因） | 2026-12-30 | [haggle-prefill.user.js](https://daqingjuan.github.io/neopets/scripts/haggle-prefill.user.js) |
| 許願池小幫手 | 許願池自動填好捐 100 NP ＋ itemdb 市價最高（稀有度 90 以下）的願望，顯示今天第幾次（上限 7 次），送出由你按 | 2026-11-27 | [wishing-well-helper.user.js](https://daqingjuan.github.io/neopets/scripts/wishing-well-helper.user.js) |
| 變形大師解題 | Shapeshifter 自動算出整關解法、綠框標出下一步；可勾「自動連續破關」一路衝高分榜（自動模式有凍結風險）；1.1 改在背景計算不卡頁面；1.2 修大盤面（第 41 關）卡住；1.3 形狀多的關卡（第 43 關）解得出來；1.4 三、四種符號的關卡（第 46 關）快很多 | 2027-01-01 | [shapeshifter-solver.user.js](https://daqingjuan.github.io/neopets/scripts/shapeshifter-solver.user.js) |
| 商店自動定價 | 自己的商店頁一鍵定價：以 itemdb 市價為準，比市價低或高幾 NP／幾 %，可依種類（食品、服飾、書籍…）分開設；不查商店精靈（v1.2），比 itemdb 或原價低一半以上先擋下來，黃色列可按「精靈查 8 次」核對（v1.3）；進頁面自動幫沒標價的新商品填價（v1.4）；精靈查完可自己輸入價格填入（v1.5）；符石獨立成一類可單獨加價（v1.6）；按鈕字看不清楚修正（v1.6.1）；面板加上自行確認警語（v1.7.1）；拿掉精靈分級模式，原價跟 itemdb 差超過 20% 先不填、可查精靈確認（v1.8）；修正「target is not a function」錯誤（v1.8.1）；預設只填不送出；v1.9 每件商品旁可顯示 itemdb 價值標籤（市價、你標的價、差幾 %），查價失敗自動重試、不存壞快取；v1.9.1 標籤預設關閉（行情顯示交給「物品行情顯示」）；v1.9.2 價值標籤快取改 1 天 | 2026-12-03 | [shop-auto-pricer.user.js](https://daqingjuan.github.io/neopets/scripts/shop-auto-pricer.user.js) |
| 物品行情顯示 | 全站只要有物品圖片（背包、保險箱、各種商店、拍賣、交易站、索禮任務、閣樓…）就在圖片左上角顯示 itemdb 市價（萬／億格式，顏色同行情標籤），純顯示；查價失敗自動重試、不存壞快取，v1.3 起打開頁面先用上次的價格立刻顯示（存 7 天）、舊價格背景更新，已被其他腳本標價的物品自動讓開，另含快速存放（用名稱查）、交易站整批總價、拍賣場價差▲▼，可取代 Karla 價格顯示腳本 | 2026-12-03 | [item-price-display.user.js](https://daqingjuan.github.io/neopets/scripts/item-price-display.user.js) |
| 超神奇商店精靈 | 商店精靈多查幾輪，合併賣家依價格排序並標出相對低價（不自動購買） | 2026-11-15 | [super-shop-wizard.user.js](https://daqingjuan.github.io/neopets/scripts/super-shop-wizard.user.js) |
| 每日謎題自動答 | Community Central 每日謎題：自動讀 Jellyneo 答案、核對題目後選好送出 | 2026-11-15 | [daily-puzzle-autoanswer.user.js](https://daqingjuan.github.io/neopets/scripts/daily-puzzle-autoanswer.user.js) |
| 獎盃攻略 | 獎盃頁列出每個獎盃拿到沒、中文取得條件、去玩／高分榜／攻略連結 | 2026-11-13 | [trophy-guide.user.js](https://daqingjuan.github.io/neopets/scripts/trophy-guide.user.js) |
| 填字自動填 | 妖精填字遊戲一鍵填完：自動抓 Jellyneo 當天答案、核對字數後全部填入 | 2026-11-13 | [crossword-autofill.user.js](https://daqingjuan.github.io/neopets/scripts/crossword-autofill.user.js) |
| 金字塔自動玩 | Pyramids 紙牌自動玩，拿 Pyramid Bonus 獎盃（機器人行為，有凍結風險） | 2026-11-13 | [pyramids-autoplay.user.js](https://daqingjuan.github.io/neopets/scripts/pyramids-autoplay.user.js) |
| A Piece of Neopia 拼圖小幫手 | 週年慶滑塊拼圖自動解（3×3～5×5） | 2026-11-12 | [puzzle-helper.user.js](https://daqingjuan.github.io/neopets/scripts/puzzle-helper.user.js) |
| 黑帕奇拉霸自動玩 | Black Pawkeet Slots 自動轉（機器人行為，有凍結風險） | 2026-11-12 | [pawkeet-slots-autoplay.user.js](https://daqingjuan.github.io/neopets/scripts/pawkeet-slots-autoplay.user.js) |

## 別人做的

下載頁有連到各作者官方網址的推薦清單（NeoFoodClub、Search Helper、Karla 系列、Kiko Pop Fix 等），這裡不另外複製檔案。
