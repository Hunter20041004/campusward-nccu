import { describe, expect, test } from 'vitest';
import { dataPreloadTags } from './preload.ts';

const info = (term: string) => ({ term, count: 1, fetchedAt: '2026-10-28T00:00:00.000Z' });
const hrefs = (tags: ReturnType<typeof dataPreloadTags>) => tags.map(({ attrs }) => attrs.href);

describe('dataPreloadTags', () => {
  test('preloads the term list, the default term courses and its corrections, in the order the page asks for them', () => {
    const tags = dataPreloadTags([info('1142'), info('1151')], () => true);
    expect(hrefs(tags)).toEqual(['/snapshots/index.json', '/snapshots/1151/courses.json', '/corrections/1151.json']);
  });

  // 瀏覽器只在「種類、跨站模式」都和之後的 fetch 相同時才沿用預先下載的結果，否則會下載兩次。
  test('declares every file as a same-origin fetch so the page reuses the download', () => {
    for (const tag of dataPreloadTags([info('1151')], () => true)) {
      expect(tag).toEqual({ tag: 'link', attrs: { rel: 'preload', href: tag.attrs.href, as: 'fetch', crossorigin: true }, injectTo: 'head' });
    }
  });

  test('skips corrections when the term has none (a missing file would be a failed download)', () => {
    expect(hrefs(dataPreloadTags([info('1151')], () => false))).toEqual(['/snapshots/index.json', '/snapshots/1151/courses.json']);
  });

  test('preloads only the term list when no term has data', () => {
    expect(hrefs(dataPreloadTags([], () => true))).toEqual(['/snapshots/index.json']);
  });
});
