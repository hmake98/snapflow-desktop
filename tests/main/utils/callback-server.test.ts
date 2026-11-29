import http from "http";
import type { AddressInfo } from "net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CallbackServer } from "../../../main/utils/callback-server";

vi.mock("electron-log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const HOST = "127.0.0.1";

function occupyPort(): Promise<{ port: number; release: () => Promise<void> }> {
  const server = http.createServer();
  return new Promise((resolve) => {
    server.listen(0, HOST, () => {
      resolve({
        port: (server.address() as AddressInfo).port,
        release: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

describe("CallbackServer", () => {
  let callbacks: CallbackServer | undefined;

  afterEach(() => callbacks?.close());

  it("explains a port clash and listens once the port is free", async () => {
    const other = await occupyPort();
    callbacks = new CallbackServer(
      (_req, res) => res.end("received"),
      other.port,
      HOST
    );

    await expect(callbacks.ensureListening()).rejects.toThrow(
      `Port ${other.port} is being used by another app`
    );

    await other.release();
    await callbacks.ensureListening();
    const response = await fetch(`http://${HOST}:${other.port}/`);

    expect(await response.text()).toBe("received");
  });

  it("can be asked to listen again while already listening", async () => {
    const free = await occupyPort();
    await free.release();
    callbacks = new CallbackServer((_req, res) => res.end(), free.port, HOST);

    await Promise.all([
      callbacks.ensureListening(),
      callbacks.ensureListening(),
    ]);

    await expect(callbacks.ensureListening()).resolves.toBeUndefined();
  });
});
