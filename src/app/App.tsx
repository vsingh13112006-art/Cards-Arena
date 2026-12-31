import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CardView } from '../components/CardView';
import type { PublicRoom, PlayerGameView, ServerAck } from '../shared/protocol';

type AuthSession = {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  expires_at?: number;
  token_type?: string;
  user: { id: string; email?: string };
};

type Room = PublicRoom;
type GameView = PlayerGameView;
type Ack<T> = ServerAck<T>;

type SocketLike = {
  connected: boolean;
  on(event: string, listener: (...args: any[]) => void): SocketLike;
  off(event: string, listener?: (...args: any[]) => void): SocketLike;
  emit(event: string, payload?: unknown, callback?: (result: any) => void): SocketLike;
  disconnect(): SocketLike;
};

declare global {
  interface Window {
    io?: (url: string, options: Record<string, unknown>) => SocketLike;
  }
}

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL?.replace(/\/+$/, '') ?? '';
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '';
const GAME_SERVER_URL = import.meta.env.VITE_GAME_SERVER_URL ?? '';
const SESSION_KEY = 'cards-arena-session';
const ROOM_KEY = 'cards-arena-room';

function readSession(): AuthSession | null {
  try {
    const value = sessionStorage.getItem(SESSION_KEY);
    if (!value) return null;
    const parsed = JSON.parse(value) as AuthSession;
    return parsed?.access_token && parsed?.user?.id ? parsed : null;
  } catch {
    return null;
  }
}

async function authRequest(path: string, body: Record<string, string>): Promise<AuthSession> {
  const response = await fetch(`${SUPABASE_URL}/auth/v1/${path}`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({})) as Record<string, any>;
  if (!response.ok) {
    throw new Error(payload.msg || payload.message || payload.error_description || payload.error || 'Authentication failed');
  }
  if (!payload.access_token || !payload.user?.id) {
    throw new Error('Account created. Check your email for the confirmation link, then sign in.');
  }
  const session = payload as AuthSession;
  if (!session.expires_at && typeof session.expires_in === 'number') {
    session.expires_at = Math.floor(Date.now() / 1000) + session.expires_in;
  }
  return session;
}

async function refreshAuthSession(current: AuthSession): Promise<AuthSession> {
  if (!current.refresh_token) throw new Error('SESSION_REFRESH_UNAVAILABLE');
  const refreshed = await authRequest('token?grant_type=refresh_token', {
    refresh_token: current.refresh_token,
  });
  if (refreshed.user.id !== current.user.id) {
    throw new Error('SESSION_USER_MISMATCH');
  }
  return refreshed;
}

function emitAck<T>(socket: SocketLike, event: string, payload: unknown): Promise<Ack<T>> {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
}

function messageFor(code: string): string {
  const messages: Record<string, string> = {
    UNAUTHENTICATED: 'Your session expired. Please sign in again.',
    AUTH_SERVICE_UNAVAILABLE: 'Authentication service is temporarily unavailable.',
    ROOM_NOT_FOUND: 'Room not found. Check the invite code.',
    ROOM_FULL: 'This room is full.',
    ALREADY_IN_ROOM: 'You are already in this room.',
    ROOM_NOT_JOINABLE: 'This game has already started.',
    NOT_ROOM_MEMBER: 'You are no longer a member of this room.',
    HOST_ONLY: 'Only the room host can start the game.',
    INVALID_PLAYER_COUNT: 'The game needs at least two players.',
    GAME_NOT_STARTED: 'The host has not started the game yet.',
    STALE_GAME_VERSION: 'The game changed. Your view has been refreshed.',
    ILLEGAL_ACTION: 'That action is no longer available.',
    GAME_IN_PROGRESS: 'You cannot leave while a game is in progress.',
    DATABASE_UNAVAILABLE: 'The game server database is unavailable.',
  };
  return messages[code] ?? code.replaceAll('_', ' ').toLowerCase();
}

