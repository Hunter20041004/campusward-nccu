import { trustedNccuUrl } from './url.ts';

export interface SyllabusState {
  status: 'available' | 'not_uploaded' | 'unverified';
  url: string;
  checkedAt: string | null;
}

/** 還沒上傳課綱的課，學校都給同一張空白頁（…/teaschm/emptyforqry.htm），不能當成有課綱。 */
const BLANK_PAGE = /\/emptyforqry\.html?$/i;

export function officialSyllabusState({ sourceUrl, lookupStatus, checkedAt = null }: {
  sourceUrl: unknown;
  lookupStatus: 'success' | 'error';
  checkedAt?: string | null;
}): SyllabusState {
  const trusted = trustedNccuUrl(sourceUrl);
  const url = trusted && BLANK_PAGE.test(new URL(trusted).pathname) ? '' : trusted;
  if (lookupStatus === 'success' && url) return { status: 'available', url, checkedAt };
  if (lookupStatus === 'success') return { status: 'not_uploaded', url: '', checkedAt };
  return { status: 'unverified', url: '', checkedAt };
}
