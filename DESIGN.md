---
name: Campusward
description: 給政大學生的選課季幫手：志願表是主角，小山陪你排志願，以柔浮雕、霧藍與米杏整理選課。
colors:
  base-100: "oklch(0.955 0 0)"
  base-200: "oklch(0.935 0 0)"
  base-300: "oklch(0.86 0 0)"
  base-content: "oklch(0.297 0 0)"
  primary: "oklch(0.626 0.072 263)"
  primary-content: "oklch(0.18 0.035 263)"
  mist-ink: "oklch(0.45 0.08 263)"
  apricot: "oklch(0.822 0.025 77)"
  mint-wash: "rgb(90 191 184 / 0.25)"
  coral-ink: "oklch(0.5 0.15 22)"
  coral-wash: "oklch(0.93 0.04 22)"
  neutral: "oklch(0.33 0.035 263)"
  neutral-content: "oklch(0.97 0.005 263)"
  well: "oklch(0.955 0 0)"
  field-border: "oklch(0.88 0 0)"
  course-mist: "oklch(0.626 0.072 263)"
  course-apricot: "oklch(0.822 0.025 77)"
  course-conflict: "oklch(0.92 0.04 22)"
typography:
  title:
    fontFamily: "Outfit, Noto Sans TC, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 700
  emphasis:
    fontFamily: "Outfit, Noto Sans TC, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 700
  body:
    fontFamily: "Outfit, Noto Sans TC, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    lineHeight: "1.5"
  label:
    fontFamily: "Outfit, Noto Sans TC, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.75rem"
    lineHeight: "1rem"
rounded:
  selector: "0.5rem"
  field: "0.625rem"
  box: "1rem"
  bubble: "14px"
  pill: "9999px"
spacing:
  gutter-mobile: "12px"
  gutter-desktop: "24px"
  column-gap: "16px"
  touch-target: "44px"
  header-height: "48px"
components:
  button-default:
    backgroundColor: "{colors.base-100}"
    textColor: "{colors.base-content}"
    rounded: "{rounded.pill}"
    height: "44px"
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-content}"
    rounded: "{rounded.pill}"
    height: "44px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.base-content}"
    rounded: "{rounded.pill}"
    height: "44px"
  button-selected:
    backgroundColor: "{colors.base-200}"
    textColor: "{colors.mist-ink}"
    rounded: "{rounded.pill}"
    height: "44px"
  card:
    backgroundColor: "{colors.base-100}"
    rounded: "{rounded.box}"
  input:
    backgroundColor: "{colors.base-100}"
    textColor: "{colors.base-content}"
    rounded: "{rounded.pill}"
    padding: "0 1rem"
  chip:
    backgroundColor: "{colors.mint-wash}"
    rounded: "{rounded.pill}"
    padding: "0 0.5rem"
  chip-warning:
    backgroundColor: "{colors.coral-wash}"
    textColor: "{colors.coral-ink}"
    rounded: "{rounded.pill}"
    padding: "0 0.55rem"
  chip-effort:
    backgroundColor: "{colors.apricot}"
    rounded: "{rounded.pill}"
    padding: "0 0.55rem"
  bubble-xiaoshan:
    backgroundColor: "{colors.base-100}"
    rounded: "{rounded.bubble}"
    padding: "10px 12px"
  bubble-student:
    backgroundColor: "{colors.base-200}"
    textColor: "{colors.mist-ink}"
    rounded: "{rounded.bubble}"
    padding: "10px 12px"
---
# Design System: Campusward

## Overview

**Creative North Star: "陪政大學生走完選課季"**

學生真正在做的是排志願、留備案、分一階二階登記、看結果再補洞，所以畫面以「志願表＋選課時程」為核心：打開就知道現在在選課季哪一步、該做什麼；每個時段看得到第一志願和備案；小山像坐在旁邊的助理，隨時接手判斷與整理。品牌留在霧藍、米杏、小山與政大節次裡，表面採柔浮雕，面板與按鈕凸起、輸入框與內嵌區凹陷，課塊是有內陰影的實心色塊。

