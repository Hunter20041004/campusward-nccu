import { expect, test } from 'vitest';
import { isPrivacyPath } from './main.tsx';

test('recognizes /privacy with or without trailing slashes', () => {
  expect(isPrivacyPath('/privacy')).toBe(true);
  expect(isPrivacyPath('/privacy/')).toBe(true);
  expect(isPrivacyPath('/privacy///')).toBe(true);
  expect(isPrivacyPath('/')).toBe(false);
  expect(isPrivacyPath('/privacy/extra')).toBe(false);
});
