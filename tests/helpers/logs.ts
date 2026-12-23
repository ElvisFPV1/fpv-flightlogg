import { describe, test } from 'vitest';

/**
 * A describe block that needs real flight logs from ../testlogger. They are not in the repo (they contain
 * positions), so the block is skipped without running its body when they are missing.
 */
export function withLogs(available: boolean, name: string, body: () => void) {
  if (available) describe(name, body);
  else describe.skip(name, () => void test('testlogg mangler', () => {}));
}