**Key Characteristics:**
- 志願表持續可見：同一個時段疊放第一志願與備案，不把衝堂當錯誤
- 選課季時程在最上方，依日期決定「現在該做」的唯一主要動作
- 小山是看得到、會反應的助理，改課表的結果由它說明並附復原
- 淺灰柔浮雕材質，課塊是整塊霧藍／米杏、深字與內陰影
- 手機完整可用，正式登記提醒改用電腦

**現況與依據（2026-12-13）**：本文件是志願表改版的設計依據，產品與制度細節見 `docs/specs/2026-12-13-wishlist-redesign.md`，可點示意見 `proposal/wishlist-prototype.html`（本機）。正式站仍是舊版面（`a2920ac`），改版完成前兩者並存；新畫面一律照本文件。色值與陰影以 `apps/web/src/styles.css` 為準，數值照首次上線版（`3f94167`），12/13 核可的三處除外（加入鈕、小按鈕陰影減半、最小字 12px）。設計需求只用本文件與 impeccable 一份指引，審查意見與本文件衝突時以本文件為準。

## Colors

### Primary

- **霧藍 primary**：主要操作、目前階段、必修課塊；文字提示與連結用較深的 mist-ink

### Secondary

- **米杏 apricot**：選修與通識課塊；標籤裡代表「要多花心力」的事（英文授課、實習、週末會考、第一堂必到、不加簽、參訪）
- **薄荷 mint-wash**：好消息標籤（例如「沒有考試」）、文字選取反白；小山保留霧藍與薄荷
- **珊瑚 coral-ink／coral-wash**：只用在「修不了或白修」的事（登記不到、不計入畢業學分、衝堂、學分不足），以及錯誤與危險操作；考試比例等一般屬性不用珊瑚

### Neutral

- **base-200／base-100**：同系淺灰頁面與表面，base-300 是分隔線，base-content 是主要文字
- **well／field-border**：內嵌區凹陷底與輸入框淡框
- **neutral／neutral-content**：手機復原提示的深底與淺字
- 中性標籤（考試 90%、出席 20% 等）用 base-content 7% 的淡灰底

## Typography

字型 Outfit＋Noto Sans TC 隨站提供，不從外部載入。字級只用四級：

- **Label 12px（text-xs）**：教師、時間、學分、說明、標籤、時間軸時刻、「非政大官方服務」；全站最小字級
- **Body 14px（text-sm）**：面板內容、按鈕、清單、泡泡文字
- **Emphasis 16px（text-base）**：搜課課名、手機行程卡的課名與星期、小山名字、品牌名
- **Title 18px（text-lg）**：面板標題、「我的志願表」

不寫 `text-[13px]` 這類零碎值（`typeScale.test.ts` 會擋）；daisyUI 的 btn-xs 預設 11px，`styles.css` 統一拉到 12px。課號、節次、學分、志願序號用等寬數字。標題用字重、位置與標題後的霧藍短豎線建立層級。

## Layout

### 桌機（≥768px）

- 整頁固定一個視窗高、本身不捲：頂列 48px → 選課季時程列 → 主區撐滿剩下高度。主區最大寬度 1600px、左右留白 24px、欄距 16px，左右兩張卡等高、各自內捲；不得出現整頁捲動讓卡片塞進頂列底下
- 左卡：小山助理區 → 「我的志願表」標題與學分 → 課表格子 → 圖例；以 1280×800 首屏看得到課表第 1–8 節為驗收基準
- 右卡：頂端三個分頁「現在該做／找課／問小山」，下面是面板；面板底部操作列黏在面板底。點課表格子、課程卡、志願順序時，面板頂端出現「← 現在該做」返回，分頁只標自己那頁
- 「更多」在頂列：另一份志願表（含自動保存的上一版）、畢業還缺什麼、匯出與資料｜分隔線｜我的條件、小山金鑰設定；點外面或按 Esc 關閉

### 手機（<768px）

