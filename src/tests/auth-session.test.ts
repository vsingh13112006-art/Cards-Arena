import { describe, expect, it, vi } from "vitest";
import {
  AuthRequestError,
  authRequest,
  isRefreshCredentialRejected,
  refreshAuthSession,
} from "../auth/session";

const response = (status: number, payload: unknown) => new Response(JSON.stringify(payload), { status });

describe("Supabase session handling", () => {
  it("normalizes token expiry from expires_in", async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(200, {
      access_token: "access",
      refresh_token: "refresh",
      expires_in: 3600,
      user: { id: "user-1" },
    }));
    const session = await authRequest("https://example.supabase.co", "public-key", "token?grant_type=password", {}, fetchMock);
    expect(session.expires_at).toBeGreaterThan(Math.floor(Date.now() / 1000));
    expect(session.user.id).toBe("user-1");
  });

  it("treats rejected refresh credentials as non-retryable", async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(400, {
      error: "invalid_grant",
      error_description: "Invalid Refresh Token: Already Used",
    }));
    await expect(authRequest("https://example.supabase.co", "public-key", "token?grant_type=refresh_token", {
      refresh_token: "old",
    }, fetchMock)).rejects.toBeInstanceOf(AuthRequestError);
    try {
      await authRequest("https://example.supabase.co", "public-key", "token?grant_type=refresh_token", {
        refresh_token: "old",
      }, fetchMock);
    } catch (error) {
      expect(isRefreshCredentialRejected(error)).toBe(true);
    }
  });

  it("retries transient server and network failures instead of expiring the session", async () => {
    const serverError = new AuthRequestError("Auth unavailable", 503, "server_error");
    const networkError = new AuthRequestError("Network unavailable", null, "NETWORK_ERROR");
    expect(isRefreshCredentialRejected(serverError)).toBe(false);
    expect(isRefreshCredentialRejected(networkError)).toBe(false);
  });

  it("rejects a refreshed session for a different user", async () => {
    const current = { access_token: "old", refresh_token: "refresh", expires_at: 1, user: { id: "user-1" } };
    const fetchMock = vi.fn().mockResolvedValue(response(200, {
      access_token: "new",
      refresh_token: "rotated",
      expires_in: 3600,
      user: { id: "user-2" },
    }));
    await expect(refreshAuthSession(current, "https://example.supabase.co", "public-key", fetchMock))
      .rejects.toMatchObject({ code: "SESSION_USER_MISMATCH" });
  });

  it("rejects malformed successful responses instead of entering an immediate refresh loop", async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(200, {
      access_token: "access",
      user: { id: "user-1" },
    }));
    await expect(authRequest("https://example.supabase.co", "public-key", "token?grant_type=password", {}, fetchMock))
      .rejects.toMatchObject({ code: "INVALID_AUTH_RESPONSE" });
  });
});
