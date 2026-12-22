"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { getToken } from "@/lib/session";

/** Sends an existing session straight to the signed-in home/feed experience. */
export default function HomeAuthRedirect() {
  const router = useRouter();

  useEffect(() => {
    if (getToken()) router.replace("/feed");
  }, [router]);

  return null;
}
