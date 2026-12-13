import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test } from 'vitest';
import { App } from './App.tsx';
import { fakeCatalog } from './test/fakeCatalog.ts';
import { memoryStorage } from './test/memoryStorage.ts';
import { officialRow } from '../../../packages/engine/test/fixtures/synthetic/official-rows.ts';

const rows = [
  officialRow({ subNum: '900501001', subNam: '週五通識', subGde: '教務處通識教育中心', subKind: '', subTime: '五34', lmtKind: '人文通識' }),
  officialRow({ subNum: '900502001', subNam: '週二通識', subGde: '教務處通識教育中心', subKind: '', subTime: '二D5', lmtKind: '人文通識' }),
  officialRow({ subNum: '900503001', subNam: '早八通識', subGde: '教務處通識教育中心', subKind: '', subTime: '三12', lmtKind: '人文通識' }),
];
const rail = () => within(screen.getByRole('navigation', { name: '工具' }));
const titles = () => screen.getAllByRole('article').map((item) => within(item).getByRole('heading').textContent);

// 2026-12-13 #8：「不要早八」和空堂日在多條件搜尋裡也改得到；和「條件」是同一份偏好，兩邊互相看得到。
describe('preferences are one setting shared by 多條件搜尋 and 條件', () => {
  test('toggling in search shows in 條件, and toggling in 條件 shows in search', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    await user.type(screen.getByRole('searchbox', { name: '搜課' }), '通識');
    expect(titles()).toEqual(['週五通識', '週二通識', '早八通識']);
    await user.click(screen.getByRole('button', { name: /^多條件搜尋/ }));
    const prefs = () => within(screen.getByRole('group', { name: '偏好' }));
    await user.click(prefs().getByRole('button', { name: /不要早八/ }));
    await user.click(prefs().getByRole('button', { name: '週五空下來' }));
    expect(titles()).toEqual(['週二通識']);

    await user.click(rail().getByRole('button', { name: '條件' }));
    expect(screen.getByRole('button', { name: '週五空下來' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /不要早八/ })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: '週五空下來' }));

    await user.click(rail().getByRole('button', { name: '課程搜尋' }));
    expect(prefs().getByRole('button', { name: '週五空下來' })).toHaveAttribute('aria-pressed', 'false');
    expect(titles()).toEqual(['週五通識', '週二通識']);
  });
});

// 2026-12-13 #15b：全人系統的匯入說明只在「畢業缺口」完整寫一次；條件那邊一行指引，按了切到畢業缺口。
test('條件 points to 畢業缺口 for the 全人系統 steps, which are shown in full only there', async () => {
  const user = userEvent.setup();
  render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
  await screen.findByText('115-1');
  await user.click(rail().getByRole('button', { name: '條件' }));
  expect(screen.queryByRole('list', { name: '取得全人系統檔案步驟' })).toBeNull();
  await user.click(screen.getByRole('button', { name: '怎麼取得檔案？看「畢業缺口」' }));
  expect(rail().getByRole('button', { name: '畢業缺口' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('list', { name: '取得全人系統檔案步驟' })).toBeInTheDocument();
});
