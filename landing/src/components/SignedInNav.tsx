"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { AppHeader, BottomNav, type Tab } from "@/components/AppNav";
import { CATEGORIES } from "@/lib/api";
import { getStoredUser, onUserChange, type SessionUser } from "@/lib/session";

/** Category, person and library pages are what Explore shows. */
function tabFor(path: string): Tab | null {
  const first = path.split("/")[1] ?? "";
  if (first === "kalaams" || (CATEGORIES as readonly string[]).includes(first)) return "explore";
  return null;
}

/**
 * The signed-in navbar on public pages (shown instead of the public one when
 * <html data-auth="1">; see Nav.tsx and the script in app/layout.tsx).
 */
export default function SignedInNav() {
  const pathname = usePathname();
  const [user, setUser] = useState<SessionUser | null>(null);
  useEffect(() => {
    setUser(getStoredUser());
    return onUserChange(setUser);
  }, []);
  const tab = tabFor(pathname);
  return (
    <>
      <AppHeader tab={tab} user={user} className="fixed top-0 w-full" />
      <BottomNav tab={tab} />
    </>
  );
}