- 頂列：小山圖、Campusward、學期、「非政大官方服務」、「更多」；不得造成橫向捲動
- 時程列可橫滑，右緣淡出提示還有內容，切換時把目前階段捲到中間
- 底列四格「該做・志願表・小山・找課」，小山在中間凸出底列
- 志願表改成依星期的清單：每項有 4px 圓頭左色條（必修霧藍、其他米杏）、課名、節次與時間（固定右上）、狀態標籤、「備案：…」一行；實習時段也列出（斜紋底）
- 和小山的對話與輸入框放在同一個面板；手機文案不得說「右邊」「左邊」
- 復原提示在底列上方、左右各留 12px

## Elevation & Depth

面板與按鈕凸起、輸入框與內嵌區凹陷，按下按鈕時轉為凹陷；課塊用多層內陰影呈現厚度。

- `styles.css` 的 relief、well、raised、crater、tab-selected、course-* 定義材質，數值與 `3f94167` 相同，只多了按下凹陷生效與輸入提示字對比兩處
- 小按鈕（btn-sm、btn-xs、btn-circle、btn-square）凸起陰影減半：`-2.5px -2.5px 7.5px rgb(252 252 252), 3px 3px 9px -7px rgb(135 135 135 / 0.3), 3.5px 3px 3.5px -3px rgb(0 0 0 / 0.08)`；大面板、輸入框、課塊與一般按鈕維持原值
- **選取狀態一律凹陷**：淡灰底、mist-ink 字、只有向內陰影（`inset 2px 3px 6px -1px rgb(0 0 0 / 0.22), inset -3px -3px 6px -2px #fff`），不用更白更凸的樣子表示選中
- **泡泡**：小山的回覆凸起（raised），學生自己的訊息凹陷（well、mist-ink 字）
- 停用按鈕拿掉陰影、文字用 base-content 60%，不靠整體透明度

## Shapes

圓角沿用 selector、field、box；按鈕、單行輸入、標籤是膠囊；泡泡 14px，靠說話者那一角 4px；多行輸入為 box，對話框 1.5rem。

## Components

### 選課季時程列

- 一條膠囊列：已過的階段前加勾（文字 base-content 72%）、目前階段霧藍底、之後的階段一般字；階段之間用 lucide ChevronRight（base-content 55%）
- 階段：課程上線、一階、一階結果、二階、結果、加退選；日期來自官方日程資料檔，桌機右側寫「今天：○/○」
- 切換階段時收起復原提示，小山泡泡回到招呼語

### 小山助理

- **存在感**：桌機小山在左卡最上方的助理區，約 88px 寬，用正式站的動畫引擎（`apps/web/src/buddy/xiaoshan.ts`）。一個畫面最多一隻在動；右欄「問小山」的頭像是靜態的
- **助理區結構**：小山（跨兩列）＋對話泡泡（第一列，尖角朝小山）＋輸入框與「交給小山」（第二列）
- **反應**：閒著時輕晃、眨眼、眼睛跟著游標；輸入框聚焦時專心聽、每打一字輕縮一下；送出後換思考表情、泡泡出現三個跳動的點、輸入框清空；回覆時說話；套用後開心跳一下並看向被改的格子，那格閃 1.6 秒霧藍外框
- **由它說結果**：桌機上改課表後的提示（例如「已移出○○」）由小山在泡泡裡說並附「復原」，不另跳深色提示條蓋住課表
- **問小山面板**：頭像＋名字＋狀態（示範模式／正在整理）；對話紀錄保留，套用後不消失；建議以條列呈現，套用前先在課表上標「小山建議」
- 系統「減少動態」或使用者讓小山安靜時完全靜止，打字點點與閃框也停用
- 動作要符合物理：跳之前先蹲、落地壓扁、轉頭先動眼睛再帶身體；幅度隨尺寸放大，閒置晃動保持細微

### 課表課塊

- 整塊霧藍（必修）／米杏（其他）實心底、深字與內陰影；內容從頂端對齊：課名（一般一行，佔三節以上可兩行，超出用省略號）→ 狀態標籤 → 備案一行（「② 近代台灣人物」「另一班・備案」）
- 只標跟目前階段有關的狀態：不用登記、待確認、選上（薄荷）、遞補中與沒上（珊瑚淡底）、英文班、已分到另一班；一階／二階寫在格子詳情與清單裡，不在每塊都標
- 實習等額外時段用同色斜紋塊，不靠透明度
- 被點開的格子加 2px mist-ink 外框；小山建議會變動的格子用霧藍虛線外框
- 不是備案的衝堂用淡珊瑚底加珊瑚內框，並寫出原因

