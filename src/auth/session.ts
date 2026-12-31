export type AuthSession = {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  expires_at?: number;
  token_type?: string;
  user: { id: string; email?: string };
};

export class AuthRequestError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly code: string | null = null,
  ) {
    super(message);
    this.name = "AuthRequestError";
  }
}

type AuthPayload = Record<string, unknown> & {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  expires_at?: number;
  token_type?: string;
  user?: { id?: string; email?: string };
};

export async function authRequest(
  baseUrl: string,
  publishableKey: string,
  path: string,
  body: Record<string, string>,
  fetchImpl: typeof fetch = fetch,
): Promise<AuthSession> {
  let response: Response;
  try {
    response = await fetchImpl(`${baseUrl}/auth/v1/${path}`, {
      method: "POST",
      headers: {
        apikey: publishableKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw new AuthRequestError("Authentication service is unreachable.", null, "NETWORK_ERROR");
  }

  const payload = await response.json().catch(() => ({})) as AuthPayload;
  if (!response.ok) {
    const message = [
      payload.msg,
      payload.message,
      payload.error_description,
      payload.error,
    ].find((value): value is string => typeof value === "string" && value.length > 0);
    const code = [payload.error_code, payload.code, payload.error]
      .find((value): value is string => typeof value === "string" && value.length > 0);
    throw new AuthRequestError(message ?? "Authentication request failed.", response.status, code ?? null);
  }

  if (typeof payload.access_token !== "string" || payload.access_token.length === 0) {
    if (typeof payload.user?.id === "string" && payload.user.id.length > 0) {
      throw new AuthRequestError(
        "Account created. Check your email for the confirmation link, then sign in.",
        response.status,
        "EMAIL_CONFIRMATION_REQUIRED",
      );
    }
    throw new AuthRequestError("Authentication returned an incomplete session.", response.status, "INVALID_AUTH_RESPONSE");
  }
  if (typeof payload.user?.id !== "string" || payload.user.id.length === 0) {
    throw new AuthRequestError("Authentication returned an incomplete session.", response.status, "INVALID_AUTH_RESPONSE");
  }

  const expiresIn = typeof payload.expires_in === "number" && Number.isFinite(payload.expires_in) && payload.expires_in > 0
    ? payload.expires_in
    : null;
  const expiresAt = typeof payload.expires_at === "number" && Number.isFinite(payload.expires_at) && payload.expires_at > 0
    ? payload.expires_at
    : expiresIn !== null ? Math.floor(Date.now() / 1000) + expiresIn : null;

  if (expiresAt === null) {
    throw new AuthRequestError("Authentication response did not include a valid token expiry.", response.status, "INVALID_AUTH_RESPONSE");
  }

  return {
    access_token: payload.access_token,
    refresh_token: typeof payload.refresh_token === "string" ? payload.refresh_token : undefined,
    expires_in: expiresIn ?? undefined,
    expires_at: expiresAt,
    token_type: typeof payload.token_type === "string" ? payload.token_type : undefined,
    user: { id: payload.user.id, email: typeof payload.user.email === "string" ? payload.user.email : undefined },
  };
}

export function isRefreshCredentialRejected(error: unknown): boolean {
  if (!(error instanceof AuthRequestError)) return false;
  if (error.code === "SESSION_REFRESH_UNAVAILABLE" || error.code === "SESSION_USER_MISMATCH") return true;
  const code = error.code?.toLowerCase() ?? "";
  if (
    code === "invalid_grant" ||
    code === "refresh_token_not_found" ||
    code === "session_not_found" ||
    code === "refresh_token_already_used"
  ) return true;
  return error.status === 400 || error.status === 401 || error.status === 403;
}

export async function refreshAuthSession(
  current: AuthSession,
  baseUrl: string,
  publishableKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AuthSession> {
  if (!current.refresh_token) {
    throw new AuthRequestError("No refresh token is available.", null, "SESSION_REFRESH_UNAVAILABLE");
  }
  const refreshed = await authRequest(baseUrl, publishableKey, "token?grant_type=refresh_token", {
    refresh_token: current.refresh_token,
  }, fetchImpl);
  if (refreshed.user.id !== current.user.id) {
    throw new AuthRequestError("Refreshed session belongs to a different user.", null, "SESSION_USER_MISMATCH");
  }
  return refreshed;
}
