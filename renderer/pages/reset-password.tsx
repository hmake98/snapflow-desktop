import React, { useState } from "react";
import Head from "next/head";
import { useRouter } from "next/router";
import { CenteredLayout } from "../components/layout";
import { Button } from "../components/ui/Button";
import { Input } from "../components/ui/Input";
import { signOut } from "../utils/sign-out";

/** Reached from the link in a password reset email. */
export default function ResetPasswordPage() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (password !== confirmPassword) {
      setError("Passwords do not match");
      return;
    }
    setLoading(true);
    try {
      const result = await window.api.setNewPassword(password);
      if (result.success) {
        await router.push(result.data?.redirectTo || "/home");
        return;
      }
      setError(result.error || "Could not set the new password");
    } catch {
      setError("Could not set the new password");
    }
    setLoading(false);
  };

  const handleCancel = async () => {
    try {
      await signOut();
    } finally {
      await router.push("/auth");
    }
  };

  return (
    <>
      <Head>
        <title>Reset password – SnapFlow</title>
      </Head>

      <CenteredLayout maxWidth="md">
        <div className="mb-5">
          <h1 className="text-h1">Choose a new password</h1>
          <p className="text-caption mt-1">
            Set a new password for your SnapFlow account.
          </p>
        </div>

        {error && (
          <div className="mb-4 px-3 py-2 bg-red-500/10 border border-red-500/25 text-red-300 rounded-md text-xs">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3">
          <Input
            label="New password"
            id="password"
            type="password"
            autoComplete="new-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
          />
          <Input
            label="Confirm new password"
            id="confirmPassword"
            type="password"
            autoComplete="new-password"
            required
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="••••••••"
          />
          <Button
            type="submit"
            variant="primary"
            size="md"
            fullWidth
            isLoading={loading}
            className="mt-1"
          >
            Save new password
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="md"
            fullWidth
            disabled={loading}
            onClick={handleCancel}
          >
            Cancel and sign out
          </Button>
        </form>
      </CenteredLayout>
    </>
  );
}
