import { afterEach, describe, expect, it, vi } from "vitest";
import { emitAckWithTimeout, shouldClearStoredRoom, type AckSocket } from "../realtime/socket-recovery";

afterEach(() => vi.useRealTimers());

describe("realtime recovery helpers", () => {
  it("resolves successful acknowledgements", async () => {
    const socket: AckSocket = {
      emit: (_event, _payload, callback) => callback?.({ ok: true, data: { version: 4 } }),
    };
    await expect(emitAckWithTimeout<{ version: number }>(socket, "game:get", { code: "ABC234" }))
      .resolves.toEqual({ ok: true, data: { version: 4 } });
  });

  it("times out when a disconnected socket never acknowledges", async () => {
    vi.useFakeTimers();
    const socket: AckSocket = { emit: () => undefined };
    const pending = emitAckWithTimeout(socket, "game:get", { code: "ABC234" }, 2_000);
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(pending).resolves.toEqual({ ok: false, error: "SERVER_TIMEOUT" });
  });

  it("ignores a late acknowledgement after timeout", async () => {
    vi.useFakeTimers();
    let acknowledge: ((value: unknown) => void) | undefined;
    const socket: AckSocket = {
      emit: (_event, _payload, callback) => { acknowledge = callback; },
    };
    const pending = emitAckWithTimeout(socket, "game:get", {}, 1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    acknowledge?.({ ok: true, data: "late" });
    await expect(pending).resolves.toEqual({ ok: false, error: "SERVER_TIMEOUT" });
  });

  it("clears stored room only for authoritative membership failures", () => {
    expect(shouldClearStoredRoom("ROOM_NOT_FOUND")).toBe(true);
    expect(shouldClearStoredRoom("NOT_ROOM_MEMBER")).toBe(true);
    expect(shouldClearStoredRoom("DATABASE_UNAVAILABLE")).toBe(false);
    expect(shouldClearStoredRoom("SERVER_TIMEOUT")).toBe(false);
  });
});
