import { createRequire } from "module";
import net from "net";
import { describe, expect, it } from "vitest";

type GetPortPlease = {
  getRandomPort: () => Promise<number>;
  waitForPort: (
    port: number,
    options: { delay: number; retries: number }
  ) => Promise<void>;
};

const localRequire = createRequire(import.meta.url);
// The copy nextron itself uses, so the check follows nextron's dependency.
const { getRandomPort, waitForPort } = createRequire(
  localRequire.resolve("nextron/package.json")
)("get-port-please") as GetPortPlease;
const { startupDelay } = localRequire("../../nextron.config.js") as {
  startupDelay?: number;
};

describe("npm run dev", () => {
  it("waits for a renderer that takes a few seconds to open its port", async () => {
    const port = await getRandomPort();
    const renderer = net.createServer();
    const opening = setTimeout(() => renderer.listen(port), 3_000);

    try {
      // nextron's dev command makes this call before starting Electron, and
      // stops with "Failed to start renderer process" when it rejects.
      await expect(
        waitForPort(port, { delay: 500, retries: (startupDelay ?? 0) / 500 })
      ).resolves.toBeUndefined();
    } finally {
      clearTimeout(opening);
      renderer.close();
    }
  }, 15_000);
});
