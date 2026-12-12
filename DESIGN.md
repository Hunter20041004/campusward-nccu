---
name: Campusward
description: 給政大學生的排課筆記本，課表是主角，以霧面柔浮雕、霧藍與米杏整理選課。
colors:
  base-100: "oklch(0.955 0 0)"
  base-200: "oklch(0.935 0 0)"
  base-300: "oklch(0.86 0 0)"
  base-content: "oklch(0.26 0.01 260)"
  primary: "oklch(0.626 0.072 263)"
  primary-content: "oklch(0.18 0.035 263)"
  mist-ink: "oklch(0.45 0.08 263)"
  apricot: "oklch(0.822 0.025 77)"
  mint-wash: "oklch(0.945 0.022 185)"
  coral-ink: "oklch(0.50 0.15 22)"
  neutral: "oklch(0.28 0.03 263)"
  neutral-content: "oklch(0.98 0.004 263)"
  well: "oklch(0.955 0 0)"
  surface-border: "rgb(255 255 255 / 0.55)"
  field-border: "oklch(0.86 0.008 260)"
  selected: "oklch(0.945 0.024 263)"
  course-mist: "oklch(0.84 0.04 263)"
  course-apricot: "oklch(0.89 0.028 77)"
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

安靜、清楚、可信，學生反覆搜課、試排、比較時，先看得懂目前課表、問題與下一步；品牌留在霧藍、米杏、小山與政大節次裡，表面採霧面柔浮雕，凸起按鈕與凹陷輸入框建立觸感，大面積陰影收斂，讓內容保持清楚。

**Key Characteristics:**
- 課表持續可見，右欄切換工具與小山工作區
- 霧面淺灰與柔浮雕材質，課塊保留深字、左色條與輕內陰影
- 手機保留底部分頁與常駐小山，完整操作不依賴桌機

色值與樣式以 `apps/web/src/styles.css`、元件實作為準，本檔記錄 2026-12-12 已核可的現行系統；無障礙與首屏空間須以實測驗收，不把設計目標寫成通過紀錄。

## Colors

### Primary

- **霧藍 primary**：主要操作與已選狀態，文字提示用較深的 mist-ink

### Secondary

- **米杏 apricot**：選修、通識與非錯誤提醒的暖色底
- **薄荷 mint-wash**：屬性膠囊與文字選取反白，小山保留霧藍與薄荷
- **珊瑚 coral-ink**：衝堂、錯誤與危險操作的文字，衝堂課塊用 course-conflict 淡底

### Neutral

- **base-200／base-100**：同系霧面淺灰頁面與表面，base-300 是分隔線，base-content 是主要文字
- **well／surface-border／field-border**：內嵌區淡底、卡片細邊與輸入框邊界
- **neutral／neutral-content**：復原提示的深底與淺字

## Typography

字型 Outfit＋Noto Sans TC 隨站提供，後接系統無襯線字型，不從外部載入；面板內文以 body 為主，標題用字重與位置建立層級，不加裝飾豎線。

- **Title**：桌機面板標題，部分小山標題與品牌在較寬畫面使用較大字級
- **Body**：面板內容與按鈕，搜課課名另用 0.9375rem 粗體
- **Label**：教師、時間、學分與說明，工具列中文標籤用 11px
- 課號、節次、學分用等寬數字，詳情保留完整課名與欄位

## Layout

- 桌機（≥768px）最大寬度 1600px、左右留白 24px、欄距 16px；768–1023px 為兩個等寬內容欄加 4.5rem 工具列，≥1024px 內容欄比例為 1.55:1
- 頂列高 48px，兩張工作卡黏在 top 4rem，高度為 `calc(100dvh - 4.5rem)`，各自內捲；以 1280×800 首屏看得到課表第 1–8 節為驗收基準，桌機系級設定收成按鈕，幫我排滿與標記選課結果採輕按鈕
- 左欄固定課表、方案與提醒，右欄預設搜課，可切換候選、條件、匯出與資料、畢業缺口或小山；工具保持掛載，切換保留狀態
- 桌機搜課採 2–3 列重點：課名與操作、教師／時間／學分等摘要，有類型或限制時另列；同名多班折疊，純課號搜尋不折疊，排得進去與衝堂課各自分組，保留衝堂分區
- 手機（<768px）底列為課表、搜課、小山、更多，小山常駐凸出底列，對話由底部滑出；搜課維持每班一列、不折疊同名課，課名下放教師／時間／學分等重點，課號與收藏在展開詳情後顯示
- 手機課表保留行程／方格切換與搜課頁迷你週條，系級與方案工具收進「排課工具」面板，方格只在自己的容器內橫捲
- 首次進站直接使用空課表，提供「設系級排必修」「問小山・玩示範」「直接搜課」三個起點，也可點空格找課，頂列「?」保留完整教學與圖例

