"use client";

// Same flow as the app's login screen: one page with a Sign In / Sign Up
// toggle, email + password (name on sign up), and Continue with Google.
// Signed-in users go straight to the feed.
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import GoogleButton from "@/components/GoogleButton";
import { getToken, signIn, signInWithGoogle, signUp } from "@/lib/session";

/** Where to go after signing in: ?next=/some/page (same site only), else the feed. */
function nextPath() {
  const next = new URLSearchParams(window.location.search).get("next") ?? "";
  return next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/login") ? next : "/feed";
}

export default function LoginPage() {
  const router = useRouter();
  const [isRegister, setIsRegister] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (getToken()) {
      router.replace(nextPath());
      return;
    }
    // /login?mode=signup opens on the Sign Up tab.
    if (new URLSearchParams(window.location.search).get("mode") === "signup") setIsRegister(true);
  }, [router]);

  async function run(fn: () => Promise<unknown>) {
    setError(null);
    setBusy(true);
    try {
      await fn();
      router.replace(nextPath());
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    // Same rules as the app's form validators.
    if (isRegister && !name.trim()) return setError("Name is required");
    if (!email.includes("@")) return setError("Enter a valid email");
    if (!password) return setError("Password is required");
    if (isRegister && password.length < 6) return setError("Password must be at least 6 characters");
    run(() =>
      isRegister ? signUp(name.trim(), email.trim(), password) : signIn(email.trim(), password),
    );
  }

  const switchTo = (register: boolean) => {
    setIsRegister(register);
    setError(null);
  };

  const input =
    "w-full rounded-2xl hairline bg-white px-4 py-3.5 text-[15px] outline-none focus:border-primary focus:ring-2 focus:ring-primary/15 transition";

  return (
    <main className="flex-1 min-h-screen flex items-center justify-center px-6 py-12 bg-surface relative overflow-hidden">
      <div className="absolute inset-0 grid-bg opacity-60" />
      <div className="relative w-full max-w-[380px]">
        <Link href="/" className="block text-center" aria-label="BAYAAZ — home">
          <span
            lang="ur"
            dir="rtl"
            className="font-[family-name:var(--font-naskh)] text-[64px] leading-none font-bold text-primary"
          >
            بیاض
          </span>
        </Link>
        <p className="mt-3 text-center text-[15px] font-medium text-on-surface-variant">
          {isRegister ? "Create your account" : "Welcome back"}
        </p>

        <div role="tablist" className="mt-8 grid grid-cols-2 p-1 rounded-full bg-surface-container hairline">
          {[
            [false, "Sign In"],
            [true, "Sign Up"],
          ].map(([reg, label]) => (
            <button
              key={String(label)}
              type="button"
              role="tab"
              aria-selected={isRegister === reg}
              onClick={() => switchTo(reg as boolean)}
              className={`rounded-full py-2.5 text-sm font-semibold transition-colors ${
                isRegister === reg ? "bg-primary text-on-primary shadow-sm" : "text-outline hover:text-primary"
              }`}
            >
              {label as string}
            </button>
          ))}
        </div>

        {error ? (
          <p
            role="alert"
            className="mt-5 rounded-xl border border-red-300 bg-red-50 px-3 py-2.5 text-[13px] font-medium text-red-700"
          >
            {error}
          </p>
        ) : null}

        <form onSubmit={onSubmit} noValidate className="mt-5 space-y-3">
          {isRegister ? (
            <input
              aria-label="Full name"
              placeholder="Full name"
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={input}
            />
          ) : null}
          <input
            type="email"
            aria-label="Email address"
            placeholder="Email address"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={input}
          />
          <div className="relative">
            <input
              type={showPassword ? "text" : "password"}
              aria-label="Password"
              placeholder="Password"
              autoComplete={isRegister ? "new-password" : "current-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={`${input} pr-16`}
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-outline hover:text-primary px-2 py-1"
            >
              {showPassword ? "Hide" : "Show"}
            </button>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full mt-3 bg-primary text-on-primary rounded-2xl py-3.5 text-[15px] font-semibold hover:shadow-lg transition disabled:opacity-60"
          >
            {busy ? "Please wait…" : isRegister ? "Create Account" : "Sign In"}
          </button>
        </form>

        <div className="flex items-center gap-3 my-5 text-xs text-outline">
          <span className="flex-1 h-px bg-outline-variant/60" /> or{" "}
          <span className="flex-1 h-px bg-outline-variant/60" />
        </div>

        <GoogleButton
          text={isRegister ? "signup_with" : "continue_with"}
          onCredential={(t) => run(() => signInWithGoogle(t))}
        />

        <p className="mt-8 text-center text-xs text-outline">
          By continuing you agree to our{" "}
          <Link href="/terms" className="underline underline-offset-2">Terms</Link> and{" "}
          <Link href="/privacy" className="underline underline-offset-2">Privacy Policy</Link>.
        </p>
      </div>
    </main>
  );
}
