import { GameState, MAX_CONSECUTIVE_AUTO_TURNS } from '@ludo-game/shared-types';

export function withConsecutiveAutoTurns<T extends GameState>(
  state: T,
  playerId: string,
  isAuto: boolean
): T {
  return {
    ...state,
    players: state.players.map((player) =>
      player.id === playerId
        ? {
            ...player,
            consecutiveAutoTurns: isAuto ? (player.consecutiveAutoTurns ?? 0) + 1 : 0,
          }
        : player
    ),
  };
}

export function consecutiveAutoTurnsOf(state: GameState, playerId: string): number {
  return state.players.find((player) => player.id === playerId)?.consecutiveAutoTurns ?? 0;
}

export function shouldRemoveAfterAutoTurns(state: GameState, playerId: string): boolean {
  const player = state.players.find((entry) => entry.id === playerId);
  if (!player || player.eliminated === true || player.finishedPosition !== undefined) {
    return false;
  }
  return consecutiveAutoTurnsOf(state, playerId) >= MAX_CONSECUTIVE_AUTO_TURNS;
}