## Elevation & Depth

面板與按鈕採同系霧面淺灰，左上高光、右下柔影形成凸起，輸入框與內嵌區採凹陷陰影；課塊用較輕的內陰影恢復厚度，避免原版大面板陰影過重，手機原有攤平容器與每班一列保留。

- `styles.css` 的 `--shadow-material-surface`、`raised`、`inset`、`course` 集中定義四種材質，完整值同步於 `.impeccable/design.json`
- 復原提示使用深底淺字，桌機對齊左欄、手機在底列上方，手機小山、課卡、更多或排課工具面板開啟時暫藏，避免擋住操作

## Shapes

圓角沿用 selector、field、box，按鈕與單行輸入預設膠囊；有指定圓角的工具鈕與卡片保留各自造型，多行輸入為 box，對話框另用 1.5rem。

## Components

### Buttons

預設霧面淺灰凸起與 600 字重，主要操作霧藍底深字，輕按鈕透明底、滑過才出淡底；危險按鈕維持淺灰底與珊瑚文字，停用降低透明度，鍵盤焦點為 mist-ink 外框。

### Cards / Containers

主卡採霧面淺灰、柔和高光與圓角，內嵌區以輕凹陷陰影區分；區塊標題以圖示與字重辨識，桌機標題列用橫向分隔，不用左側豎線。

### Inputs / Fields

輸入框與選單採霧面淺灰凹陷、淡框與膠囊圓角，多行輸入為圓角矩形，焦點保留凹陷陰影並加霧藍外框，提示字使用深灰藍維持對比，選單右側保留箭頭空間。

### Chips

屬性標籤用薄荷淡底、深青灰字與細框；搜尋條件按鈕的選取態用 selected 淡藍底與 mist-ink，兩者用途不同。

### Navigation

桌機工具列每顆都有圖示與中文標籤，頂端小山切換右欄工作區，不浮在課表或搜尋結果上；手機底列與小山滑出面板保持常駐入口，收起面板後回到原頁。

### 課表與搜課

課塊採霧藍／米杏／珊瑚底、深色字與 3.5px 左色條，以輕內陰影呈現厚度；桌機搜課卡保留左側 4px 色條，衝堂改珊瑚虛線並寫出衝堂課名，手機搜課列不加左色條。

### 小山

霧藍雙峰、兩隻眼睛與山腳薄荷水珠沿用共用圖像；左上品牌以 32px 靜態裝飾呈現，不接互動反應，面板與工具列的小山依操作反應，系統「減少動態」或「讓小山安靜」時停止動態。

小山工作區保留模式切換、今日重點、示範、對話與輸入框；霧面淺灰、凹陷輸入與柔和凸起回覆，陰影保持克制，手機滑出為 220ms，減少動態時停用。

## Do's and Don'ts

### Do:
- Do：沿用 CSS 的實際色值、霧面柔浮雕與克制陰影
- Do：衝堂同時用文字與珊瑚提示，操作保留明確焦點與至少 44px 觸控目標
- Do：桌機小山留在右欄，復原條對齊左欄；手機面板開啟時讓開操作區

### Don't:
- Don’t：把霧面材質改成扁平白卡，或加回原版過重的大面板與果凍陰影
- Don’t：加回標題豎線、桌機可拖曳浮球或強制首次導覽
- Don’t：把手機搜課改成同名課折疊，或移除右側工具列的中文標籤
- Don’t：暗示政大官方合作或授權，或從外部 CDN 載入字型
