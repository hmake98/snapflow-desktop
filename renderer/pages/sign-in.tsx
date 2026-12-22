import React, { useEffect, useState } from "react";
import Head from "next/head";
import { CenteredLayout } from "../components/layout";
import { GitHubIcon } from "../components/ui/BrandIcons";
import { Button } from "../components/ui/Button";
import { Input } from "../components/ui/Input";
import { useStore } from "../store/useStore";

type Form = "sign-in" | "sign-up" | "forgot";
type View = Form | "check-email" | "new-password" | "done";

const TITLES: Record<View, string> = {
  "sign-in": "Sign in to SnapFlow",
  "sign-up": "Create your account",
  forgot: "Reset your password",
  "check-email": "Check your email",
  "new-password": "Choose a new password",
  done: "Opening SnapFlow…",
};

export default function SignInPage() {
  const account = useStore((state) => state.account);
  const setAccount = useStore((state) => state.setAccount);
  const [form, setForm] = useState<Form>("sign-in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Links opened in the browser report their problems here
  useEffect(
    () =>
      window.api.onAccountError((message) => {
        setNotice("");
        setError(message);
      }),
    []
  );

  const view: View = account?.resetReady
    ? "new-password"
    : account?.status === "unverified"
      ? "check-email"
      : account?.status === "signed-out"
        ? form
        : "done";

  // A password typed for one step is never carried into the next
  useEffect(() => setPassword(""), [view]);

  // The emailed link was opened, so the notice about sending it is out of date
  useEffect(() => {
    if (!account?.resetReady) return;
    setError("");
    setNotice("");
  }, [account?.resetReady]);

  const show = (next: Form) => {
    setForm(next);
    setError("");
    setNotice("");
  };

  /** Run one request at a time; true when it worked. */
  const run = async (
    action: string,
    request: () => Promise<{ success: boolean; error?: string; data?: any }>,
    message = ""
  ): Promise<boolean> => {
    if (busy) return false;
    setBusy(action);
    setError("");
    setNotice("");
    try {
      const result = await request();
      if (!result.success) {
        setError(result.error || "Something went wrong. Try again.");
        return false;
      }
      if (result.data?.status) setAccount(result.data);
      setNotice(message);
      return true;
    } catch {
      setError("Something went wrong. Try again.");
      return false;
    } finally {
      setBusy("");
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (view === "sign-in") {
      await run("submit", () => window.api.signIn(email, password));
    } else if (view === "sign-up") {
      await run("submit", () => window.api.signUp(name, email, password));
    } else if (view === "forgot") {
      await run(
        "submit",
        () => window.api.requestPasswordReset(email),
        `If ${email.trim()} has an account, a reset link is on its way. Open it on this computer within an hour, with SnapFlow running.`
      );
    } else if (view === "new-password") {
      const changed = await run(
        "submit",
        () => window.api.resetPassword(password),
        "Your password is changed. Sign in with it now."
      );
      if (changed) setForm("sign-in");
    }
  };

  const checkVerified = () =>
    run("check", async () => {
      const result = await window.api.refreshAccount();
      return result.success && result.data.status === "unverified"
        ? {
            success: false,
            error:
              "Your address is not confirmed yet. Open the link in the email first.",
          }
        : result;
    });

  const leave = async () => {
    if (await run("leave", () => window.api.signOut())) show("sign-in");
  };

  const emailInput = (
    <Input
      name="email"
      type="email"
      label="Email"
      autoComplete="email"
      required
      value={email}
      onChange={(e) => setEmail(e.target.value)}
    />
  );

  const passwordInput = (isNew: boolean) => (
    <Input
      name="password"
      type="password"
      label={view === "new-password" ? "New password" : "Password"}
      autoComplete={isNew ? "new-password" : "current-password"}
      helperText={isNew ? "At least 8 characters." : undefined}
      minLength={isNew ? 8 : undefined}
      required
      value={password}
      onChange={(e) => setPassword(e.target.value)}
    />
  );

  const submitButton = (label: string) => (
    <Button type="submit" fullWidth isLoading={busy === "submit"}>
      {label}
    </Button>
  );

  const link = (label: string, onClick: () => void) => (
    <button
      type="button"
      onClick={onClick}
      className="text-sm text-blue-400 hover:text-blue-300 transition-colors"
    >
      {label}
    </button>
  );

  return (
    <>
      <Head>
        <title>Sign in – SnapFlow</title>
      </Head>
      <CenteredLayout maxWidth="sm">
        <h1 className="text-h2 mb-4 text-center">{TITLES[view]}</h1>

        {error && (
          <p role="alert" className="mb-4 text-sm text-red-400">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="mb-4 text-sm text-green-400">
            {notice}
          </p>
        )}

        {(view === "sign-in" || view === "sign-up") && (
          <>
            <Button
              variant="secondary"
              fullWidth
              leftIcon={<GitHubIcon className="w-4 h-4" />}
              isLoading={busy === "github"}
              onClick={() =>
                run(
                  "github",
                  () => window.api.signInWithGitHub(),
                  "Finish signing in with GitHub in your browser."
                )
              }
            >
              Continue with GitHub
            </Button>
            <p className="my-4 text-center text-xs text-gray-500">
              or use your email
            </p>
          </>
        )}

        {view === "check-email" ? (
          <div className="space-y-4">
            <p className="text-sm text-gray-300">
              Open the link sent to{" "}
              <strong className="text-gray-100">{account?.email}</strong> to
              confirm your address. Open it on this computer, with SnapFlow
              running.
            </p>
            <Button
              fullWidth
              isLoading={busy === "check"}
              onClick={checkVerified}
            >
              I have opened the link
            </Button>
            <Button
              variant="outline"
              fullWidth
              isLoading={busy === "resend"}
              onClick={() =>
                run(
                  "resend",
                  () => window.api.resendVerification(),
                  "A new link is on its way."
                )
              }
            >
              Send the email again
            </Button>
            <div className="text-center">
              {link("Use a different account", leave)}
            </div>
          </div>
        ) : (
          view !== "done" && (
            <form onSubmit={submit} className="space-y-4">
              {view === "sign-up" && (
                <Input
                  name="name"
                  label="Name"
                  autoComplete="name"
                  maxLength={128}
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              )}
              {view !== "new-password" && emailInput}
              {view !== "forgot" && passwordInput(view !== "sign-in")}
              {submitButton(
                {
                  "sign-in": "Sign in",
                  "sign-up": "Create account",
                  forgot: "Send reset link",
                  "new-password": "Change password",
                }[view]
              )}
              <div className="flex items-center justify-between">
                {view === "sign-in" && (
                  <>
                    {link("Create an account", () => show("sign-up"))}
                    {link("Forgot password?", () => show("forgot"))}
                  </>
                )}
                {(view === "sign-up" || view === "forgot") &&
                  link("Back to sign in", () => show("sign-in"))}
                {view === "new-password" && link("Back to sign in", leave)}
              </div>
            </form>
          )
        )}
      </CenteredLayout>
    </>
  );
}
