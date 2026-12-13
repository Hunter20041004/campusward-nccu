---
name: Campusward
description: 給政大學生的排課筆記本，課表是主角，以柔浮雕、霧藍與米杏整理選課。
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
    fontSize: "1rem"
    fontWeight: 700
  body:
    fontFamily: "Outfit, Noto Sans TC, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    lineHeight: "1.25rem"
  label:
    fontFamily: "Outfit, Noto Sans TC, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.75rem"
    lineHeight: "1rem"
rounded:
  selector: "0.5rem"
  field: "0.625rem"
  box: "1rem"
  pill: "9999px"
spacing:
  gutter-mobile: "12px"
  gutter-desktop: "24px"
  column-gap: "16px"
  touch-target: "44px"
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
  tool-selected:
    backgroundColor: "{colors.selected}"
    textColor: "{colors.mist-ink}"
    rounded: "{rounded.box}"
    width: "64px"
---
# Design System: Campusward

## Overview

**Creative North Star: "給政大學生的排課筆記本"**

安靜、清楚、可信，學生反覆搜課、試排、比較時，先看得懂目前課表、問題與下一步；品牌留在霧藍、米杏、小山與政大節次裡，表面採柔浮雕，面板與按鈕凸起、輸入框與內嵌區凹陷，課塊是有內陰影的實心色塊。

**Key Characteristics:**
- 課表持續可見，右欄切換工具與小山工作區
- 淺灰柔浮雕材質，課塊是整塊霧藍／米杏、深字與內陰影
- 手機保留底部分頁與常駐小山，完整操作不依賴桌機

色值與樣式以 `apps/web/src/styles.css`、元件實作為準；2026-12-13 起外觀數值照首次上線版（`3f94167`），版面與操作沿用 12/12 重構，無障礙與首屏空間須以實測驗收，不把設計目標寫成通過紀錄。

## Colors

### Primary

- **霧藍 primary**：主要操作與已選狀態，文字提示用較深的 mist-ink

### Secondary

- **米杏 apricot**：選修、通識與非錯誤提醒的暖色底
- **薄荷 mint-wash**：屬性膠囊與文字選取反白，小山保留霧藍與薄荷
- **珊瑚 coral-ink**：衝堂、錯誤與危險操作的文字，衝堂課塊用 course-conflict 淡底加珊瑚內框

### Neutral

- **base-200／base-100**：同系淺灰頁面與表面，base-300 是分隔線，base-content 是主要文字
- **well／field-border**：內嵌區凹陷底與輸入框淡框
- **neutral／neutral-content**：復原提示的深底與淺字

## Typography

字型 Outfit＋Noto Sans TC 隨站提供，後接系統無襯線字型，不從外部載入；面板內文以 body 為主，標題用字重、位置與標題後的霧藍短豎線建立層級。

- **Title**：桌機面板標題，部分小山標題與品牌在較寬畫面使用較大字級
- **Body**：面板內容與按鈕，搜課課名與手機行程卡的星期、課名用 16px（text-base）粗體，手機頂列「排課工具」用 18px（text-lg）
- **Label**：教師、時間、學分與說明用 12px（text-xs），也是全站最小字級：工具列中文標籤、課表時間軸時刻、搜課週條星期、候選數字徽章與「非政大官方服務」都用 12px
- 字級只用 Tailwind 級距（text-xs／sm／base／lg…），不寫 `text-[11px]` 這類零碎值，`typeScale.test.ts` 會擋（2026-12-13）；daisyUI 的 btn-xs 預設 11px，`styles.css` 統一拉到 12px（2026-12-13）
- 課號、節次、學分用等寬數字，詳情保留完整課名與欄位

## Layout

- 桌機（≥768px）最大寬度 1600px、左右留白 24px、欄距 16px；768–1023px 為兩個等寬內容欄加 4.5rem 工具列，≥1024px 內容欄比例為 1.55:1
- 頂列高 48px，兩張工作卡黏在 top 4rem，高度為 `calc(100dvh - 4.5rem)`，各自內捲；以 1280×800 首屏看得到課表第 1–8 節為驗收基準，桌機系級設定收成按鈕，幫我排滿與標記選課結果採輕按鈕
- 左欄固定課表、方案與提醒，右欄預設搜課，可切換候選、條件、匯出與資料、畢業缺口或小山；工具保持掛載，切換保留狀態
- 桌機搜課採 2–3 列重點：課名與操作、教師／時間／學分等摘要，有類型或限制時另列；同名多班折疊，純課號搜尋不折疊，排得進去與衝堂課各自分組，保留衝堂分區
- 手機（<768px）底列為課表、搜課、小山、更多，小山常駐凸出底列，對話由底部滑出；搜課維持每班一列、不折疊同名課，課名下放教師／時間／學分等重點，課號與收藏在展開詳情後顯示
- 手機課表保留行程／方格切換與搜課頁迷你週條，系級與方案工具收進「排課工具」面板，方格只在自己的容器內橫捲
- 首次進站直接使用空課表：手機提供「設系級排必修」「問小山・玩示範」「直接搜課」三個起點；桌機的系級鈕、右側小山與搜課框已在畫面上，只留一行提示「在右邊搜課，或點空格找課」（2026-12-13）；頂列「?」保留完整教學與圖例

