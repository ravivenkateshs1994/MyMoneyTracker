export interface LocalStatus {
  userExists: boolean;
  unlocked: boolean;
  username: string | null;
  mfaEnabled: boolean;
  storage: "supabase";
}

export interface LoginResult {
  ok?: boolean;
  username?: string;
  mfaRequired?: boolean;
  mfaToken?: string;
}

export interface MfaSetupResult {
  secret: string;
  otpauthUri: string;
  qrDataUrl: string;
}

async function parse(response: Response): Promise<unknown> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error =
      body && typeof body === "object" && "error" in body
        ? String((body as { error: string }).error)
        : "The request failed.";
    throw new Error(error);
  }
  return body;
}

export async function localStatus(): Promise<LocalStatus> {
  return (await parse(await fetch("/api/status", { credentials: "include" }))) as LocalStatus;
}

export async function registerUser(username: string, password: string): Promise<void> {
  await parse(
    await fetch("/api/register", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    }),
  );
}

export async function loginUser(username: string, password: string): Promise<LoginResult> {
  return (await parse(
    await fetch("/api/login", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    }),
  )) as LoginResult;
}

export async function verifyMfaLogin(mfaToken: string, code: string): Promise<void> {
  await parse(
    await fetch("/api/mfa/verify", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mfaToken, code }),
    }),
  );
}

export async function startMfaSetup(): Promise<MfaSetupResult> {
  return (await parse(
    await fetch("/api/mfa/setup", {
      method: "POST",
      credentials: "include",
    }),
  )) as MfaSetupResult;
}

export async function enableMfa(code: string): Promise<void> {
  await parse(
    await fetch("/api/mfa/enable", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    }),
  );
}

export async function disableMfa(code: string): Promise<void> {
  await parse(
    await fetch("/api/mfa/disable", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    }),
  );
}

export async function lockApp(): Promise<void> {
  await parse(await fetch("/api/logout", { method: "POST", credentials: "include" }));
}
