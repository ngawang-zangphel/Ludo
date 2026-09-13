import { MAX_CONSECUTIVE_AUTO_TURNS } from '@ludo-game/shared-types';
import {
  consecutiveAutoTurnsOf,
  shouldRemoveAfterAutoTurns,
  withConsecutiveAutoTurns,
} from './auto-turns';
import { makeMatch } from './testing/harness';

describe('consecutive auto turns', () => {
  it('increments on auto and resets on a manual roll', () => {
    let state = makeMatch();
    state = withConsecutiveAutoTurns(state, 'red', true);
    state = withConsecutiveAutoTurns(state, 'red', true);
    expect(consecutiveAutoTurnsOf(state, 'red')).toBe(2);
    state = withConsecutiveAutoTurns(state, 'red', false);
    expect(consecutiveAutoTurnsOf(state, 'red')).toBe(0);
  });

  it('kicks after the configured idle streak', () => {
    let state = makeMatch();
    for (let i = 0; i < MAX_CONSECUTIVE_AUTO_TURNS - 1; i += 1) {
      state = withConsecutiveAutoTurns(state, 'red', true);
    }
    expect(shouldRemoveAfterAutoTurns(state, 'red')).toBe(false);
    state = withConsecutiveAutoTurns(state, 'red', true);
    expect(shouldRemoveAfterAutoTurns(state, 'red')).toBe(true);
  });
});
