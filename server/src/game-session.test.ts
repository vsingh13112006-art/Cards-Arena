import assert from "node:assert/strict";
import test from "node:test";
import { applyBettingAction, createBettingState, legalBettingActions, PROPOSED_BETTING_RULES, type BettingAction } from "../../src/game/betting-state.js";
import { deal } from "../../src/game/deal.js";
import { projectGameState } from "./game-session.js";

test("private projection exposes only the requesting player's cards", () => {
  const members = [
    { user_id: "user-a", seat: 0 },
    { user_id: "user-b", seat: 1 },
    { user_id: "user-c", seat: 2 },
  ];
  const hands = deal(3);
  const state = createBettingState(members.map((member, index) => ({
    id: member.seat,
    name: `Player ${member.seat + 1}`,
    chips: 5_000,
    cards: hands[index],
    mode: "blind" as const,
    status: "active" as const,
  })), 0, { ...PROPOSED_BETTING_RULES });

  const viewA = projectGameState("ABC234", state, "user-a", members);
  assert.deepEqual(viewA.players[0].cards, hands[0]);
  assert.equal(viewA.players[1].cards, null);
  assert.equal(viewA.players[2].cards, null);
  assert.equal(viewA.legalActions?.canPack, true);
});

test("non-members cannot receive a game projection", () => {
  const members = [{ user_id: "user-a", seat: 0 }, { user_id: "user-b", seat: 1 }];
  const hands = deal(2);
  const state = createBettingState(members.map((member, index) => ({
    id: member.seat, name: `Player ${index + 1}`, chips: 5_000, cards: hands[index],
    mode: "blind" as const, status: "active" as const,
  })), 0, { ...PROPOSED_BETTING_RULES });
  assert.throws(() => projectGameState("ABC234", state, "outsider", members), /NOT_ROOM_MEMBER/);
});

test("completed games reveal hands to seated players", () => {
  const members = [{ user_id: "user-a", seat: 0 }, { user_id: "user-b", seat: 1 }];
  const hands = deal(2);
  const state = createBettingState(members.map((member, index) => ({
    id: member.seat, name: `Player ${index + 1}`, chips: 5_000, cards: hands[index],
    mode: "blind" as const, status: "active" as const,
  })), 0, { ...PROPOSED_BETTING_RULES });
  const completed = { ...state, phase: "complete" as const, result: { winners: [0], reason: "showdown" as const, pot: 0 } };
  const view = projectGameState("ABC234", completed, "user-a", members);
  assert.deepEqual(view.players[1].cards, hands[1]);
});


function totalChips(state: ReturnType<typeof createBettingState>): number {
  return state.players.reduce((total, player) => total + player.chips, state.pot);
}

test("chip conservation holds through view, betting, raise, fold and settlement", () => {
  const members = [
    { user_id: "user-a", seat: 0 },
    { user_id: "user-b", seat: 1 },
    { user_id: "user-c", seat: 2 },
  ];
  const hands = deal(3);
  let state = createBettingState(members.map((member, index) => ({
    id: member.seat,
    name: `Player ${member.seat + 1}`,
    chips: 5_000,
    cards: hands[index],
    mode: "blind" as const,
    status: "active" as const,
  })), 0, { ...PROPOSED_BETTING_RULES });
  const initialTotal = totalChips(state);
  const apply = (playerId: number, action: BettingAction) => {
    state = applyBettingAction(state, playerId, action, state.version);
    assert.equal(totalChips(state), initialTotal, "chips plus pot must remain constant");
  };

  apply(0, { type: "view" });
  apply(0, { type: "chaal" });
  apply(1, { type: "chaal" });
  apply(2, { type: "chaal" });
  apply(0, { type: "raise", toBlindStake: 30 });
  apply(1, { type: "pack" });
  apply(2, { type: "pack" });
  assert.equal(state.phase, "complete");
  assert.equal(state.pot, 0);
  assert.equal(totalChips(state), initialTotal);
});

test("stale and out-of-turn actions are rejected without changing state", () => {
  const members = [{ user_id: "user-a", seat: 0 }, { user_id: "user-b", seat: 1 }];
  const hands = deal(2);
  const state = createBettingState(members.map((member, index) => ({
    id: member.seat, name: `Player ${index + 1}`, chips: 5_000, cards: hands[index],
    mode: "blind" as const, status: "active" as const,
  })), 0, { ...PROPOSED_BETTING_RULES });
  const changed = applyBettingAction(state, 0, { type: "view" }, state.version);
  assert.throws(() => applyBettingAction(changed, 0, { type: "chaal" }, state.version), /Stale/);
  assert.throws(() => applyBettingAction(state, 1, { type: "chaal" }, state.version), /out of turn/i);
  assert.equal(state.version, 0);
  assert.equal(state.pot, 0);
  assert.equal(state.players[0].chips, 5_000);
});

test("private projections remain isolated after a player folds", () => {
  const members = [
    { user_id: "user-a", seat: 0 },
    { user_id: "user-b", seat: 1 },
    { user_id: "user-c", seat: 2 },
  ];
  const hands = deal(3);
  const state = createBettingState(members.map((member, index) => ({
    id: member.seat, name: `Player ${member.seat + 1}`, chips: 5_000, cards: hands[index],
    mode: "blind" as const, status: "active" as const,
  })), 0, { ...PROPOSED_BETTING_RULES });
  const folded = applyBettingAction(state, 0, { type: "pack" }, state.version);
  const view = projectGameState("ABC234", folded, "user-b", members);
  assert.deepEqual(view.players[1].cards, hands[1]);
  assert.equal(view.players[0].cards, null);
  assert.equal(view.players[2].cards, null);
});


test("legal actions expose the exact next configured raise amount", () => {
  const members = [{ user_id: "user-a", seat: 0 }, { user_id: "user-b", seat: 1 }];
  const hands = deal(2);
  const state = createBettingState(members.map((member, index) => ({
    id: member.seat, name: `Player ${index + 1}`, chips: 5_000, cards: hands[index],
    mode: "blind" as const, status: "active" as const,
  })), 0, { ...PROPOSED_BETTING_RULES, minRaiseIncrement: 25 });
  const legal = legalBettingActions(state);
  assert.equal(legal.canRaise, true);
  assert.equal(legal.nextRaiseStake, 35);

  const unaffordable = createBettingState(members.map((member, index) => ({
    id: member.seat, name: `Player ${index + 1}`, chips: member.seat === 0 ? 30 : 5_000,
    cards: hands[index], mode: "blind" as const, status: "active" as const,
  })), 0, { ...PROPOSED_BETTING_RULES, minRaiseIncrement: 25 });
  const blocked = legalBettingActions(unaffordable);
  assert.equal(blocked.canRaise, false);
  assert.equal(blocked.nextRaiseStake, null);
});
