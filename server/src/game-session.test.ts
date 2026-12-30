import assert from "node:assert/strict";
import test from "node:test";
import { createBettingState, PROPOSED_BETTING_RULES } from "../../src/game/betting-state.js";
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
