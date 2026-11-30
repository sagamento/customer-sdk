// github-app — signing in as a GitHub App whose private key lives only in
// AWS KMS (platform ADR 0087 D2, ADR 0089 D8). The same module as
// sagamento/workforce-agents' tools/github-app; each repository keeps its
// own copy, so neither depends on the other.
//
// It builds the App's JWT, has a signer sign it (KMS's
// RSASSA_PKCS1_V1_5_SHA_256, in each of the App's regions in turn), and
// trades the JWT for an installation token that lasts an hour. How to
// reach KMS is the caller's (app.ts).
//
// No npm packages, no network or AWS of its own: everything it reaches
// is passed in, so the tests need neither.

export type Signer = (message: Buffer, region: string) => Promise<Buffer>;
export type Fetch = typeof fetch;

// Which App, which installation, and where its key is.
export type AppIdentity = {
  clientId: string;
  installationId: string;
  keyAlias: string;
  // The primary key's region, then its replica's.
  regions: readonly string[];
  // GitHub asks every request to name its client.
  userAgent: string;
};

// What a token may do, narrower than the installation (GitHub: "Create
// an installation access token for an app"). Omitted, it has all of the
// installation's repositories and permissions.
export type TokenScope = {
  repositories?: readonly string[];
  permissions?: Readonly<Record<string, "read" | "write">>;
};

export const base64url = (data: Buffer | string): string =>
  Buffer.from(data).toString("base64url");

// The JWT's claims (GitHub: "Generating a JWT for a GitHub App"). iat is
// 60 seconds in the past against clock drift; exp is at most 10 minutes
// ahead, and kept at 9.
export function jwtSigningInput(nowSeconds: number, issuer: string): string {
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64url(JSON.stringify({ iat: nowSeconds - 60, exp: nowSeconds + 540, iss: issuer }));
  return `${header}.${claims}`;
}

// KMS returns an RSASSA-PKCS1-v1_5 signature as raw bytes, which is what
// RS256 puts in the JWT's third part.
export async function appJwt(app: AppIdentity, sign: Signer, nowSeconds: number): Promise<string> {
  const input = jwtSigningInput(nowSeconds, app.clientId);
  let lastError: unknown;
  for (const region of app.regions) {
    try {
      const signature = await sign(Buffer.from(input), region);
      return `${input}.${base64url(signature)}`;
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`KMS could not sign the App's JWT in ${app.regions.join(" or ")}: ${String(lastError)}`);
}

export async function installationToken(
  app: AppIdentity,
  sign: Signer,
  fetchFn: Fetch,
  nowSeconds: number,
  scope: TokenScope = {},
): Promise<string> {
  const jwt = await appJwt(app, sign, nowSeconds);
  const body: Record<string, unknown> = {};
  if (scope.repositories) body.repositories = scope.repositories;
  if (scope.permissions) body.permissions = scope.permissions;
  const response = await fetchFn(
    `https://api.github.com/app/installations/${app.installationId}/access_tokens`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${jwt}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": app.userAgent,
      },
      ...(Object.keys(body).length > 0 ? { body: JSON.stringify(body) } : {}),
    },
  );
  if (!response.ok) {
    throw new Error(`GitHub refused the App's JWT: ${response.status} ${await response.text()}`);
  }
  const result = (await response.json()) as { token?: unknown };
  if (typeof result.token !== "string" || result.token === "") {
    throw new Error("GitHub returned no installation token");
  }
  return result.token;
}
