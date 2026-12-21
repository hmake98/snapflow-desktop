import { describe, expect, it } from "vitest";
import {
  REDACTED,
  redactContext,
  redactText,
} from "../../../../main/services/capture-context/redaction";
import type { CaptureContext } from "../../../../main/services/capture-context/types";

// Fake values in the shape of real ones, built here so that no token-shaped
// text is kept in the repository.
const GITHUB_TOKEN = ["ghp", "Ab1".repeat(12)].join("_");
const JWT = [
  "eyJ" + "Ab1".repeat(4),
  "eyJ" + "Cd2".repeat(5),
  "Ef3".repeat(8),
].join(".");

describe("redactText", () => {
  it.each([
    ["Authorization: Bearer abcdef123456", "Authorization: " + REDACTED],
    ["curl -H 'Bearer abc.def-ghi_123'", "curl -H 'Bearer " + REDACTED + "'"],
    [`token ${GITHUB_TOKEN} leaked`, `token ${REDACTED} leaked`],
    [`key ${"AKIA" + "ABCD2345".repeat(2)} here`, `key ${REDACTED} here`],
    [`session ${JWT}`, `session ${REDACTED}`],
    [
      "https://shop.test/reset?token=s3cr3t&page=2",
      `https://shop.test/reset?token=${REDACTED}&page=2`,
    ],
    ["api_key=abc123", `api_key=${REDACTED}`],
    ["password: hunter22", `password: ${REDACTED}`],
    ["Signed in as jane.doe@example.com", `Signed in as ${REDACTED}`],
    ["Card 4111 1111 1111 1111 declined", `Card ${REDACTED} declined`],
    ["id 4111-1111-1111-1111", `id ${REDACTED}`],
    ['{"password":"hunter22"}', `{"password":"${REDACTED}"}`],
    ['{"access_token": "abc123def456"}', `{"access_token": "${REDACTED}"}`],
    ['{"Authorization":"abc123def456"}', `{"Authorization":"${REDACTED}"}`],
    ["client_secret: abcdef123456", `client_secret: ${REDACTED}`],
    ["DB_PASSWORD: hunter22abc", `DB_PASSWORD: ${REDACTED}`],
    ["password = hunter22", `password = ${REDACTED}`],
    ['password = "correct horse battery"', `password = "${REDACTED}"`],
    ["/cb?code=abc123", `/cb?code=${REDACTED}`],
    ["connect.sid=abc123", `connect.sid=${REDACTED}`],
    ["PHPSESSID=abc123", `PHPSESSID=${REDACTED}`],
    ["Authorization: ApiKey VnVhQ2ZHY0JDZGJr", `Authorization: ${REDACTED}`],
    ["Proxy-Authorization: Bot abc.def", `Proxy-Authorization: ${REDACTED}`],
    [
      'Authorization: Digest username="jane", nonce="abc", response="def"',
      `Authorization: ${REDACTED}`,
    ],
    [
      "curl -H 'Authorization: Bot abc.def' https://shop.test",
      `curl -H 'Authorization: ${REDACTED}' https://shop.test`,
    ],
    [
      '{"Authorization":"ApiKey abcdef","page":2}',
      `{"Authorization":"${REDACTED}","page":2}`,
    ],
    [
      "postgres://admin:s3cretpw@localhost:5432/db",
      `postgres://admin:${REDACTED}@localhost:5432/db`,
    ],
    ["redis://:s3cretpw@cache:6379", `redis://:${REDACTED}@cache:6379`],
    ["sent Basic dXNlcjpwYXNz", `sent Basic ${REDACTED}`],
  ])("redacts %s", (input, expected) => {
    const result = redactText(input);
    expect(result.text).toBe(expected);
    expect(result.count).toBe(1);
  });

  it.each([
    "Checkout – MyShop · Google Chrome",
    "Code: Welcome — my-project",
    "Order 1234567890123 shipped",
    "localhost:3000/products?page=2&sort=price",
    "release-notes-for-the-autumn-update-2026",
    "Basic Settings - Google Chrome",
    "the basic checkout flow is broken",
    "Bearer capability missing",
    "Basic drag-and-drop",
    "We only ship the basic checkout.",
    "?design=v2&side=left&author=sam&zipcode=380001",
    "broke in eb775524ad9c6df8db824e1dfa6a84ca6c2e8d52",
    "at refresh (src/token.js:120:4517)",
    "if (token === undefined) return",
  ])("leaves ordinary text alone: %s", (input) => {
    expect(redactText(input)).toEqual({ text: input, count: 0 });
  });

  it("counts every value it replaces and does not redact twice", () => {
    const once = redactText("a@b.io and c@d.io, password=x1");
    expect(once.count).toBe(3);
    expect(redactText(once.text)).toEqual({ text: once.text, count: 0 });
  });
});

function context(overrides: Partial<CaptureContext> = {}): CaptureContext {
  return {
    schemaVersion: 1,
    capturedAt: "2026-12-20T10:00:00.000Z",
    environment: {
      os: "macOS 25.0.0",
      displays: [{ width: 1512, height: 982, scale: 2 }],
      locale: "en-US",
      appVersion: "1.3.0",
    },
    annotations: [],
    steps: [],
    console: [],
    network: [],
    logs: [],
    code: [],
    redactions: 0,
    ...overrides,
  };
}

describe("redactContext", () => {
  it("redacts every text field and records the count", () => {
    const result = redactContext(
      context({
        window: {
          app: "Google Chrome",
          title: "Inbox (jane@example.com)",
          url: "https://mail.test/?auth=abc123",
          bounds: { x: 0, y: 25, width: 800, height: 600 },
        },
        annotations: [
          {
            kind: "text",
            bounds: { x: 1, y: 2, width: 3, height: 4 },
            text: `uses ${GITHUB_TOKEN}`,
          },
        ],
        steps: [{ at: 5, action: "click", target: { label: "a@b.io" } }],
        console: [{ at: 1, level: "error", message: "secret=x", stack: JWT }],
        network: [{ at: 1, method: "GET", url: "/api?token=abc" }],
        logs: [{ file: "app.log", lines: ["user a@b.io", "ok"] }],
        note: "should show card 4111111111111111 masked",
      })
    );

    expect(result.redactions).toBe(9);
    expect(JSON.stringify(result)).not.toMatch(
      /example\.com|abc123|ghp_|a@b\.io|secret=x|eyJ|token=abc|4111/
    );
    expect(result.window?.bounds).toEqual({
      x: 0,
      y: 25,
      width: 800,
      height: 600,
    });
  });

  it("adds to an earlier count", () => {
    expect(
      redactContext(context({ note: "a@b.io", redactions: 2 })).redactions
    ).toBe(3);
  });
});
