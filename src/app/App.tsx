import { useEffect, useState } from 'react';
import { CardView } from '../components/CardView';
import { CONFIG } from '../config/game-config';
import { Action, applyAction, legalActions } from '../game/actions';
import { randomInt } from '../game/deck';
import { createPlayers, GameState, startRound } from '../game/game-state';
import { evaluate } from '../game/hand-evaluator';

// Placeholder opponent: looks only at its own hand.
function botAction(s: GameState): Action {
  const legal = legalActions(s), v = evaluate(s.players[s.turn].cards), roll = randomInt(10);
  if (v.category >= 1 && roll < 3 && legal.includes('raise')) return 'raise';
  if (legal.includes('show') && roll < 5) return 'show';
  return v.category === 0 && v.vector[1] < 12 && roll < 4 ? 'fold' : 'call';
}

export function App() {
  const [game, setGame] = useState(() => startRound(createPlayers(4)));
  const [left, setLeft] = useState(CONFIG.turnSeconds);
  const me = game.players[0];
  const myTurn = !game.result && game.turn === 0;
  const legal = myTurn ? legalActions(game) : [];
  // Ignores stale clicks and timers: the action applies only to the state it was chosen from.
  const act = (a: Action) => setGame(g => (g === game ? applyAction(g, g.turn, a) : g));
  const newMatch = (n: number) => { setLeft(CONFIG.turnSeconds); setGame(startRound(createPlayers(n))); };
  const canContinue = me.chips >= CONFIG.boot && game.players.filter(p => p.chips >= CONFIG.boot).length > 1;

  useEffect(() => {
    setLeft(CONFIG.turnSeconds);
    if (game.result || game.turn === 0) return;
    const t = setTimeout(() => act(botAction(game)), 900);
    return () => clearTimeout(t);
  }, [game]);

  useEffect(() => {
    if (!myTurn) return;
    const t = setTimeout(() => (left <= 1 ? act('fold') : setLeft(left - 1)), 1000);
    return () => clearTimeout(t);
  }, [game, left]);

  const r = game.result;
  return (
    <main>
      <header>
        <h1>Card Arena</h1>
        <label>Players{' '}
          <select value={game.players.length} onChange={e => newMatch(+e.target.value)}>
            {[2, 3, 4, 5, 6, 7, 8].map(n => <option key={n}>{n}</option>)}
          </select>
        </label>
      </header>
      <p className="note">Local demo with simulated opponents, virtual chips and provisional betting rules.</p>

      <section className="table">
        <div className="pot">Pot <strong>{r?.pot ?? game.pot}</strong><small>Stake {game.stake}, round {game.round}</small></div>
        <ul>
          {game.players.map(p => {
            const reveal = p.id === 0 || (r?.showdown && p.status === 'active');
            const won = r?.winners.includes(p.id);
            const turn = !r && game.turn === p.id;
            return (
              <li key={p.id} className={`seat ${p.status}${p.id === 0 ? ' me' : ''}${turn ? ' turn' : ''}${won ? ' won' : ''}`}>
                <div>{p.status !== 'out' && [0, 1, 2].map(i => <CardView key={i} card={reveal ? p.cards[i] : undefined} />)}</div>
                <b>{p.name}</b><span>{p.chips} chips</span>
                <small>{won ? 'Winner' : p.status === 'out' ? 'Sitting out' : p.status === 'folded' ? 'Folded' : turn ? 'Playing' : 'In'}
                  {reveal && p.cards.length > 0 && `, ${evaluate(p.cards).name}`}</small>
              </li>
            );
          })}
        </ul>
      </section>

      <p className="status" role="status">
        {r ? `${r.winners.map(i => game.players[i].name).join(' and ')} ${r.winners.length > 1 ? 'split' : r.winners[0] === 0 ? 'take' : 'takes'} ${r.pot} chips${r.showdown ? ' at showdown' : ''}.`
          : myTurn ? `Your turn: ${left}s left` : game.log}
      </p>

      <nav>
        {r ? <>
          {canContinue && <button className="primary" onClick={() => { setLeft(CONFIG.turnSeconds); setGame(startRound(game.players, game.round + 1)); }}>Next round</button>}
          <button onClick={() => newMatch(game.players.length)}>Restart match</button>
        </> : <>
          <button disabled={!legal.includes('fold')} onClick={() => act('fold')}>Fold</button>
          <button className="primary" disabled={!legal.includes('call')} onClick={() => act('call')}>Call {game.stake}</button>
          <button disabled={!legal.includes('raise')} onClick={() => act('raise')}>Raise to {game.stake * 2}</button>
          <button disabled={!legal.includes('show')} onClick={() => act('show')}>Show</button>
          <button disabled>Sideshow (coming soon)</button>
        </>}
      </nav>
    </main>
  );
}
