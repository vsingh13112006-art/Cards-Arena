import type { ServerAck } from "../shared/protocol";

export interface AckSocket {
  emit(event: string, payload: unknown, callback?: (result: unknown) => void): unknown;
}

/** Bound every request so a dropped acknowledgement cannot leave UI state pending forever. */
export function emitAckWithTimeout<T>(
  socket: AckSocket,
  event: string,
  payload: unknown,
  timeoutMs = 10_000,
): Promise<ServerAck<T>> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: ServerAck<T>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(
      () => finish({ ok: false, error: "SERVER_TIMEOUT" }),
      timeoutMs,
    );

    try {
      socket.emit(event, payload, (result) => {
        if (
          typeof result === "object" &&
          result !== null &&
          "ok" in result &&
          typeof result.ok === "boolean"
        ) {
          finish(result as ServerAck<T>);
        } else {
          finish({ ok: false, error: "INVALID_SERVER_ACK" });
        }
      });
    } catch {
      finish({ ok: false, error: "SOCKET_EMIT_FAILED" });
    }
  });
}

export function shouldClearStoredRoom(error: string): boolean {
  return error === "ROOM_NOT_FOUND" || error === "NOT_ROOM_MEMBER";
}
