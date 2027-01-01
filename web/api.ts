import type { PersonalLedgerState } from "../src/core/types";

export interface LocalStatus {
  userExists: boolean;
  unlocked: boolean;
  username: string | null;
  mfaEnabled: boolean;
  storage: "supabase";
  pinConfigured?: boolean;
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

export async function resetPasswordWithMfa(username: string, code: string, newPassword: string): Promise<void> {
  await parse(
    await fetch("/api/auth/reset-password", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, code, newPassword }),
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

export async function setupPin(pin: string): Promise<void> {
  await parse(
    await fetch("/api/pin/setup", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin }),
    }),
  );
}

export async function verifyPin(pin: string): Promise<PersonalLedgerState> {
  const result = (await parse(
    await fetch("/api/pin/verify", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin }),
    }),
  )) as { ok: boolean; ledger: PersonalLedgerState };
  return result.ledger;
}

export async function lockApp(signOut = false): Promise<void> {
  await parse(
    await fetch(signOut ? "/api/logout" : "/api/lock", {
      method: "POST",
      credentials: "include",
    }),
  );
}

export interface PushStatusResult {
  supported: boolean;
  subscribed: boolean;
  permission: NotificationPermission | "unsupported";
}

function pushSupported(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) outputArray[i] = rawData.charCodeAt(i);
  return outputArray;
}

async function pushRegistration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration("/sw.js");
  if (existing) return existing;
  return navigator.serviceWorker.register("/sw.js");
}

export async function pushStatus(): Promise<PushStatusResult> {
  if (!pushSupported()) return { supported: false, subscribed: false, permission: "unsupported" };
  const registration = await pushRegistration();
  const subscription = await registration.pushManager.getSubscription();
  return { supported: true, subscribed: subscription != null, permission: Notification.permission };
}

export async function subscribePush(): Promise<void> {
  if (!pushSupported()) {
    throw new Error("Push notifications are not supported in this browser. On iPhone, add MyMoneyTracker to your Home Screen first, then turn this on.");
  }
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    throw new Error("Notification permission was not granted. Allow notifications for MyMoneyTracker in your browser settings, then try again.");
  }
  const { publicKey } = (await parse(
    await fetch("/api/push/vapid-public-key", { credentials: "include" }),
  )) as { publicKey: string };
  const registration = await pushRegistration();
  const existing = await registration.pushManager.getSubscription();
  const subscription =
    existing ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource,
    }));
  await parse(
    await fetch("/api/push/subscribe", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subscription: subscription.toJSON() }),
    }),
  );
}

export async function unsubscribePush(): Promise<void> {
  if (!pushSupported()) return;
  const registration = await pushRegistration();
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return;
  const endpoint = subscription.endpoint;
  await parse(
    await fetch("/api/push/unsubscribe", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint }),
    }),
  ).catch(() => undefined);
  await subscription.unsubscribe();
}
