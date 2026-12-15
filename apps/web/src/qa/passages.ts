// 問課綱時每門課送給模型的段落。關鍵字搜尋只挑得到「字面有對到」的段落，但評分段落常只寫「出席 20%、期末報告 50%」，
// 問「怎麼打分數」「要分組嗎」永遠對不到（2026-12-15 真金鑰實測：近代台灣人物被答成「課綱沒有寫評分方式」）。
// 問題跟評分、考試、報告、分組、點名有關時，一定附上那門課的評分段落，並排在最前面。
import type { CourseSyllabus } from './syllabusSource.ts';

export const PASSAGES_PER_COURSE = 3;

// 不收單獨的「考」：會撞到考慮、考量、參考。
const GRADING_INTENT = /評分|分數|打分|給分|成績|比重|比例|配分|佔|占|%|百分|加分|考試|要不要考|會考|不用考|不考|考嗎|期中|期末|小考|測驗|報告|作業|上台|口頭|分組|小組|組員|團體|出席|點名|缺席|參與|甜|涼|好過|難過|當人|grad(?:e|ing)|exam|midterm|final|quiz|attendance/i;

export function asksAboutGrading(question: string): boolean {
  return GRADING_INTENT.test(question.normalize('NFKC'));
}

export function choosePassages(
  syllabus: CourseSyllabus,
  hitPositions: readonly number[],
  question: string,
  limit = PASSAGES_PER_COURSE,
): CourseSyllabus['passages'] {
  const grading = asksAboutGrading(question) ? syllabus.passages.findIndex(({ section }) => section === '評分') : -1;
  const positions = [...new Set([...(grading >= 0 ? [grading] : []), ...hitPositions])].slice(0, limit);
  return positions.flatMap((position) => (syllabus.passages[position] ? [syllabus.passages[position]] : []));
}
