"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import GoogleButton from "@/components/GoogleButton";
import { loginWithGoogle, loginWithPassword } from "@/lib/admin";

export default function AdminLogin() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<unknown>) {
    setError(null);
    setBusy(true);
    try {
      await fn();
      router.replace("/admin");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    run(() => loginWithPassword(email.trim(), password));
  }

  return (
    <div className="min-h-screen flex items-center justify-center px-4">
      <div className="w-full max-w-[360px] bg-white rounded-2xl hairline p-6 shadow-sm">
        <h1 className="text-2xl font-bold text-primary">BAYAAZ Admin</h1>
        <p className="text-sm text-on-surface-variant mt-1">Sign in with an admin account.</p>

        <div className="mt-6">
          <GoogleButton text="signin_with" onCredential={(t) => run(() => loginWithGoogle(t))} />
        </div>

        <div className="flex items-center gap-3 my-5 text-xs text-outline">
          <span className="flex-1 h-px bg-outline-variant/50" /> or <span className="flex-1 h-px bg-outline-variant/50" />
        </div>

        <form onSubmit={onSubmit} className="space-y-3">
          <input
            type="email"
            required
            autoComplete="email"
            placeholder="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full rounded-lg hairline px-3 py-2.5 bg-white"
          />
          <input
            type="password"
            required
            autoComplete="current-password"
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded-lg hairline px-3 py-2.5 bg-white"
          />
          <button
            type="submit"
            disabled={busy}
            className="w-full bg-primary text-on-primary rounded-lg py-2.5 font-semibold disabled:opacity-60"
          >
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
        {error ? <p className="mt-4 text-sm text-red-700" role="alert">{error}</p> : null}
      </div>
    </div>
  );
}