### 現在該做

- 先列要注意的事（珊瑚圖示），再列提醒（霧藍 info），沒問題的收成一行「其他 N 項沒問題」可展開
- 「在學校選課系統要做的事」放在可展開區塊，登記與加退選階段預設展開
- 模擬結果一律寫成「如果每門都有位子，你會拿到 N 學分」，不寫成機率

### 清單（志願順序、登記清單、格子詳情）

- 每列是凸起小卡：左欄固定寬（序號 40px、名次 24px）、中間課名加 12px 說明、右側操作；操作鈕至少 44px
- 登記清單的志願序號用 16px 等寬霧藍字，代碼放右側 12px

### 結果標記

- 每門一列：課名加時段、英文班、待確認說明；右側一組二選一切換（選上／沒上，或選上／遞補中），選中的那格凹陷，不另寫一段狀態文字

### 課程卡與搜課結果

- 搜課列表沿用現行規則：桌機同名多班折疊、純課號搜尋不折疊、排得進去與衝堂的課分組；手機每班一列、不折疊同名課，課名下放教師、時間、學分
- 標籤依顏色分級排序：珊瑚、米杏、薄荷、中性；搜課結果每門最多 3 個，其餘收成「+N」，課程卡全列
- 資格限制（登記不到）只出現在一個凹陷框，不再重複成標籤
- AI 整理放凹陷區，下方 12px 寫「AI 依課綱整理，以課綱為準」
- 同課多班用兩欄比較表（這班／另一班），只列有差別的欄位
- 外部連結（課綱、剩餘名額、Dcard 心得）做成 44px 高的凸起膠囊
- 空狀態寫出目前生效的條件，給「清除條件」與「讓小山幫我找」兩個出口

### Buttons

預設淺灰凸起、無邊框、700 字重，主要操作霧藍底深字；搜課與候選的「加入」平常是一般凸起按鈕，滑過或鍵盤聚焦才換霧藍（觸控不套滑過）；輕按鈕透明底、滑過才出淡底；危險按鈕淺灰底珊瑚字；鍵盤焦點為 mist-ink 外框。所有可點元素（含連結、選單項）至少 44px 高。

### Inputs / Fields

輸入框與選單淺灰凹陷、淡框、膠囊圓角；多行輸入圓角矩形；焦點加霧藍外框；提示字用深灰藍維持對比；選單右側保留箭頭空間。

### 圖示

一律用 lucide（與正式站相同），不用 ✓ ! ↶ ▦ ⌕ ▾ → 這類文字符號代替；清單裡的狀態圖示放在固定 20px 寬的欄位，讓文字起點對齊。

## Do's and Don'ts

### Do:
- Do：沿用 CSS 的實際色值與首次上線版的柔浮雕陰影
- Do：把同時段的多門課當成第一志願與備案呈現，說清楚「前面的沒上才輪到它」
- Do：讓小山看得到、會反應，改課表的結果由它說明並附復原
- Do：珊瑚只留給修不了或白修的事，衝堂同時用文字說明
- Do：每次改版在 1280×800、1366×768、375×812 實際看畫面並量觸控與字級

### Don't:
- Don’t：把材質改成扁平白卡、細邊微影，或擅自減輕原版陰影
- Don’t：讓整頁捲動、讓卡片塞進頂列底下，或讓手機出現橫向捲動
- Don’t：同一畫面放兩隻同時在動的小山，或讓小山的動作違反物理（瞬移、沒有預備就跳）
- Don’t：用文字符號當圖示、用 13px 這類級距外的字級、做出小於 44px 的可點元素
- Don’t：在介面上寫內部引用（「說明 p.9」「依 Q&A 推論」），來源改成可點的依據連結
- Don’t：寫選上機率、熱門程度或沒有出處的數字
- Don’t：暗示政大官方合作或授權，或從外部 CDN 載入字型
