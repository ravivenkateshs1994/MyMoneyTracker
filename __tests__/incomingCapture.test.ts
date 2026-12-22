import { captureTextFromUrl, captureUrlForMessage } from "../src/client/incomingCapture";

describe("Incoming Shortcut capture", () => {
  const sample = "INR 250.00 debited from A/c XX1234 on 21-12-2026 to VPA grocer@oksbi (UPI Ref 123456789012).";

  test("reads a URL-encoded bank message from the capture link", () => {
    expect(captureTextFromUrl(captureUrlForMessage(sample))).toBe(sample);
  });

  test("accepts the message query name used by some Shortcuts", () => {
    expect(captureTextFromUrl(`mymoneytracker://capture?message=${encodeURIComponent(sample)}`)).toBe(sample);
  });

  test("ignores links that are not a capture handoff", () => {
    expect(captureTextFromUrl(null)).toBeNull();
    expect(captureTextFromUrl("https://example.test/capture?text=hello")).toBeNull();
    expect(captureTextFromUrl("mymoneytracker://settings")).toBeNull();
    expect(captureTextFromUrl("mymoneytracker://capture")).toBeNull();
    expect(captureTextFromUrl("not a url")).toBeNull();
  });
});
