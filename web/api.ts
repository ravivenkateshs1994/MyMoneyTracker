export interface LocalStatus {
  pinSet: boolean;
  unlocked: boolean;
  storage: "supabase";
}

async function parse(response: Response): Promise<unknown> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = body && typeof body === "object" && "error" in body ? String((body as { error: string }).error) : "The local request failed.";
    throw new Error(error);
  }
  return body;
}

export async function localStatus(): Promise<LocalStatus> {
  return (await parse(await fetch("/api/status", { credentials: "include" }))) as LocalStatus;
}

export async function setupPin(pin: string): Promise<void> {
  await parse(
    await fetch("/api/setup-pin", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin }),
    }),
  );
}

export async function unlockPin(pin: string): Promise<void> {
  await parse(
    await fetch("/api/unlock", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin }),
    }),
  );
}

export async function lockApp(): Promise<void> {
  await parse(await fetch("/api/lock", { method: "POST", credentials: "include" }));
}
