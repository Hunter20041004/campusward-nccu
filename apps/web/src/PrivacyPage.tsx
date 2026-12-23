import { useLayoutEffect, type ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import { OrbMark } from './components/OrbMark.tsx';

const SYLLABUS_REMOVAL_URL = 'https://github.com/Hunter20041004/campusward-nccu/issues/new?template=syllabus-removal.yml';

const SECTIONS: { id?: string; title: string; items: { key: string; content: ReactNode }[] }[] = [
  {
    title: '留在你的瀏覽器',
    items: [
      { key: 'local-only', content: '課表、備案、候選清單、偏好、身分與資格條件，都只存在這台裝置的瀏覽器裡。Campusward 沒有帳號，也沒有伺服器保存你的資料。' },
      { key: 'student-record', content: '匯入的全人系統檔案只讀學籍、修課紀錄與學校的畢業審查；原始檔讀完就丟，分數不保存（只留通過、未通過或停修），姓名、學號、聯絡資料都不讀。整理後的資料存在這台瀏覽器，讓條件、重修提醒、搜課「已修過」與畢業缺口共用；不送給 AI、不放進匯出檔，按「清除修課資料」或「清除本機資料」就刪除。' },
      { key: 'buddy', content: '小山的小設定（「讓小山安靜」、哪一組衝堂提醒已經關掉）也只存在這台裝置，按「清除本機資料」時一併重設。' },
      { key: 'export-clear', content: '可以隨時匯出成檔案，或在「匯出與資料」按「清除本機資料」全部刪除（包含保留的備份）。' },
      { key: 'shared-computer', content: '用共用電腦或別人的電腦時，同一個瀏覽器的其他使用者看得到這些資料；用完請清除本機資料。' },
    ],
  },
  {
    title: '政大課程資料（es.nccu.edu.tw）',
    items: [
      { key: 'snapshot', content: '課程資料是事先從政大公開課程查詢（es.nccu.edu.tw）整理好、放在本站的檔案；瀏覽時不會把你的任何資料送到政大。' },
      { key: 'live-check', content: '在課程詳情按「向官方確認最新資料」時，只會把那一門課的學期與課號送到政大的公開課程查詢（es.nccu.edu.tw），不含你的其他資料。' },
      { key: 'nccu-links', content: '點擊官方課綱、餘額查詢或教師資訊時，會開新分頁連到政大官方網頁（newdoc.nccu.edu.tw、selectcourse.nccu.edu.tw、sgnweb.nccu.edu.tw），不含你的其他資料。' },
    ],
  },
  {
    title: '課綱資料與移除申請',
    items: [
      { key: 'syllabus-corpus', content: '課綱全文索引整理自政大公開課綱頁面（newdoc.nccu.edu.tw），建置時會移除聯絡電話、電子信箱、助教姓名與課程空間加入碼等個人或門禁資訊，僅供本機檢索並附官方課綱連結。' },
      {
        key: 'syllabus-removal',
        content: (
          <>
            授課教師或學校單位如需申請從本站索引移除特定課程課綱，請透過{' '}
            <a
              href={SYLLABUS_REMOVAL_URL}
              target="_blank"
              rel="noreferrer noopener"
              className="font-medium text-mist-ink underline underline-offset-4"
            >
              課綱移除申請表單（GitHub Issues）
            </a>
            {' '}提交，收到後會儘速處理。
          </>
        ),
      },
    ],
  },
  {
    title: '心得搜尋（www.dcard.tw、www.google.com）',
    items: [
      { key: 'review-links', content: '在課程詳情按「在 Dcard 搜尋心得」或「Google 搜尋」時，會開新分頁，並把這門課的課名與教師名字放進搜尋網址送到那個網站；不含你的其他資料。之後在那個網站上的事，依該網站的隱私政策。' },
      { key: 'review-no-scrape', content: '本站不會先去抓取、也不保存搜尋結果；不按就不會送出。' },
    ],
  },
  {
    title: '用 AI 時送到哪裡（Google、Anthropic 或 OpenAI）',
    items: [
      { key: 'ai-send', content: '只有在你使用 AI 功能時，才會用你自己的金鑰，把你輸入的需求與必要的課程資料送出去。只送給發這把金鑰的公司：Gemini 金鑰送到 Google（generativelanguage.googleapis.com）、Claude 金鑰送到 Anthropic（api.anthropic.com）、GPT 金鑰送到 OpenAI（api.openai.com）。' },
      { key: 'screenshot', content: '截圖匯入會把你選的圖片送給同一家公司辨識；送出前請先裁掉姓名、學號等個資。' },
      { key: 'ai-excluded', content: '修課紀錄與成績不會送給 AI，身分與資格條件也不會。金鑰預設只存在記憶體，重新整理就會消失；勾選「這個分頁記住金鑰」才會存到這個分頁的 sessionStorage，關掉分頁就清除。' },
      { key: 'age-gate', content: '第一次使用 AI 前，會請你確認已年滿 18 歲並讀過那家公司的條款；換成別家的金鑰會再確認一次。沒有確認就不會送出任何 AI 請求。' },
      { key: 'free-tier', content: 'Gemini API 條款要求使用者年滿 18 歲；免費額度的內容可能用於改進 Google 產品並可能由人工審閱，請不要送出敏感或個人資料。' },
    ],
  },
  {
    id: 'gemini',
    title: 'Gemini 金鑰怎麼申請',
    items: [
      { key: 'gemini-create', content: '用 Google 帳號登入 Google AI Studio（aistudio.google.com），在「API keys」建立金鑰，複製後貼到 Campusward 的小山。不需要付費也能用免費額度。' },
      { key: 'gemini-safety', content: '金鑰等同你的帳號額度，不要貼到別的網站或傳給別人；不用時可在小山按「移除金鑰」，或到 AI Studio 刪除金鑰。' },
      { key: 'gemini-terms', content: 'Gemini API 附加條款（2026-03-23 生效）要求使用者年滿 18 歲，不得用在主要給未滿 18 歲的人使用的服務，並把 API 定位為專業或商業用途、不是一般消費者使用（原文：「not for consumer use」）。Campusward 只能請你自行確認，無法替你符合這條；使用前請自己讀過條款。' },
      { key: 'gemini-free', content: '免費額度送出的內容可能被 Google 用來改進產品，也可能由人工審閱；請不要在需求裡寫入姓名、學號、成績等個人資料。' },
    ],
  },
  {
    id: 'paid-keys',
    title: 'Claude 和 GPT 金鑰（要另外付費）',
    items: [
      { key: 'paid-cost', content: '這兩家沒有免費額度，每次使用都從你自己的帳號扣款。Campusward 用的是兩家最便宜的模型，估計問一次不到 1 元台幣，實際以他們的帳單為準。' },
      { key: 'paid-subscription', content: 'ChatGPT Plus、Claude Pro 這類聊天訂閱和 API 金鑰分開計費，不能互相代替。沒有金鑰的話，用免費的 Gemini 就好。' },
      { key: 'paid-limit', content: '貼上之前，先到 Claude Console 或 OpenAI Platform 設每月花費上限，並另外建立一把只給 Campusward 用的金鑰。不用時按「移除金鑰」，也可以到那邊把金鑰刪掉。' },
      { key: 'paid-browser', content: '金鑰會直接從你的瀏覽器送到那家公司，不經過 Campusward。OpenAI 官方不建議把金鑰放在瀏覽器裡使用，因為外流會被盜刷；在別人的電腦上不要貼。' },
      { key: 'paid-terms', content: 'Anthropic 的商業條款寫明 API 不供一般消費者使用，OpenAI 的服務條款則是給企業和開發者的。能不能用你的帳號這樣使用，請自己讀過條款再決定；不確定就用免費的 Gemini 或不用 AI 的功能。' },
      { key: 'paid-data', content: '兩家都說明，用 API 金鑰送出的內容預設不會拿來訓練模型，但可能為了防止濫用保留一段時間。Campusward 另外要求 OpenAI 不要把問答存在你的帳號裡。' },
    ],
  },
  {
    title: '不做的事',
    items: [
      { key: 'no-tracking', content: '不載入外部字型或流量分析，不使用追蹤 Cookie。' },
      { key: 'cloudflare', content: '正式上線後網站會放在 Cloudflare 上；和任何網站一樣，託管業者看得到一般連線資訊（例如 IP 位址），本站不另外收集。' },
      { key: 'unofficial', content: 'Campusward 不是政大官方服務，選課結果以學校選課系統為準。' },
    ],
  },
];

export function PrivacyPage() {
  // 這一頁是程式畫出來的，瀏覽器找 #段落 時內容還沒出現，要自己捲過去。
  useLayoutEffect(() => {
    const id = window.location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView();
  }, []);
  return (
    <div className="min-h-dvh">
      <header className="bg-base-100">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <a href="/" className="inline-flex min-h-11 items-center gap-2 rounded-field text-sm font-medium text-mist-ink">
            <ArrowLeft className="size-4" aria-hidden="true" />回到排課
          </a>
          <span className="ml-auto flex items-center gap-2 font-semibold"><OrbMark size={24} />Campusward</span>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-8">
        <h1 className="text-2xl font-semibold">隱私說明</h1>
        <p className="mt-2 max-w-[65ch] text-base-content/85">哪些資料留在你的裝置、哪些會送出去，以及送到哪裡。</p>
        <ul aria-label="重點" className="well mt-4 max-w-[65ch] list-disc space-y-1 rounded-2xl py-3 pr-4 pl-8 font-medium leading-relaxed">
          <li>課表和設定只存在你這台裝置的瀏覽器。</li>
          <li>用小山（AI）時，你打的字和需要的課程資料會送到發金鑰給你的公司（Google、Anthropic 或 OpenAI）。</li>
          <li>本站不收集你的資料，也沒有流量追蹤。</li>
        </ul>
        {SECTIONS.map((section) => (
          <section key={section.title} id={section.id} className="mt-8 scroll-mt-4">
            <h2 className="text-lg font-semibold">{section.title}</h2>
            <ul className="mt-2 max-w-[65ch] list-disc space-y-1.5 pl-5 leading-relaxed">
              {section.items.map(({ key, content }) => <li key={key}>{content}</li>)}
            </ul>
          </section>
        ))}
      </main>
    </div>
  );
}
