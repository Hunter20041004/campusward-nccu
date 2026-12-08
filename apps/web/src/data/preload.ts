// 課程資料提早下載：在 HTML 就宣告，瀏覽器和程式同時抓，不用等程式跑完才開始（慢速 4G 第一次打開差 5 秒）。
// 建置時由 vite.config.ts 呼叫；網址與預設學期必須和 catalog.ts 實際抓的一樣，否則白下載一次。
import { defaultTerm, type TermInfo } from './catalog.ts';

export interface PreloadTag {
  tag: 'link';
  /** as＝fetch、crossorigin：和之後的同站 fetch 同一種請求，瀏覽器才會沿用。 */
  attrs: { rel: 'preload'; href: string; as: 'fetch'; crossorigin: true };
  injectTo: 'head';
}

export function dataPreloadTags(terms: readonly TermInfo[], hasCorrections: (term: string) => boolean): PreloadTag[] {
  const term = defaultTerm(terms);
  const paths = ['/snapshots/index.json'];
  if (term) {
    paths.push(`/snapshots/${term}/courses.json`);
    if (hasCorrections(term)) paths.push(`/corrections/${term}.json`);
  }
  return paths.map((href) => ({ tag: 'link', attrs: { rel: 'preload', href, as: 'fetch', crossorigin: true }, injectTo: 'head' }));
}