export function App() {
  const [session, setSession] = useState<AuthSession | null>(() => readSession());
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isSignup, setIsSignup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [connected, setConnected] = useState(false);
  const [room, setRoom] = useState<Room | null>(null);
  const [game, setGame] = useState<GameView | null>(null);
  const [inviteCode, setInviteCode] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [clock, setClock] = useState(() => Date.now());
  const socketRef = useRef<SocketLike | null>(null);
  const roomCodeRef = useRef<string | null>(sessionStorage.getItem(ROOM_KEY));

  const configured = Boolean(SUPABASE_URL && SUPABASE_KEY && GAME_SERVER_URL);

  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);

  // Rotate Supabase refresh tokens before access-token expiry. Retry transient
  // failures; end the local session when refresh credentials are rejected.
  useEffect(() => {
    if (!session || !configured || !session.refresh_token) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = (delay: number) => {
      timer = setTimeout(() => void rotate(), delay);
    };
    const rotate = async () => {
      try {
        const next = await refreshAuthSession(session);
        if (cancelled) return;
        sessionStorage.setItem(SESSION_KEY, JSON.stringify(next));
        setSession(next);
      } catch (cause) {
        if (cancelled) return;
        const message = cause instanceof Error ? cause.message : 'SESSION_REFRESH_FAILED';
        if (
          message === 'SESSION_REFRESH_UNAVAILABLE' ||
          message === 'SESSION_USER_MISMATCH' ||
          /invalid_grant|invalid.*refresh token|refresh token.*(invalid|not found|already used)|session_not_found/i.test(message)
        ) {
          sessionStorage.removeItem(SESSION_KEY);
          sessionStorage.removeItem(ROOM_KEY);
          roomCodeRef.current = null;
          setSession(null);
          setRoom(null);
          setGame(null);
          setError('Your sign-in session expired. Please sign in again.');
          return;
        }
        setError('Could not refresh your sign-in session. Retrying automatically…');
        schedule(15_000);
      }
    };
    const delay = typeof session.expires_at === 'number'
      ? Math.max(0, session.expires_at * 1000 - Date.now() - 60_000)
      : 0;
    schedule(delay);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [session, configured]);

  useEffect(() => {
    if (!session || !configured) return;
    if (!window.io) {
      setError('Socket.IO client did not load. Check your connection and reload.');
      return;
    }

    const socket = window.io(GAME_SERVER_URL, {
      auth: { accessToken: session.access_token },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: 8,
    });
    socketRef.current = socket;

    const onConnect = async () => {
      setConnected(true);
      setError('');
      const code = roomCodeRef.current;
      if (!code) return;
      const roomResult = await emitAck<Room>(socket, 'room:get', { code });
      if (!roomResult.ok) {
        sessionStorage.removeItem(ROOM_KEY);
        roomCodeRef.current = null;
        setRoom(null);
        setGame(null);
        setNotice(messageFor(roomResult.error));
        return;
      }
      setRoom(roomResult.data);
      const gameResult = await emitAck<GameView>(socket, 'game:get', { code });
      if (gameResult.ok) setGame(gameResult.data);
    };
    const onDisconnect = () => setConnected(false);
    const onConnectError = (cause: Error) => {
      setConnected(false);
      setError(messageFor(cause.message || 'UNAUTHENTICATED'));
    };
    const onRoomUpdated = (updated: Room | null) => {
      if (!updated || updated.code === roomCodeRef.current) {
        setRoom(updated);
        if (!updated) {
          roomCodeRef.current = null;
          sessionStorage.removeItem(ROOM_KEY);
          setGame(null);
        }
      }
    };
    const onGameUpdated = (updated: GameView) => {
      if (updated?.roomCode === roomCodeRef.current) setGame(updated);
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('connect_error', onConnectError);
    socket.on('room:updated', onRoomUpdated);
    socket.on('game:updated', onGameUpdated);

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('connect_error', onConnectError);
      socket.off('room:updated', onRoomUpdated);
      socket.off('game:updated', onGameUpdated);
      socket.disconnect();
      socketRef.current = null;
    };
  }, [session, configured]);

  async function submitAuth(event: FormEvent) {
    event.preventDefault();
    setError('');
    setNotice('');
    if (!configured) {
      setError('Add the Supabase URL, publishable key and game server URL to the frontend environment.');
      return;
    }
    setBusy(true);
    try {
      const next = await authRequest(isSignup ? 'signup' : 'token?grant_type=password', {
        email: email.trim(),
        password,
      });
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(next));
      setSession(next);
      setNotice('Signed in successfully.');
      setPassword('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Authentication failed');
    } finally {
      setBusy(false);
    }
  }

  async function roomRequest(event: 'room:create' | 'room:join', payload: unknown) {
    const socket = socketRef.current;
    if (!socket?.connected) {
      setError('Connecting to the game server. Try again in a moment.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    const result = await emitAck<Room>(socket, event, payload);
    setBusy(false);
    if (!result.ok) {
      setError(messageFor(result.error));
      return;
    }
    roomCodeRef.current = result.data.code;
    sessionStorage.setItem(ROOM_KEY, result.data.code);
    setRoom(result.data);
    setGame(null);
    setNotice(event === 'room:create' ? 'Room created. Share the code with your friends.' : 'You joined the room.');
  }

  async function startGame() {
    const socket = socketRef.current;
    if (!socket || !room) return;
    setBusy(true);
    setError('');
    const result = await emitAck<GameView>(socket, 'game:start', { code: room.code });
    setBusy(false);
    if (!result.ok) {
      setError(messageFor(result.error));
      return;
    }
    setGame(result.data);
  }

  async function sendAction(action: Record<string, unknown>) {
    const socket = socketRef.current;
    if (!socket || !game || !room) return;
    setBusy(true);
    setError('');
    const result = await emitAck<GameView>(socket, 'game:action', {
      code: room.code,
      expectedVersion: game.version,
      idempotencyKey: crypto.randomUUID(),
      action,
    });
    setBusy(false);
    if (!result.ok) {
      setError(messageFor(result.error));
      const refreshed = await emitAck<GameView>(socket, 'game:get', { code: room.code });
      if (refreshed.ok) setGame(refreshed.data);
      return;
    }
    setGame(result.data);
  }

  function leaveRoom() {
    const socket = socketRef.current;
    if (socket && room) {
      void emitAck(socket, 'room:leave', { code: room.code }).then((result) => {
        if (!result.ok) setError(messageFor(result.error));
      });
    }
    roomCodeRef.current = null;
    sessionStorage.removeItem(ROOM_KEY);
    setRoom(null);
    setGame(null);
    setNotice('');
  }

  function signOut() {
    socketRef.current?.disconnect();
    sessionStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(ROOM_KEY);
    roomCodeRef.current = null;
    setSession(null);
    setRoom(null);
    setGame(null);
    setConnected(false);
    setError('');
    setNotice('');
  }

  if (!configured) {
    return <main className="auth-shell"><p className="eyebrow">CARDS ARENA · SETUP REQUIRED</p><h1>Connect the game services</h1><p className="muted">Configure <code>VITE_SUPABASE_URL</code>, <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> and <code>VITE_GAME_SERVER_URL</code> in the frontend environment, then restart the dev server or redeploy.</p></main>;
  }

  if (!session) {
    return (
      <main className="auth-shell">
        <p className="eyebrow">CARDS ARENA · PRIVATE TABLES</p>
        <h1>Play with your people.</h1>
        <p className="muted">Create a secure account, invite friends and play at a server-authoritative table.</p>
        <form className="auth-card" onSubmit={submitAuth}>
          <h2>{isSignup ? 'Create your account' : 'Welcome back'}</h2>
          <label>Email<input type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
          <label>Password<input type="password" autoComplete={isSignup ? 'new-password' : 'current-password'} minLength={6} required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
          {error && <p className="error" role="alert">{error}</p>}
          {notice && <p className="notice" role="status">{notice}</p>}
          <button className="primary wide" disabled={busy}>{busy ? 'Please wait…' : isSignup ? 'Create account' : 'Sign in'}</button>
          <button type="button" className="link-button" onClick={() => { setIsSignup(!isSignup); setError(''); setNotice(''); }}>{isSignup ? 'Already have an account? Sign in' : 'New here? Create an account'}</button>
        </form>
      </main>
    );
  }

  const isHost = Boolean(room && session.user.id === room.hostUserId);
  const myPlayer = game?.players.find((player) => player.isYou);
  const myTurn = Boolean(game && game.phase === 'betting' && myPlayer?.id === game.turnPlayerId);
  const legal = myTurn ? game?.legalActions : null;
  const turnSecondsRemaining = game?.turnDeadlineAt
    ? Math.max(0, Math.ceil((game.turnDeadlineAt - clock) / 1_000))
    : null;

  return (
    <main className="app-shell">
      <header className="topbar">
        <div><p className="eyebrow">CARDS ARENA</p><h1>Private tables</h1></div>
        <div className="account"><span>{connected ? '● Connected' : '○ Connecting'} · {session.user.email}</span><button onClick={signOut}>Sign out</button></div>
      </header>

      {error && <p className="error" role="alert">{error}</p>}
      {notice && <p className="notice" role="status">{notice}</p>}

      {!room && (
        <section className="lobby-card">
          <h2>Find your table</h2>
          <p className="muted">Create a private room or enter a six-character invite code from a friend.</p>
          <button className="primary" disabled={!connected || busy} onClick={() => void roomRequest('room:create', { maxPlayers: 6 })}>Create room</button>
          <div className="join-row">
            <input aria-label="Room invite code" maxLength={6} placeholder="INVITE CODE" value={inviteCode} onChange={(event) => setInviteCode(event.target.value.toUpperCase().replace(/[^A-HJ-NP-Z2-9]/g, ''))} />
            <button disabled={!connected || busy || inviteCode.length !== 6} onClick={() => void roomRequest('room:join', { code: inviteCode })}>Join room</button>
          </div>
        </section>
      )}

      {room && !game && (
        <section className="lobby-card">
          <div className="room-heading"><div><p className="eyebrow">ROOM INVITE CODE</p><h2 className="room-code">{room.code}</h2><p className="muted tiny">Share this code with up to {room.maxPlayers - 1} friends.</p></div><button onClick={() => void navigator.clipboard.writeText(room.code).then(() => setNotice('Invite code copied.')).catch(() => setError('Clipboard access was blocked.'))}>Copy code</button></div>
          <div className="room-players">
            {room.players.map((player) => <div className="room-player" key={player.userId}><span className="avatar">{player.seat + 1}</span><div><b>{player.userId === room.hostUserId ? 'Host' : `Player ${player.seat + 1}`}</b><small>Seat {player.seat + 1}{player.userId === session.user.id ? ' · You' : ''}</small></div></div>)}
            {Array.from({ length: Math.max(0, room.maxPlayers - room.players.length) }, (_, index) => <div className="room-player" key={`empty-${index}`}><span className="avatar">+</span><div><b>Waiting for player</b><small>Open seat</small></div></div>)}
          </div>
          {isHost ? <button className="primary" disabled={busy || room.players.length < 2} onClick={() => void startGame()}>Start game</button> : <p className="muted">Waiting for the host to start the game…</p>}
          <button onClick={leaveRoom}>Leave room</button>
        </section>
      )}

      {game && room && (
        <section className="game-shell">
          <div className="game-heading"><div><p className="eyebrow">ROOM {room.code}</p><h2>{game.phase === 'complete' ? 'Round complete' : 'Teen Patti table'}</h2></div><div className="pot-box"><small>Current pot</small><strong>{game.pot}</strong><small>Blind stake {game.currentBlindStake}</small></div></div>
          <div className="game-table">
            <div className="table-center"><span>TABLE POT</span><strong>{game.pot}</strong><small>{game.phase === 'complete' ? 'HAND REVEALED' : `TURN · SEAT ${game.turnPlayerId + 1}`}</small></div>
            <div className="player-grid">
              {game.players.map((player) => {
                const winner = game.result?.winners.includes(player.id) ?? false;
                const activeTurn = game.phase === 'betting' && player.id === game.turnPlayerId;
                return <article className={`player-seat${player.isYou ? ' self' : ''}${activeTurn ? ' active-turn' : ''}${player.status === 'folded' || player.status === 'eliminated' ? ' folded' : ''}`} key={player.id}>
                  <div className="cards">{player.status !== 'eliminated' && [0, 1, 2].map((index) => <CardView key={index} card={player.cards?.[index]} />)}</div>
                  <b>{player.isYou ? 'You' : player.name}</b><span>{player.chips.toLocaleString()} chips</span>
                  <small>{winner ? 'Winner' : player.status === 'folded' ? 'Packed' : player.status === 'eliminated' ? 'Out' : activeTurn ? 'Playing now' : player.mode === 'seen' ? 'Seen' : 'Blind'}</small>
                </article>;
              })}
            </div>
          </div>
          <div className="action-panel">
            <div><h3>{game.phase === 'complete' ? 'Hand settled' : myTurn ? 'Your turn' : 'Waiting for your turn'}</h3><p className="muted tiny">{game.phase === 'complete' ? `Winner: ${game.result?.winners.map((id) => game.players.find((player) => player.id === id)?.name ?? `Seat ${id + 1}`).join(', ')} · ${game.result?.pot ?? 0} chips` : myTurn ? `Choose an action. The server validates every move.${turnSecondsRemaining !== null ? ` · ${turnSecondsRemaining}s remaining` : ''}` : `Seat ${game.turnPlayerId + 1} is playing.`}</p></div>
            {game.phase === 'betting' && <div className="actions">
              {legal?.canView && <button disabled={busy} onClick={() => void sendAction({ type: 'view' })}>View cards</button>}
              {legal?.canPack && <button disabled={busy} onClick={() => void sendAction({ type: 'pack' })}>Pack</button>}
              {legal?.canChaal && <button className="primary" disabled={busy} onClick={() => void sendAction({ type: 'chaal' })}>Chaal</button>}
              {legal?.canRaise && legal.nextRaiseStake !== null && <button disabled={busy} onClick={() => void sendAction({ type: 'raise', toBlindStake: legal.nextRaiseStake! })}>Raise to {legal.nextRaiseStake}</button>}
              {legal?.canShow && <button disabled={busy} onClick={() => void sendAction({ type: 'show' })}>Show</button>}
              {legal?.sideshowTargets.map((target) => <button key={target} disabled={busy} onClick={() => void sendAction({ type: 'sideshow', targetPlayerId: target })}>Sideshow · Seat {target + 1}</button>)}
              {!myTurn && <button disabled>Waiting…</button>}
            </div>}
            {game.phase === 'complete' && <button onClick={leaveRoom}>Return to lobby</button>}
          </div>
        </section>
      )}
    </main>
  );
}
