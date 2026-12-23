// A stand-in for the `claude` CLI: answers --version and `auth status`, and
// replays a recorded stream-json file for `-p`. No test calls a real model.
// Usage: node fake-claude.cjs <scenario.json> [claude arguments...]
const fs = require("fs");
const path = require("path");

const [scenarioFile, ...args] = process.argv.slice(2);
const scenario = JSON.parse(fs.readFileSync(scenarioFile, "utf8"));

if (args.includes("--version")) {
  process.stdout.write(`${scenario.version ?? "2.1.353"} (Claude Code)\n`);
  process.exit(0);
}

// Like the real CLI, --setting-sources is accepted before `auth`, not after it.
const scoped = args[0] === "--setting-sources";
const command = scoped ? args.slice(2) : args;

if (command[0] === "auth" && command[1] === "status") {
  if (command.includes("--setting-sources")) {
    process.stderr.write("error: unknown option '--setting-sources'\n");
    process.exit(1);
  }
  let auth = scenario.auth ?? {
    loggedIn: true,
    authMethod: "claude.ai",
    email: "someone@example.com",
    orgId: "00000000-0000-0000-0000-000000000000",
  };
  // A sign-in kept in settings.json disappears when no settings are loaded.
  if (scenario.signInFromSettings && scoped && args[1] === "") {
    auth = { loggedIn: false, authMethod: "none" };
  }
  process.stdout.write(
    typeof auth === "string" ? auth : JSON.stringify(auth, null, 2)
  );
  process.exit(auth.loggedIn === false ? 1 : 0);
}

if (!args.includes("-p")) process.exit(2);

let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", async () => {
  if (scenario.record) {
    fs.writeFileSync(
      scenario.record,
      JSON.stringify({
        args,
        stdin: input,
        env: process.env,
        cwd: process.cwd(),
        pid: process.pid,
      })
    );
  }
  // `streams` replays one recording per run, in order, for retries.
  let stream = scenario.stream;
  if (scenario.streams) {
    const counter = `${scenarioFile}.count`;
    const count = fs.existsSync(counter)
      ? Number(fs.readFileSync(counter, "utf8"))
      : 0;
    fs.writeFileSync(counter, String(count + 1));
    stream = scenario.streams[Math.min(count, scenario.streams.length - 1)];
  }
  const lines = stream
    ? fs
        .readFileSync(
          path.join(__dirname, "streams", `${stream}.jsonl`),
          "utf8"
        )
        .split("\n")
        .filter(Boolean)
    : [];
  for (const line of lines) {
    process.stdout.write(`${line}\n`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  if (scenario.stderr) process.stderr.write(scenario.stderr);
  if (scenario.hang) {
    setInterval(() => undefined, 1000);
    return;
  }
  process.exit(scenario.exitCode ?? 0);
});
