"use client";

// Browser session shared by the public sign-in (/login, /feed) and the admin
// panel. It's the same JWT the mobile app gets from /api/auth/*, so one
// account works everywhere.
import { API_URL } from "@/lib/api";
import { clearMedia } from "@/lib/media";

const TOKEN_KEY = "bayaaz:token";
const USER_KEY = "bayaaz:user";
// Keys used by the admin panel before user sign-in existed.
const LEGACY = { token: "bayaaz:admin-token", user: "bayaaz:admin-user" };

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  avatar?: string | null;
  role: string;
};

function read(key: string, legacy: string): string | null {
  try {
    return localStorage.getItem(key) ?? localStorage.getItem(legacy);
  } catch {
    return null;
  }
}

export function getToken(): string | null {
  return read(TOKEN_KEY, LEGACY.token);
}

export function getStoredUser(): SessionUser | null {
  const raw = read(USER_KEY, LEGACY.user);
  try {
    return raw ? (JSON.parse(raw) as SessionUser) : null;
  } catch {
    return null;
  }
}

/** Tells the CSS which navbar to show (see components/Nav.tsx). */
function setAuthFlag(on: boolean) {
  if (typeof document === "undefined") return;
  if (on) document.documentElement.dataset.auth = "1";
  else delete document.documentElement.dataset.auth;
}

const USER_EVENT = "bayaaz:user";

export function saveSession(token: string, user: SessionUser) {
  setAuthFlag(true);
  try {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
    localStorage.removeItem(LEGACY.token);
    localStorage.removeItem(LEGACY.user);
  } catch {}
  // Let every header/menu on the page pick up a new name or avatar.
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(USER_EVENT, { detail: user }));
}

/** Calls `cb` whenever the signed-in user's details change. Returns an unsubscribe. */
export function onUserChange(cb: (user: SessionUser) => void): () => void {
  const handler = (e: Event) => cb((e as CustomEvent<SessionUser>).detail);
  window.addEventListener(USER_EVENT, handler);
  return () => window.removeEventListener(USER_EVENT, handler);
}

export function logout() {
  setAuthFlag(false);
  try {
    for (const k of [TOKEN_KEY, USER_KEY, LEGACY.token, LEGACY.user]) localStorage.removeItem(k);
  } catch {}
  // Drop this account's offline feed/saved cache and queued likes/saves.
  try {
    indexedDB.deleteDatabase("bayaaz-offline");
  } catch {}
  void clearMedia(); // downloaded recitations of the saved kalaams
}

const DEVICE_KEY = "bayaaz:device-id";

/**
 * Random id for this browser, so likes and reads from visitors without an
 * account count once each. Kept across sign-out (it identifies the browser,
 * not the person).
 */
export function getDeviceId(): string | null {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    return null;
  }
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const device = getDeviceId();
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(device ? { "X-Device-Id": device } : {}),
        ...(init.headers || {}),
      },
    });
  } catch {
    throw new ApiError(0, "Can't reach the server — check your connection and try again.");
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && token) logout();
    throw new ApiError(res.status, body?.message || `Request failed (${res.status})`);
  }
  return body as T;
}

type AuthResponse = { token: string; user: SessionUser };

function finish(data: AuthResponse) {
  saveSession(data.token, data.user);
  return data.user;
}

export async function signIn(email: string, password: string) {
  return finish(
    await apiFetch<AuthResponse>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  );
}

export async function signUp(name: string, email: string, password: string) {
  return finish(
    await apiFetch<AuthResponse>("/auth/register", {
      method: "POST",
      body: JSON.stringify({ name, email, password }),
    }),
  );
}

export async function signInWithGoogle(idToken: string) {
  return finish(
    await apiFetch<AuthResponse>("/auth/google", {
      method: "POST",
      body: JSON.stringify({ idToken }),
    }),
  );
}

/** Re-checks the stored token with the server; null when signed out/expired. */
export async function currentUser(): Promise<SessionUser | null> {
  const token = getToken();
  if (!token) return null;
  try {
    const { user } = await apiFetch<{ user: SessionUser }>("/auth/me");
    saveSession(token, user);
    return user;
  } catch (e) {
    // Offline / server asleep: keep the cached user rather than signing out.
    return e instanceof ApiError && e.status === 0 ? getStoredUser() : null;
  }
}

/** Update name and/or avatar (an https link, or null to remove it). */
export async function updateProfile(changes: { name?: string; avatar?: string | null }) {
  const token = getToken();
  if (!token) throw new ApiError(401, "Please sign in again.");
  const { user } = await apiFetch<{ user: SessionUser }>("/auth/me", {
    method: "PATCH",
    body: JSON.stringify(changes),
  });
  saveSession(token, user);
  return user;
}
