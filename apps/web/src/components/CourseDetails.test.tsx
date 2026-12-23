import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { rowToCourse } from '@campusward/engine';
import { expect, test, vi } from 'vitest';
import { officialRow } from '../../../../packages/engine/test/fixtures/synthetic/official-rows.ts';
import { CourseDetails } from './CourseDetails.tsx';

const course = rowToCourse(officialRow(), { year: 115, semester: 1 }).course!;

test('checks one course with the official query and shows what changed', async () => {
  const fetchImpl = vi.fn(async () => Response.json([officialRow({ teaNam: '李合成', subTime: '五D56' })]));
  render(<CourseDetails course={course} id="d" fetchImpl={fetchImpl} />);
  await userEvent.setup().click(screen.getByRole('button', { name: '向官方確認最新資料' }));
  expect(await screen.findByText('學校已更新這門課（以學校為準）：')).toBeInTheDocument();
  expect(screen.getByText('教師：王合成 → 李合成')).toBeInTheDocument();
  expect(screen.getByText('上課時間：四D56 → 五D56')).toBeInTheDocument();
  expect(decodeURIComponent(String((fetchImpl.mock.calls[0] as unknown as [URL])[0]))).toBe('https://es.nccu.edu.tw/course/zh-TW/:sem=1151 900123001 /');
});

test('says when the snapshot is current', async () => {
  render(<CourseDetails course={course} id="d" fetchImpl={async () => Response.json([officialRow()])} />);
  await userEvent.setup().click(screen.getByRole('button', { name: '向官方確認最新資料' }));
  expect(await screen.findByText('和政大課程查詢目前的資料相同。')).toBeInTheDocument();
});

test('links to a Dcard and a Google search for reviews, built from the title and teacher, in a new tab', () => {
  render(<CourseDetails course={course} id="d" />);
  const dcard = screen.getByRole('link', { name: /在 Dcard 搜尋心得/ });
  const google = screen.getByRole('link', { name: /Google 搜尋/ });
  for (const link of [dcard, google]) {
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  }
  const dcardUrl = new URL(dcard.getAttribute('href')!);
  expect(dcardUrl.origin).toBe('https://www.dcard.tw');
  expect(dcardUrl.searchParams.get('query')).toBe('合成課程概論 王合成');
  const googleUrl = new URL(google.getAttribute('href')!);
  expect(googleUrl.origin).toBe('https://www.google.com');
  expect(googleUrl.searchParams.get('q')).toBe('政大 合成課程概論 王合成 心得');
});

test('can list the basics (teacher, code, credits, time) for the timetable panel', () => {
  render(<CourseDetails course={course} id="d" withBasics />);
  const details = screen.getByRole('region', { name: '合成課程概論 詳細資料' });
  for (const text of ['王合成', '900123001', '3 學分', '週四 D56（13:10–16:00）']) expect(details).toHaveTextContent(text);
});

// 手機的課程小卡和搜課列已經先講了老師、時間、教室，點開的詳情不再重複一次。
test('can leave out the rows the caller already shows', () => {
  render(<CourseDetails course={course} id="d" withBasics omit={['教師', '時間', '教室']} />);
  const details = screen.getByRole('region', { name: '合成課程概論 詳細資料' });
  expect(details).toHaveTextContent('900123001');
  for (const label of ['教師', '時間', '教室']) expect(within(details).queryByText(label)).toBeNull();
  expect(within(details).getByText('課號')).toBeInTheDocument();
});

// 2026-11-18 UI/UX 審查：詳情只列學生需要知道的。真實資料裡 2932 門有 2099 門是中文、2622 門是單學期、2244 門是一般選課；
// 1424 門的「其他說明」和上面的「修課限制」是同一段話。
test('leaves out the values almost every course has, and shows the ones that differ', () => {
  const plain = render(<CourseDetails course={course} id="plain" />);
  for (const label of ['授課語言', '學制', '學期', '選課方式']) expect(screen.queryByText(label)).toBeNull();
  expect(screen.getByText('開課班級')).toBeInTheDocument();
  plain.unmount();
  const special = rowToCourse(officialRow({ langTpe: '英文', gdeType: '碩士班', smtQty: '全學年科目', tranTpe: '必修灌檔' }), { year: 115, semester: 1 }).course!;
  render(<CourseDetails course={special} id="special" />);
  for (const [label, value] of [['授課語言', '英文'], ['學制', '碩士班'], ['學期', '全學年科目'], ['選課方式', '必修灌檔']] as const) {
    expect(screen.getByText(label).nextElementSibling).toHaveTextContent(value);
  }
});

test('does not repeat under 其他說明 what 修課限制 already says', () => {
  const withNotes = rowToCourse(officialRow({ note: '＠備註:政治系優先;本課程於第二階段初選登記開放選課;請自備筆電' }), { year: 115, semester: 1 }).course!;
  render(<CourseDetails course={withNotes} id="n" />);
  const restriction = withNotes.restrictionText ?? '';
  const section = screen.getByRole('region', { name: /詳細資料/ });
  for (const note of withNotes.notes.informationNotes) {
    const times = section.textContent!.split(note).length - 1;
    expect(times, note).toBe(1);
  }
  expect(restriction.length + withNotes.notes.informationNotes.length).toBeGreaterThan(0);
});

test('a course without a syllabus says so instead of linking to the school\'s blank page', () => {
  const missing = rowToCourse(officialRow({ teaSchmUrl: 'https://newdoc.nccu.edu.tw/teaschm/emptyforqry.htm' }), { year: 115, semester: 1 }).course!;
  render(<CourseDetails course={missing} id="d" />);
  expect(screen.getByText('還沒上傳課綱')).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /課綱/ })).toBeNull();
});
