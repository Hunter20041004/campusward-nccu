import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { PrivacyPage } from './PrivacyPage.tsx';

test('lists every domain the app talks to and what stays on the device', () => {
  render(<PrivacyPage />);
  expect(screen.getByRole('heading', { level: 1, name: '隱私說明' })).toBeInTheDocument();
  expect(screen.getAllByText(/es\.nccu\.edu\.tw/).length).toBeGreaterThan(0);
  for (const host of [/generativelanguage\.googleapis\.com/, /api\.anthropic\.com/, /api\.openai\.com/]) expect(screen.getByText(host)).toBeInTheDocument();
  expect(screen.getByText(/修課紀錄與成績不會送給 AI/)).toBeInTheDocument();
  expect(screen.getByText(/不是政大官方服務/)).toBeInTheDocument();
});

// 獨立審查修正（2026-11-01）：說明頁只寫程式真的做的事，不漏寫會送出的資料。
test('says the browser does not contact NCCU while browsing', () => {
  render(<PrivacyPage />);
  expect(screen.getByText(/瀏覽時不會把你的任何資料送到政大/)).toBeInTheDocument();
  expect(screen.queryByText(/確認單門課的最新資料時，會把課號送到政大/)).toBeNull();
});

test('mentions screenshots, the age confirmation, the host, and shared computers', () => {
  render(<PrivacyPage />);
  expect(screen.getByText(/截圖匯入會把你選的圖片送給同一家公司/)).toBeInTheDocument();
  expect(screen.getByText(/第一次使用 AI 前，會請你確認已年滿 18 歲/)).toBeInTheDocument();
  expect(screen.getByText(/Cloudflare/)).toBeInTheDocument();
  expect(screen.getByText(/共用電腦/)).toBeInTheDocument();
});

test('explains how to get a Gemini key and what the terms say', () => {
  render(<PrivacyPage />);
  expect(screen.getByRole('heading', { name: 'Gemini 金鑰怎麼申請' }).closest('section')).toHaveAttribute('id', 'gemini');
  expect(screen.getByText(/not for consumer use/)).toBeInTheDocument();
  expect(screen.getByText(/關掉分頁就清除/)).toBeInTheDocument();
});

test('tells students with a Claude or OpenAI key about the cost, the spending limit and where the key goes', () => {
  render(<PrivacyPage />);
  const section = screen.getByRole('heading', { name: 'Claude 和 GPT 金鑰（要另外付費）' }).closest('section')!;
  expect(section).toHaveAttribute('id', 'paid-keys');
  expect(section).toHaveTextContent('沒有免費額度');
  expect(section).toHaveTextContent('不供一般消費者使用');
  expect(section).toHaveTextContent('設每月花費上限');
  expect(section).toHaveTextContent('OpenAI 官方不建議把金鑰放在瀏覽器裡使用');
  expect(screen.getByText(/換成別家的金鑰會再確認一次/)).toBeInTheDocument();
});

// 2026-12-23：頁面是程式畫出來的，瀏覽器找段落時它還不在，結果停在頁首。
test('a link to one section opens the page at that section', () => {
  const scrolled: string[] = [];
  const original = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function scrollIntoView(this: Element) { scrolled.push(this.id); };
  try {
    window.history.replaceState(null, '', '/privacy#paid-keys');
    render(<PrivacyPage />);
    expect(scrolled).toEqual(['paid-keys']);
  } finally {
    Element.prototype.scrollIntoView = original;
    window.history.replaceState(null, '', '/');
  }
});

test('says where the imported student record is kept and how to delete it', () => {
  render(<PrivacyPage />);
  expect(screen.getByText(/整理後的資料存在這台瀏覽器/)).toHaveTextContent('不送給 AI、不放進匯出檔');
  expect(screen.getByText(/整理後的資料存在這台瀏覽器/)).toHaveTextContent('清除修課資料');
});

test('says that review searches send the course title and teacher to Dcard or Google, and lists the small 小山 settings kept on the device', () => {
  render(<PrivacyPage />);
  expect(screen.getByText(/在 Dcard 搜尋心得.*Google 搜尋.*課名與教師/)).toBeInTheDocument();
  expect(screen.getByText(/www\.dcard\.tw/)).toBeInTheDocument();
  expect(screen.getByText(/哪一組衝堂提醒已經關掉/)).toBeInTheDocument();
});

// 2026-11-18 UI/UX 審查：1,500 多字的頁面最上面先給三行重點，其餘內容照舊完整列出（不收合：規格要求明列）。
test('opens with a three-line summary before the full sections', () => {
  render(<PrivacyPage />);
  const summary = screen.getByRole('list', { name: '重點' });
  expect([...summary.querySelectorAll('li')].map((item) => item.textContent)).toEqual([
    '課表和設定只存在你這台裝置的瀏覽器。',
    '用小山（AI）時，你打的字和需要的課程資料會送到發金鑰給你的公司（Google、Anthropic 或 OpenAI）。',
    '本站不收集你的資料，也沒有流量追蹤。',
  ]);
  expect(summary.compareDocumentPosition(screen.getAllByRole('heading', { level: 2 })[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(document.querySelector('details')).toBeNull();
});

test('refers to 小山 instead of the outdated AI 分頁, lists official NCCU link domains, and provides a syllabus removal channel', () => {
  render(<PrivacyPage />);
  expect(screen.queryByText(/AI 分頁/)).toBeNull();
  const geminiSection = screen.getByRole('heading', { name: 'Gemini 金鑰怎麼申請' }).closest('section')!;
  expect(geminiSection).toHaveTextContent('小山');
  const nccuSection = screen.getByRole('heading', { name: /政大課程資料/ }).closest('section')!;
  expect(nccuSection).toHaveTextContent('newdoc.nccu.edu.tw');
  expect(nccuSection).toHaveTextContent('selectcourse.nccu.edu.tw');
  expect(nccuSection).toHaveTextContent('sgnweb.nccu.edu.tw');
  const removalSection = screen.getByRole('heading', { name: '課綱資料與移除申請' }).closest('section')!;
  const link = removalSection.querySelector('a');
  expect(link).toHaveAttribute('href', 'https://github.com/Hunter20041004/campusward-nccu/issues/new?template=syllabus-removal.yml');
  expect(link).toHaveAttribute('target', '_blank');
  expect(link).toHaveAttribute('rel', 'noreferrer noopener');
});
