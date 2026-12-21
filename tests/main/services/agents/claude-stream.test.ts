import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import {
  ClaudeStreamParser,
  type ClaudeStreamEvent,
} from "../../../../main/services/agents/claude-stream";

const streams = path.join(__dirname, "fake-claude", "streams");
const recorded = (name: string) =>
  fs.readFileSync(path.join(streams, `${name}.jsonl`), "utf8");

function parse(
  text: string,
  { exitCode = 0, stderr = "", expectStructured = false, chunk = 0 } = {}
) {
  const events: ClaudeStreamEvent[] = [];
  const parser = new ClaudeStreamParser((event) => events.push(event));
  if (chunk) {
    for (let i = 0; i < text.length; i += chunk) {
      parser.push(text.slice(i, i + chunk));
    }
  } else {
    parser.push(text);
  }
  const outcome = parser.finish(exitCode, stderr, expectStructured);
  return { outcome, events };
}

describe("ClaudeStreamParser", () => {
  it("returns the answer, structured output and usage of a finished run", () => {
    const { outcome } = parse(recorded("success"), { expectStructured: true });

    expect(outcome).toMatchObject({
      status: "done",
      sessionId: "5383a8ab-a95b-47ad-9b3b-2f76938d3cb9",
      result: "The button handler never recalculates the total.",
      structuredOutput: { cause: "total not recalculated" },
      numTurns: 2,
      usage: { inputTokens: 2, outputTokens: 8, cacheReadTokens: 649 },
    });
  });

  it("reports progress as the process works", () => {
    const { events } = parse(recorded("success"));

    expect(events).toEqual([
      {
        type: "started",
        sessionId: "5383a8ab-a95b-47ad-9b3b-2f76938d3cb9",
        model: "claude-haiku-5-5",
        version: "2.1.353",
      },
      { type: "tool", name: "Read" },
      {
        type: "text",
        text: "The button handler never recalculates the total.",
      },
      { type: "rate-limit", status: "allowed", resetsAt: 1797804600 },
    ]);
  });

  it("reads lines split across chunks", () => {
    const { outcome } = parse(recorded("success"), { chunk: 7 });

    expect(outcome.status).toBe("done");
  });

  it("skips lines that are not stream-json messages", () => {
    const { outcome } = parse(recorded("noisy"));

    expect(outcome).toMatchObject({ status: "done", result: "done" });
  });

  it("says Claude Code is signed out, with the sign-in step, not the raw CLI text", () => {
    const { outcome, events } = parse(recorded("signed-out"), { exitCode: 1 });

    expect(outcome).toMatchObject({
      status: "failed",
      reason: "signed-out",
      action: "sign-in",
      detail: "Not logged in · Please run /login",
    });
    expect(outcome.status === "failed" && outcome.message).toMatch(
      /signed out/
    );
    expect(events.some((e) => e.type === "text")).toBe(false);
  });

  it("reports a usage limit with its reset time", () => {
    const { outcome } = parse(recorded("usage-limit"), { exitCode: 1 });

    expect(outcome).toMatchObject({
      status: "failed",
      reason: "usage-limit",
      action: "wait",
      resetsAt: 1797804600,
    });
    expect(outcome.status === "failed" && outcome.message).toMatch(
      /usage limit\. It resets at /
    );
  });

  it("says when the reset time is unknown", () => {
    const text = JSON.stringify({
      type: "result",
      subtype: "success",
      is_error: true,
      result: "Rate limit reached",
    });
    const { outcome } = parse(text);

    expect(outcome.status === "failed" && outcome.message).toMatch(
      /resets later/
    );
  });

  it("stops at the turn limit", () => {
    expect(parse(recorded("max-turns")).outcome).toMatchObject({
      reason: "max-turns",
    });
  });

  it("reports an answer that never matched the schema", () => {
    expect(parse(recorded("invalid-output")).outcome).toMatchObject({
      reason: "invalid-output",
    });
  });

  it("treats a missing structured answer as invalid when one was asked for", () => {
    const text = JSON.stringify({
      type: "result",
      subtype: "success",
      is_error: false,
      result: "free text",
    });

    expect(parse(text, { expectStructured: true }).outcome).toMatchObject({
      reason: "invalid-output",
    });
  });

  it("reports an overloaded service as unavailable", () => {
    const text = [
      JSON.stringify({ type: "assistant", error: "overloaded", message: {} }),
      JSON.stringify({
        type: "result",
        subtype: "success",
        is_error: true,
        result: "API Error: Overloaded",
      }),
    ].join("\n");

    expect(parse(text).outcome).toMatchObject({ reason: "unavailable" });
  });

  it("reports a process that ended without a result as crashed, keeping stderr for details", () => {
    const { outcome } = parse(recorded("started"), {
      exitCode: 3,
      stderr: "segfault",
    });

    expect(outcome).toMatchObject({
      status: "failed",
      reason: "crashed",
      sessionId: "5383a8ab-a95b-47ad-9b3b-2f76938d3cb9",
    });
    expect(outcome.status === "failed" && outcome.detail).toBe(
      "exit code 3\nsegfault"
    );
  });

  it("keeps the sign-in reason even without a result line", () => {
    const lines = recorded("signed-out").split("\n").slice(0, 2).join("\n");

    expect(parse(lines, { exitCode: 1 }).outcome).toMatchObject({
      reason: "signed-out",
    });
  });
});
