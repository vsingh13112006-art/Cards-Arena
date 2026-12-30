export interface SupabaseAuthConfig {
  url?: string;
  publishableKey?: string;
}

export interface AuthenticatedUser {
  id: string;
}

type FetchLike = typeof fetch;

/**
 * Validate a Supabase access token against the Auth service.
 *
 * This deliberately uses the Auth user endpoint rather than decoding an
 * unverified JWT in the game server. The token is accepted only when Supabase
 * returns an authenticated user for it.
 */
export async function verifySupabaseAccessToken(
  accessToken: string,
  config: SupabaseAuthConfig,
  fetchImpl: FetchLike = fetch,
): Promise<AuthenticatedUser> {
  if (!config.url || !config.publishableKey) {
    throw new Error("AUTH_NOT_CONFIGURED");
  }

  if (!accessToken || accessToken.length > 16_384) {
    throw new Error("INVALID_ACCESS_TOKEN");
  }

  let authUrl: URL;
  try {
    authUrl = new URL("/auth/v1/user", config.url);
  } catch {
    throw new Error("AUTH_NOT_CONFIGURED");
  }

  let response: Response;
  try {
    response = await fetchImpl(authUrl, {
      method: "GET",
      headers: {
        apikey: config.publishableKey,
        authorization: `Bearer ${accessToken}`,
        accept: "application/json",
      },
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    throw new Error("AUTH_SERVICE_UNAVAILABLE");
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new Error("UNAUTHENTICATED");
    }
    throw new Error("AUTH_SERVICE_UNAVAILABLE");
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error("INVALID_AUTH_RESPONSE");
  }

  if (
    typeof payload !== "object" ||
    payload === null ||
    !("id" in payload) ||
    typeof payload.id !== "string" ||
    payload.id.length === 0
  ) {
    throw new Error("INVALID_AUTH_RESPONSE");
  }

  return { id: payload.id };
}