## Elevation & Depth

面板與按鈕採同系淺灰，左上白色高光、右下陰影形成凸起，輸入框與內嵌區採凹陷陰影，按下按鈕時轉為凹陷；課塊用多層內陰影呈現厚度，數值照首次上線版，手機原有攤平容器與每班一列保留。

- `styles.css` 的 relief、well、raised、crater、tab-selected、course-* 工具類別定義材質，數值與 `3f94167` 相同，只多了按下凹陷生效與輸入提示字對比兩處
- 小按鈕（btn-sm、btn-xs、btn-circle、btn-square，含搜課條件膠囊與圓形加入鈕）的凸起陰影減半：`-2.5px -2.5px 7.5px rgb(252 252 252), 3px 3px 9px -7px rgb(135 135 135 / 0.3), 3.5px 3px 3.5px -3px rgb(0 0 0 / 0.08)`，顏色與光線方向不變，按下時的凹陷和一般按鈕相同；大面板、輸入框、課塊與一般按鈕維持原值（2026-12-13）
- 復原提示使用深底淺字，桌機對齊左欄、手機在底列上方，手機小山、課卡、更多或排課工具面板開啟時暫藏，避免擋住操作

## Shapes

圓角沿用 selector、field、box，按鈕與單行輸入預設膠囊；有指定圓角的工具鈕與卡片保留各自造型，多行輸入為 box，對話框另用 1.5rem。

## Components

### Buttons

預設淺灰凸起、無邊框與 700 字重，主要操作霧藍底深字；搜課結果的「加入」平常是一般凸起按鈕，有滑鼠時滑過或鍵盤聚焦才換霧藍（btn-add，觸控不套滑過），衝堂的加入鈕不換色、＋號用珊瑚色（2026-12-13）；選取態用內陰影凹陷，輕按鈕透明底、滑過才出淡底；危險按鈕淺灰底珊瑚字，停用降低透明度，鍵盤焦點為 mist-ink 外框。

### Cards / Containers

主卡採淺灰凸起與圓角，內嵌區以凹陷陰影區分，小卡與回覆泡泡凸起；區塊標題為圖示＋字＋霧藍短豎線，不加橫向分隔線。

### Inputs / Fields

輸入框與選單採淺灰凹陷、淡框與膠囊圓角，多行輸入為圓角矩形，焦點加霧藍外框，提示字使用深灰藍維持對比，選單右側保留箭頭空間。

### Chips

屬性標籤用半透明薄荷底、灰字與小陰影（搜課列內不加陰影）；條件按鈕的選取態用凹陷內陰影與 mist-ink 字。

### Navigation

桌機工具列每顆都有圖示與中文標籤，頂端小山切換右欄工作區，不浮在課表或搜尋結果上；手機底列與小山滑出面板保持常駐入口，收起面板後回到原頁。

### 課表與搜課

課塊是整塊霧藍（必修）／米杏（其他）實心底、深色字與內陰影，衝堂為淡珊瑚底加珊瑚內框；手機行程卡為淺底加 4px 霧藍左條；桌機搜課列以 4px 左色條加分隔線、不做獨立白卡，衝堂改珊瑚虛線並寫出衝堂課名，手機搜課列不加左色條。

### 小山

霧藍雙峰、兩隻眼睛與山腳薄荷水珠沿用共用圖像；左上品牌以 32px 靜態裝飾呈現，不接互動反應，面板與工具列的小山依操作反應，系統「減少動態」或「讓小山安靜」時停止動態。

小山工作區保留模式切換、今日重點、示範、對話與輸入框；今日重點用雙圈底紋，回覆泡泡凸起、使用者訊息凹陷，手機滑出為 220ms，減少動態時停用。

## Do's and Don'ts

### Do:
- Do：沿用 CSS 的實際色值與首次上線版的柔浮雕陰影
- Do：衝堂同時用文字與珊瑚提示，操作保留明確焦點與至少 44px 觸控目標
- Do：桌機小山留在右欄，復原條對齊左欄；手機面板開啟時讓開操作區

### Don't:
- Don’t：把材質改成扁平白卡、細邊微影，或擅自減輕原版陰影
- Don’t：加回桌機可拖曳浮球或強制首次導覽
- Don’t：把手機搜課改成同名課折疊，或移除右側工具列的中文標籤
- Don’t：暗示政大官方合作或授權，或從外部 CDN 載入字型
