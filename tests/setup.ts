import { vi } from "vitest";

// Outside Electron, the real package only finds its binary, downloading it first
// after a clean install. Parallel test files then collide on that download.
// Suites that use Electron replace this with their own mock.
vi.mock("electron", () => ({
  app: undefined,
  safeStorage: undefined,
  shell: undefined,
}));
