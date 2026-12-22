export interface LocalStatus {
  userExists: boolean;
  unlocked: boolean;
  username: string | null;
  storage: "supabase";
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

export async function loginUser(username: string, password: string): Promise<void> {
  await parse(
    await fetch("/api/login", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    }),
  );
}

export async function lockApp(): Promise<void> {
  await parse(await fetch("/api/logout", { method: "POST", credentials: "include" }));
}
