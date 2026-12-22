export const CAPTURE_SCHEME = "mymoneytracker";

export function captureTextFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== `${CAPTURE_SCHEME}:`) return null;
  const host = (parsed.hostname || parsed.host || "").toLowerCase();
  const path = parsed.pathname.replace(/^\/+|\/+$/g, "").toLowerCase();
  if (host !== "capture" && path !== "capture") return null;
  const raw = parsed.searchParams.get("text") ?? parsed.searchParams.get("message");
  if (!raw) return null;
  const text = raw.trim();
  return text.length > 0 ? text : null;
}

export function captureUrlForMessage(text: string): string {
  return `${CAPTURE_SCHEME}://capture?text=${encodeURIComponent(text)}`;
}
