import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import {
  AccountServerError,
  AppwriteAccountServer,
} from "../../../main/data/account-server";
import { appwriteConfig } from "../../../main/utils/dev-env";

const config = {
  endpoint: "https://fra.cloud.example.test/v1",
  projectId: "proj1",
};

function serverAnswering(
  body: unknown,
  { status = 200, headers = {} as Record<string, string> } = {}
) {
  const request = vi.fn(
    async (_url: string, _init: RequestInit) =>
      new Response(
        status === 204
          ? null
          : typeof body === "string"
            ? body
            : JSON.stringify(body),
        { status, headers }
      )
  );
  return {
    request,
    server: new AppwriteAccountServer(config, request as any),
  };
}

describe("the Appwrite account server", () => {
  it("takes the session from the cookie, which is the only place it appears", async () => {
    const { server, request } = serverAnswering(
      { $id: "s1", secret: "", expire: "2027-12-21T00:00:00.000+00:00" },
      {
        status: 201,
        headers: {
          "Set-Cookie":
            "a_session_proj1=fake-token%3D; path=/; secure; httponly",
        },
      }
    );

    expect(await server.createEmailSession("a@x.test", "pass word")).toEqual({
      token: "fake-token=",
      expiresAt: "2027-12-21T00:00:00.000+00:00",
    });
    const [url, init] = request.mock.calls[0];
    expect(url).toBe(
      "https://fra.cloud.example.test/v1/account/sessions/email"
    );
    expect(init.headers).toMatchObject({ "X-Appwrite-Project": "proj1" });
    expect(init.redirect).toBe("error");
  });

  it("falls back to the header sent when cookies are third-party", async () => {
    const { server } = serverAnswering(
      { expire: "2027-12-21T00:00:00.000+00:00" },
      {
        headers: {
          "X-Fallback-Cookies": JSON.stringify({ a_session_proj1: "abc" }),
        },
      }
    );

    expect((await server.createTokenSession("t1", "s")).token).toBe("abc");
  });

  it("does not accept a session answer without a session", async () => {
    const { server } = serverAnswering({ expire: "2027-12-21T00:00:00Z" });

    await expect(server.createEmailSession("a", "b")).rejects.toBeInstanceOf(
      AccountServerError
    );
  });

  it("reads the user, verified only when the server says so", async () => {
    const user = { $id: "u1", name: "Sam", email: "s@x.test" };

    expect(await serverAnswering(user).server.getUser("tok")).toEqual({
      id: "u1",
      name: "Sam",
      email: "s@x.test",
      verified: false,
    });
    const verified = serverAnswering({ ...user, emailVerification: true });
    expect((await verified.server.getUser("tok")).verified).toBe(true);
    expect(verified.request.mock.calls[0][1].headers).toMatchObject({
      "X-Appwrite-Session": "tok",
    });
  });

  it("explains a wrong password", async () => {
    const { server } = serverAnswering(
      { type: "user_invalid_credentials", message: "Invalid credentials." },
      { status: 401 }
    );

    await expect(server.createEmailSession("a", "b")).rejects.toThrow(
      "Wrong email or password."
    );
  });

  it("ends the session only when the server itself refuses it", async () => {
    const failure = (body: unknown, status: number) =>
      serverAnswering(body, { status })
        .server.getUser("tok")
        .catch((error) => error as AccountServerError);

    expect(
      await failure({ type: "general_unauthorized_scope" }, 401)
    ).toMatchObject({ endsSession: true });
    expect(await failure({ type: "user_blocked" }, 401)).toMatchObject({
      endsSession: true,
    });
    expect(await failure("<html>Proxy sign-in</html>", 401)).toMatchObject({
      endsSession: false,
    });
    expect(await failure({ type: "project_paused" }, 403)).toMatchObject({
      endsSession: false,
    });
  });

  it("treats no connection, and a Wi-Fi login page, as unreachable", async () => {
    const offline = new AppwriteAccountServer(config, (async () => {
      throw new TypeError("fetch failed");
    }) as any);
    const captive = serverAnswering("<html>Welcome</html>").server;

    for (const server of [offline, captive]) {
      await expect(server.getUser("tok")).rejects.toMatchObject({
        status: 0,
        endsSession: false,
      });
    }
  });

  it("accepts an empty answer to signing out", async () => {
    const { server } = serverAnswering("", { status: 204 });

    await expect(server.deleteSession("tok")).resolves.toBeUndefined();
  });

  it("builds the GitHub address with the state and the way back", () => {
    const url = new URL(
      new AppwriteAccountServer(config).gitHubSignInUrl(
        "http://localhost:3000/auth/account/github",
        "st4te"
      )
    );

    expect(url.origin + url.pathname).toBe(
      "https://fra.cloud.example.test/v1/account/tokens/oauth2/github"
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      project: "proj1",
      success: "http://localhost:3000/auth/account/github?state=st4te",
      failure: "http://localhost:3000/auth/account/github?state=st4te",
    });
  });
});

describe("AccountServerError in the app build", () => {
  it("is still recognised after compiling with the project's tsconfig", () => {
    const { config: tsconfig } = ts.parseConfigFileTextToJson(
      "tsconfig.json",
      readFileSync("tsconfig.json", "utf8")
    );
    const { outputText } = ts.transpileModule(
      readFileSync("main/data/account-server.ts", "utf8"),
      {
        compilerOptions: {
          ...ts.convertCompilerOptionsFromJson(tsconfig.compilerOptions, ".")
            .options,
          module: ts.ModuleKind.CommonJS,
        },
      }
    );
    const built: { AccountServerError?: typeof AccountServerError } = {};
    new Function("exports", outputText)(built);

    const error = new built.AccountServerError!(401, "user_unauthorized");

    expect(error).toBeInstanceOf(built.AccountServerError!);
    expect(error.endsSession).toBe(true);
  });
});

describe("appwriteConfig", () => {
  const env = {
    APPWRITE_ENDPOINT: "https://fra.cloud.example.test/v1/",
    APPWRITE_PROJECT_ID: "proj1",
  };

  it("prefers the environment over the values built in", () => {
    const builtIn = { endpoint: "https://built.in/v1", projectId: "built" };

    expect(appwriteConfig(env, builtIn)).toEqual(config);
    expect(appwriteConfig({}, builtIn)).toEqual(builtIn);
  });

  it("is off when a value is missing, or the address is not https", () => {
    expect(appwriteConfig({}, {})).toBeNull();
    expect(appwriteConfig({ ...env, APPWRITE_PROJECT_ID: "" }, {})).toBeNull();
    expect(appwriteConfig({ ...env, APPWRITE_ENDPOINT: "" }, {})).toBeNull();
    expect(
      appwriteConfig(
        { ...env, APPWRITE_ENDPOINT: "http://cloud.example.test/v1" },
        {}
      )
    ).toBeNull();
  });
});
