import { Card, cardKey } from './deck.js';
import { compareHands } from './compare-hands.js';
import { evaluate } from './hand-evaluator.js';

export type BettingMode = 'blind' | 'seen';
export type BettingPlayerStatus = 'active' | 'folded' | 'winner' | 'eliminated';

export interface BettingPlayer {
  id: number;
  name: string;
  chips: number;
  cards: Card[];
  mode: BettingMode;
  status: BettingPlayerStatus;
}

export interface BettingRules {
  initialBlindStake: number;
  initialSeenStake: number;
  minRaiseIncrement: number;
  maxBlindStake: number;
  maxRaises: number;
  showCost: 'current-applicable-stake';
  sideshowCost: number | null;
  sideshowRequiresAdjacentSeat: boolean;
  sideshowTie: 'requester-loses';
  turnTimeoutSeconds: number;
}

export const PROPOSED_BETTING_RULES: Readonly<BettingRules> = Object.freeze({
  initialBlindStake: 10,
  initialSeenStake: 20,
  // Provisional development limits. Owner confirmation is still required.
  minRaiseIncrement: 10,
  maxBlindStake: 400,
  maxRaises: 8,
  showCost: 'current-applicable-stake',
  // Sideshow remains disabled until its cost is explicitly configured.
  sideshowCost: null,
  sideshowRequiresAdjacentSeat: false,
  sideshowTie: 'requester-loses',
  turnTimeoutSeconds: 30,
});

export interface BettingResult {
  winners: number[];
  reason: 'showdown' | 'last-player-standing' | 'sideshow';
  pot: number;
}

export interface BettingState {
  phase: 'betting' | 'complete';
  players: BettingPlayer[];
  pot: number;
  currentBlindStake: number;
  turnPlayerId: number;
  raiseCount: number;
  version: number;
  rules: BettingRules;
  result: BettingResult | null;
  history: Array<{
    version: number;
    playerId: number;
    action: string;
    paid: number;
  }>;
}

export type BettingAction =
  | { type: 'view' }
  | { type: 'pack' }
  | { type: 'chaal' }
  | { type: 'raise'; toBlindStake: number }
  | { type: 'show' }
  | { type: 'sideshow'; targetPlayerId: number };

export interface LegalBettingActions {
  canView: boolean;
  canPack: boolean;
  canChaal: boolean;
  canRaise: boolean;
  canShow: boolean;
  nextRaiseStake: number | null;
  sideshowTargets: number[];
}

