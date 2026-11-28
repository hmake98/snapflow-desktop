import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  generateIssueId,
  resetCounter,
} from "../../../main/utils/id-generator";

describe("generateIssueId", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // Built from local-time parts so the expected ID is the same in any timezone.
    vi.setSystemTime(new Date(2026, 0, 5, 9, 7, 3));
    resetCounter();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("encodes the local date, time and a padded sequence number", () => {
    expect(generateIssueId()).toBe("SF-20260105-090703-0001");
  });

  it("gives different IDs to snaps created in the same second", () => {
    expect([generateIssueId(), generateIssueId()]).toEqual([
      "SF-20260105-090703-0001",
      "SF-20260105-090703-0002",
    ]);
  });

  it("starts the sequence again after a reset", () => {
    generateIssueId();
    resetCounter();

    expect(generateIssueId()).toBe("SF-20260105-090703-0001");
  });
});
