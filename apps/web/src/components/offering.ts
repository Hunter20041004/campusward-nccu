import { formatTargetGroup } from '@campusward/engine';

const firstSentence = (text: string) => text.split(/[。；;\n]/).map((part) => part.trim()).find(Boolean) ?? '';

/**
 * 課名下方的小字：開課班級＋修課限制第一句，例「經濟二・經濟系、地政系學生優先」。搜課列表與「換一班」共用。
 * 傳入同一張卡上已寫的必修標籤（例「經濟系 必修」）時，開課班級若已被它完整說到就省略，避免同一行出現兩次系名。
 */
export const offeringLine = (course: { official: { targetGroup: string }; restrictionText: string }, shownLabel = '') => {
  const group = formatTargetGroup(course.official.targetGroup);
  const owners = shownLabel.replace(/\s*必修$/, '').replace(/等$/, '').split('・').filter(Boolean);
  const repeated = Boolean(group) && group.split('・').every((part) => owners.includes(part));
  return [repeated ? '' : group, firstSentence(course.restrictionText)].filter(Boolean).join('・');
};