function safeChipAmount(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${label} must be a non-negative safe integer`);
}

export function validateBettingRules(rules: BettingRules): void {
  if (!rules || !Number.isSafeInteger(rules.initialBlindStake) || rules.initialBlindStake < 1) {
    throw new Error('Initial blind stake must be a positive safe integer');
  }
  if (!Number.isSafeInteger(rules.initialSeenStake) || rules.initialSeenStake < rules.initialBlindStake
      || rules.initialSeenStake % rules.initialBlindStake !== 0) {
    throw new Error('Initial seen stake must be a positive integer multiple of the blind stake');
  }
  if (!Number.isSafeInteger(rules.minRaiseIncrement) || rules.minRaiseIncrement < 1) {
    throw new Error('Minimum raise increment must be a positive safe integer');
  }
  if (!Number.isSafeInteger(rules.maxBlindStake) || rules.maxBlindStake < rules.initialBlindStake) {
    throw new Error('Maximum blind stake must be at least the initial blind stake');
  }
  if (!Number.isSafeInteger(rules.maxRaises) || rules.maxRaises < 0) {
    throw new Error('Maximum raises must be a non-negative safe integer');
  }
  if (typeof rules.sideshowRequiresAdjacentSeat !== 'boolean') throw new Error('Sideshow adjacency setting must be boolean');
  if (rules.showCost !== 'current-applicable-stake') throw new Error('Unsupported Show cost rule');
  if (rules.sideshowCost !== null) safeChipAmount(rules.sideshowCost, 'Sideshow cost');
  if (!Number.isSafeInteger(rules.turnTimeoutSeconds) || rules.turnTimeoutSeconds < 1) {
    throw new Error('Turn timeout must be a positive safe integer');
  }
  if (rules.sideshowTie !== 'requester-loses') throw new Error('Unsupported Sideshow tie rule');
}

export function applicableStake(state: BettingState, player: BettingPlayer): number {
  const multiplier = state.rules.initialSeenStake / state.rules.initialBlindStake;
  const amount = state.currentBlindStake * (player.mode === 'seen' ? multiplier : 1);
  if (!Number.isSafeInteger(amount)) throw new Error('Applicable stake exceeds the safe chip limit');
  return amount;
}

function assertBettingState(state: BettingState): void {
  if (!state || !Array.isArray(state.players) || state.players.length < 2 || state.players.length > 8) {
    throw new Error('Betting state must contain 2–8 players');
  }
  if (state.phase !== 'betting' && state.phase !== 'complete') throw new Error('Invalid betting phase');
  validateBettingRules(state.rules);
  safeChipAmount(state.pot, 'Pot');
  if (!Number.isSafeInteger(state.currentBlindStake) || state.currentBlindStake < state.rules.initialBlindStake
      || state.currentBlindStake > state.rules.maxBlindStake) throw new Error('Invalid current blind stake');
  if (!Number.isSafeInteger(state.version) || state.version < 0) throw new Error('Invalid state version');
  if (!Number.isSafeInteger(state.raiseCount) || state.raiseCount < 0 || state.raiseCount > state.rules.maxRaises) {
    throw new Error('Invalid raise count');
  }
  const ids = new Set<number>();
  const dealtCards = new Set<string>();
  for (const player of state.players) {
    if (!player || typeof player !== 'object') throw new Error('Invalid player entry');
    if (!Number.isSafeInteger(player.id) || ids.has(player.id)) throw new Error('Player IDs must be unique safe integers');
    if (typeof player.name !== 'string' || !player.name.trim()) throw new Error('Player name is required');
    safeChipAmount(player.chips, 'Player chips');
    if (!['blind', 'seen'].includes(player.mode)) throw new Error('Invalid betting mode');
    if (!['active', 'folded', 'winner', 'eliminated'].includes(player.status)) throw new Error('Invalid player status');
    if (!Array.isArray(player.cards)) throw new Error('Player cards must be an array');
    if (player.status === 'active' && player.cards.length !== 3) throw new Error('Active players must hold exactly 3 cards');
    if (player.status === 'active') {
      evaluate(player.cards);
      for (const card of player.cards) {
        const key = cardKey(card);
        if (dealtCards.has(key)) throw new Error('Duplicate card across active players');
        dealtCards.add(key);
      }
    }
    ids.add(player.id);
  }
  if (state.phase === 'betting') {
    const current = state.players.find(player => player.id === state.turnPlayerId);
    if (!current || current.status !== 'active') throw new Error('Current turn must belong to an active player');
  }
  if (state.phase === 'complete' && !state.result) throw new Error('Completed state must have a result');
}

function activePlayers(state: BettingState): BettingPlayer[] {
  return state.players.filter(player => player.status === 'active');
}

function nextActivePlayer(state: BettingState, fromPlayerId: number): number {
  const index = state.players.findIndex(player => player.id === fromPlayerId);
  for (let offset = 1; offset <= state.players.length; offset++) {
    const candidate = state.players[(index + offset) % state.players.length];
    if (candidate.status === 'active') return candidate.id;
  }
  throw new Error('No active player available for next turn');
}

function finish(state: BettingState, winners: number[], reason: BettingResult['reason']): BettingState {
  if (winners.length === 0) throw new Error('Cannot settle a pot without a winner');
  const share = Math.floor(state.pot / winners.length);
  const remainder = state.pot % winners.length;
  const players = state.players.map(player => {
    const index = winners.indexOf(player.id);
    if (index < 0) return player.status === 'active' ? { ...player, status: 'eliminated' as const } : player;
    const payout = share + (index < remainder ? 1 : 0);
    const chips = player.chips + payout;
    safeChipAmount(chips, 'Winner balance');
    return { ...player, chips, status: 'winner' as const };
  });
  return {
    ...state,
    phase: 'complete',
    players,
    pot: 0,
    result: { winners, reason, pot: state.pot },
    version: state.version,
  };
}

function pay(state: BettingState, playerId: number, amount: number): BettingState {
  safeChipAmount(amount, 'Payment');
  const player = state.players.find(candidate => candidate.id === playerId);
  if (!player || player.status !== 'active') throw new Error('Only active players can pay');
  if (player.chips < amount) throw new Error('Insufficient chips');
  const pot = state.pot + amount;
  safeChipAmount(pot, 'Pot after payment');
  return {
    ...state,
    pot,
    players: state.players.map(candidate => candidate.id === playerId
      ? { ...candidate, chips: candidate.chips - amount }
      : candidate),
  };
}

export function createBettingState(
  players: BettingPlayer[],
  firstTurnPlayerId: number,
  rules: BettingRules = { ...PROPOSED_BETTING_RULES },
  initialPot = 0,
): BettingState {
  validateBettingRules(rules);
  safeChipAmount(initialPot, 'Initial pot');
  if (!Array.isArray(players) || players.length < 2 || players.length > 8) {
    throw new Error('A betting round needs 2–8 players');
  }
  const ids = new Set<number>();
  const normalized = players.map(player => {
    if (!player || typeof player !== 'object') throw new Error('Invalid player entry');
    if (!Number.isSafeInteger(player.id) || ids.has(player.id)) throw new Error('Player IDs must be unique safe integers');
    ids.add(player.id);
    safeChipAmount(player.chips, 'Player chips');
    if (!['blind', 'seen'].includes(player.mode)) throw new Error('Invalid betting mode');
    if (!['active', 'folded', 'winner', 'eliminated'].includes(player.status)) throw new Error('Invalid player status');
    if (!Array.isArray(player.cards)) throw new Error('Player cards must be an array');
    if (player.status === 'active' && player.cards.length !== 3) throw new Error('Every active player must be dealt exactly 3 cards');
    if (player.status === 'active') evaluate(player.cards);
    return { ...player, cards: [...player.cards], mode: player.mode ?? 'blind', status: player.status ?? 'active' };
  });
  if (normalized.filter(player => player.status === 'active').length < 2) {
    throw new Error('At least 2 players must be active');
  }
  if (!normalized.some(player => player.id === firstTurnPlayerId && player.status === 'active')) {
    throw new Error('First turn must belong to an active player');
  }
  const state: BettingState = {
    phase: 'betting',
    players: normalized,
    pot: initialPot,
    currentBlindStake: rules.initialBlindStake,
    turnPlayerId: firstTurnPlayerId,
    raiseCount: 0,
    version: 0,
    rules: { ...rules },
    result: null,
    history: [],
  };
  assertBettingState(state);
  return state;
}

export function legalBettingActions(state: BettingState): LegalBettingActions {
  assertBettingState(state);
  if (state.phase !== 'betting') {
    return { canView: false, canPack: false, canChaal: false, canRaise: false, canShow: false, nextRaiseStake: null, sideshowTargets: [] };
  }
  const player = state.players.find(candidate => candidate.id === state.turnPlayerId)!;
  const cost = applicableStake(state, player);
  const active = activePlayers(state);
  const sideshowTargets = state.rules.sideshowCost === null || player.chips < state.rules.sideshowCost ? [] : active
    .filter(candidate => candidate.id !== player.id && (
      !state.rules.sideshowRequiresAdjacentSeat
      || (() => { const distance = Math.abs(state.players.indexOf(candidate) - state.players.indexOf(player)); return Math.min(distance, state.players.length - distance) === 1; })()
    ))
    .map(candidate => candidate.id);
  const candidateRaiseStake = state.currentBlindStake + state.rules.minRaiseIncrement;
  const nextRaiseStake = state.raiseCount < state.rules.maxRaises
    && candidateRaiseStake <= state.rules.maxBlindStake
    && player.chips >= applicableStake({ ...state, currentBlindStake: candidateRaiseStake }, player)
      ? candidateRaiseStake
      : null;
  return {
    canView: player.mode === 'blind',
    canPack: true,
    canChaal: player.chips >= cost,
    canRaise: nextRaiseStake !== null,
    canShow: active.length === 2 && player.chips >= cost,
    nextRaiseStake,
    sideshowTargets,
  };
}

/** Pure transition. expectedVersion is mandatory to reject stale client actions. */
export function applyBettingAction(
  state: BettingState,
  playerId: number,
  action: BettingAction,
  expectedVersion: number,
): BettingState {
  assertBettingState(state);
  if (state.phase !== 'betting') throw new Error('Betting round is already complete');
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion !== state.version) {
    throw new Error('Stale game state version');
  }
  if (playerId !== state.turnPlayerId) throw new Error('Action is out of turn');
  const player = state.players.find(candidate => candidate.id === playerId)!;
  const legal = legalBettingActions(state);
  if (!action || typeof action !== 'object' || !['view', 'pack', 'chaal', 'raise', 'show', 'sideshow'].includes(action.type)) {
    throw new Error('Invalid betting action');
  }
  if (action.type === 'view') {
    if (!legal.canView) throw new Error('Cards have already been viewed');
    const next = {
      ...state,
      players: state.players.map(candidate => candidate.id === playerId ? { ...candidate, mode: 'seen' as const } : candidate),
      version: state.version + 1,
      history: [...state.history, { version: state.version + 1, playerId, action: 'view', paid: 0 }],
    };
    return next;
  }

  if (action.type === 'pack') {
    const players = state.players.map(candidate => candidate.id === playerId
      ? { ...candidate, status: 'folded' as const }
      : candidate);
    const next = { ...state, players, version: state.version + 1,
      history: [...state.history, { version: state.version + 1, playerId, action: 'pack', paid: 0 }] };
    const remaining = activePlayers(next);
    if (remaining.length === 1) return finish(next, [remaining[0].id], 'last-player-standing');
    return { ...next, turnPlayerId: nextActivePlayer(next, playerId) };
  }

  if (action.type === 'chaal') {
    if (!legal.canChaal) throw new Error('Chaal is unavailable or unaffordable');
    const cost = applicableStake(state, player);
    const paid = pay(state, playerId, cost);
    const next = { ...paid, turnPlayerId: nextActivePlayer(paid, playerId), version: state.version + 1,
      history: [...state.history, { version: state.version + 1, playerId, action: 'chaal', paid: cost }] };
    return next;
  }

  if (action.type === 'raise') {
    if (!Number.isSafeInteger(action.toBlindStake) || action.toBlindStake < state.currentBlindStake + state.rules.minRaiseIncrement
        || action.toBlindStake > state.rules.maxBlindStake || state.raiseCount >= state.rules.maxRaises) {
      throw new Error('Raise is outside the configured limits');
    }
    const cost = applicableStake({ ...state, currentBlindStake: action.toBlindStake }, player);
    if (player.chips < cost) throw new Error('Insufficient chips for raise');
    const paid = pay(state, playerId, cost);
    const next = {
      ...paid,
      currentBlindStake: action.toBlindStake,
      raiseCount: state.raiseCount + 1,
      turnPlayerId: nextActivePlayer(paid, playerId),
      version: state.version + 1,
      history: [...state.history, { version: state.version + 1, playerId, action: `raise:${action.toBlindStake}`, paid: cost }],
    };
    return next;
  }

  if (action.type === 'show') {
    if (!legal.canShow) throw new Error('Show is not currently eligible or affordable');
    const cost = applicableStake(state, player);
    const paid = pay(state, playerId, cost);
    const contenders = activePlayers(paid);
    const best = contenders.reduce((winner, candidate) =>
      compareHands(candidate.cards, winner.cards) > 0 ? candidate : winner);
    const winners = contenders.filter(candidate => compareHands(candidate.cards, best.cards) === 0).map(candidate => candidate.id);
    const next = { ...paid, version: state.version + 1, history: [...state.history, { version: state.version + 1, playerId, action: 'show', paid: cost }] };
    return finish(next, winners, 'showdown');
  }

  if (action.type === 'sideshow') {
    if (!legal.sideshowTargets.includes(action.targetPlayerId)) throw new Error('Sideshow target is not eligible');
    const cost = state.rules.sideshowCost;
    if (cost === null || player.chips < cost) throw new Error('Sideshow is unavailable or unaffordable');
    const paid = pay(state, playerId, cost);
    const target = paid.players.find(candidate => candidate.id === action.targetPlayerId)!;
    const comparison = compareHands(player.cards, target.cards);
    const loserId = comparison > 0 ? target.id : player.id; // ties: requester loses
    const players = paid.players.map(candidate => candidate.id === loserId
      ? { ...candidate, status: 'folded' as const }
      : candidate);
    const next = { ...paid, players, version: state.version + 1,
      history: [...state.history, { version: state.version + 1, playerId, action: `sideshow:${target.id}`, paid: cost }] };
    const remaining = activePlayers(next);
    if (remaining.length === 1) return finish(next, [remaining[0].id], 'sideshow');
    return { ...next, turnPlayerId: nextActivePlayer(next, playerId) };
  }

  throw new Error('Unsupported betting action');
}

export function applyTurnTimeout(state: BettingState, expectedVersion: number): BettingState {
  return applyBettingAction(state, state.turnPlayerId, { type: 'pack' }, expectedVersion);
}
