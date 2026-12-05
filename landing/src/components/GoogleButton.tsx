"use client";

import { useEffect, useRef, useState } from "react";
import Script from "next/script";

// Same Google OAuth *Web* client the app uses as serverClientId; the server
// verifies ID tokens against it. The site's origin must be listed under
// "Authorized JavaScript origins" for this client in Google Cloud Console.
const GOOGLE_CLIENT_ID =
  process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ??
  "484047874388-53lrv3vjscls2nfooiq1nb6a6l1a4b6v.apps.googleusercontent.com";

type GoogleId = {
  accounts: {
    id: {
      initialize: (o: { client_id: string; callback: (r: { credential: string }) => void }) => void;
      renderButton: (el: HTMLElement, o: Record<string, unknown>) => void;
    };
  };
};

/** Google Identity Services button; calls onCredential with the ID token. */
export default function GoogleButton({
  onCredential,
  text = "continue_with",
  width = 320,
}: {
  onCredential: (idToken: string) => void;
  text?: "signin_with" | "signup_with" | "continue_with";
  width?: number;
}) {
  const [ready, setReady] = useState(false);
  const el = useRef<HTMLDivElement>(null);
  const cb = useRef(onCredential);
  useEffect(() => {
    cb.current = onCredential;
  }, [onCredential]);

  useEffect(() => {
    const g = (window as unknown as { google?: GoogleId }).google;
    if (!ready || !g || !el.current) return;
    g.accounts.id.initialize({
      client_id: GOOGLE_CLIENT_ID,
      callback: ({ credential }) => cb.current(credential),
    });
    g.accounts.id.renderButton(el.current, {
      theme: "outline",
      size: "large",
      shape: "pill",
      text,
      width,
    });
  }, [ready, text, width]);

  return (
    <>
      <Script
        src="https://accounts.google.com/gsi/client"
        strategy="afterInteractive"
        onLoad={() => setReady(true)}
        onReady={() => setReady(true)}
      />
      <div ref={el} className="min-h-[44px] flex justify-center" />
    </>
  );
}
