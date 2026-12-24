import { AuthThrottle, LOCK_MS, MAX_FAILURES, lockedMessage, memoryThrottleStore } from "../server/throttle";

function setup() {
  let now = Date.parse("2026-01-01T00:00:00Z");
  const throttle = new AuthThrottle(memoryThrottleStore(), () => now);
  return { throttle, advance: (ms: number) => (now += ms) };
}

describe("AuthThrottle", () => {
  test("locks a key after the maximum number of failures", async () => {
    const { throttle } = setup();
    for (let i = 0; i < MAX_FAILURES - 1; i += 1) await throttle.recordFailure("login:me");
    expect(await throttle.lockedForMs("login:me")).toBe(0);
    await throttle.recordFailure("login:me");
    expect(await throttle.lockedForMs("login:me")).toBe(LOCK_MS);
    expect(await throttle.lockedForMs("login:other")).toBe(0);
  });

  test("unlocks after the lock period", async () => {
    const { throttle, advance } = setup();
    for (let i = 0; i < MAX_FAILURES; i += 1) await throttle.recordFailure("mfa:me");
    advance(LOCK_MS + 1);
    expect(await throttle.lockedForMs("mfa:me")).toBe(0);
  });

  test("forgets old failures and resets on success", async () => {
    const { throttle, advance } = setup();
    for (let i = 0; i < MAX_FAILURES - 1; i += 1) await throttle.recordFailure("login:me");
    advance(LOCK_MS + 1);
    await throttle.recordFailure("login:me");
    expect(await throttle.lockedForMs("login:me")).toBe(0);

    for (let i = 0; i < MAX_FAILURES - 2; i += 1) await throttle.recordFailure("login:me");
    await throttle.clear("login:me");
    await throttle.recordFailure("login:me");
    expect(await throttle.lockedForMs("login:me")).toBe(0);
  });

  test("describes the wait in whole minutes", () => {
    expect(lockedMessage(1)).toBe("Too many attempts. Try again in 1 minute.");
    expect(lockedMessage(LOCK_MS)).toBe("Too many attempts. Try again in 15 minutes.");
  });
});
