/** @format */
"use client";

import { useCallback, useEffect, useState } from "react";
import { useSession, signOut } from "next-auth/react";

const AUTH_EVENT = "tavani-auth-change";
const STUDIO_EVENT = "tavani-studio-auth-change";
export const LAST_ACTIVITY_KEY = "tavani_last_activity";
export const INACTIVITY_TIMEOUT_MS = 2 * 60 * 1000; // 2 minutes
export const INACTIVITY_WARNING_MS = 30 * 1000; // Show warning in final 30 seconds

const memoryStorage =
  typeof globalThis !== "undefined"
    ? (globalThis.__tavaniAuthMemory = globalThis.__tavaniAuthMemory || {})
    : {};

function safeGetItem(key) {
  if (typeof window === "undefined") return null;
  try {
    const val = localStorage.getItem(key);
    if (val !== null) return val;
  } catch {
    // Fall back to memory storage
  }
  return Object.prototype.hasOwnProperty.call(memoryStorage, key)
    ? memoryStorage[key]
    : null;
}

function safeSetItem(key, value) {
  memoryStorage[key] = String(value);
  if (typeof window === "undefined") return false;
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function safeRemoveItem(key) {
  delete memoryStorage[key];
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignore
  }
}

export function getAuthHeaders(preferStudio = false) {
  if (typeof window === "undefined") return {};
  try {
    if (preferStudio) {
      const studioRaw = safeGetItem("studioAuth");
      if (studioRaw) {
        const parsed = JSON.parse(studioRaw);
        if (parsed?.token) {
          return { Authorization: `Bearer ${parsed.token}` };
        }
      }
    }
    const rawToken = safeGetItem("token");
    if (rawToken) {
      let parsedToken = rawToken;
      try {
        parsedToken = JSON.parse(rawToken);
      } catch {
        // Use raw string if not JSON-wrapped
      }
      if (typeof parsedToken === "string" && parsedToken.trim()) {
        return { Authorization: `Bearer ${parsedToken.trim()}` };
      }
    }
    if (!preferStudio) {
      const studioRaw = safeGetItem("studioAuth");
      if (studioRaw) {
        const parsed = JSON.parse(studioRaw);
        if (parsed?.token) {
          return { Authorization: `Bearer ${parsed.token}` };
        }
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return {};
}

export function getLastActivity() {
  if (typeof window === "undefined") return Date.now();
  try {
    const raw = safeGetItem(LAST_ACTIVITY_KEY);
    const ts = raw ? Number(raw) : 0;
    return Number.isFinite(ts) && ts > 0 ? ts : 0;
  } catch {
    return 0;
  }
}

export function touchSessionActivity() {
  if (typeof window === "undefined") return;
  safeSetItem(LAST_ACTIVITY_KEY, String(Date.now()));
}

export function clearLastActivity() {
  if (typeof window === "undefined") return;
  safeRemoveItem(LAST_ACTIVITY_KEY);
}

export function isSessionIdleExpired() {
  if (typeof window === "undefined") return false;
  const last = getLastActivity();
  if (!last) return false;
  return Date.now() - last >= INACTIVITY_TIMEOUT_MS;
}

export function readStoredUser() {
  if (typeof window === "undefined") return null;
  try {
    const token = safeGetItem("token");
    const raw = safeGetItem("userData");
    if (!token || !raw) return null;

    if (isSessionIdleExpired()) {
      safeRemoveItem("token");
      safeRemoveItem("userData");
      safeRemoveItem("refreshed");
      clearLastActivity();
      return null;
    }

    const parsed = JSON.parse(raw);
    if (parsed?.expiry && Date.now() > parsed.expiry) {
      safeRemoveItem("token");
      safeRemoveItem("userData");
      safeRemoveItem("refreshed");
      clearLastActivity();
      return null;
    }
    return parsed?.userData || null;
  } catch {
    return null;
  }
}

export function saveStoredAuth(token, userData) {
  if (typeof window === "undefined") return;
  const expiryTime = Date.now() + 1000 * 60 * 60 * 12; // 12 hours max cap
  const ok = safeSetItem(
    "userData",
    JSON.stringify({ userData, expiry: expiryTime })
  );
  if (!ok && userData?.avatar) {
    safeSetItem(
      "userData",
      JSON.stringify({
        userData: { ...userData, avatar: "" },
        expiry: expiryTime,
      })
    );
  }
  safeSetItem("token", JSON.stringify(token));
  safeSetItem("refreshed", "true");
  touchSessionActivity();
  window.dispatchEvent(new Event(AUTH_EVENT));
}

export function updateStoredUser(partial) {
  if (typeof window === "undefined") return;
  try {
    const raw = safeGetItem("userData");
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed?.userData) {
      parsed.userData = { ...parsed.userData, ...partial };
      safeSetItem("userData", JSON.stringify(parsed));
      touchSessionActivity();
      window.dispatchEvent(new Event(AUTH_EVENT));
    }
  } catch {
    // Ignore
  }
}

export function clearStoredAuth() {
  if (typeof window === "undefined") return;
  safeRemoveItem("token");
  safeRemoveItem("userData");
  safeRemoveItem("refreshed");
  window.dispatchEvent(new Event(AUTH_EVENT));
}

export function readStudioAuth() {
  if (typeof window === "undefined") return null;
  try {
    const raw = safeGetItem("studioAuth");
    if (!raw) return null;

    if (isSessionIdleExpired()) {
      safeRemoveItem("studioAuth");
      clearLastActivity();
      return null;
    }

    const parsed = JSON.parse(raw);
    if (parsed?.expiry && Date.now() > parsed.expiry) {
      safeRemoveItem("studioAuth");
      clearLastActivity();
      return null;
    }
    if (!parsed?.token || !parsed?.userData) return null;
    return { token: parsed.token, userData: parsed.userData };
  } catch {
    return null;
  }
}

export function saveStudioAuth(token, userData) {
  if (typeof window === "undefined") return;
  const expiryTime = Date.now() + 1000 * 60 * 60 * 12;
  const ok = safeSetItem(
    "studioAuth",
    JSON.stringify({ token, userData, expiry: expiryTime })
  );
  if (!ok && userData?.avatar) {
    safeSetItem(
      "studioAuth",
      JSON.stringify({
        token,
        userData: { ...userData, avatar: "" },
        expiry: expiryTime,
      })
    );
  }
  touchSessionActivity();
  window.dispatchEvent(new Event(STUDIO_EVENT));
}

export function updateStudioUser(partial) {
  if (typeof window === "undefined") return;
  try {
    const raw = safeGetItem("studioAuth");
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed?.userData) {
      parsed.userData = { ...parsed.userData, ...partial };
      safeSetItem("studioAuth", JSON.stringify(parsed));
      touchSessionActivity();
      window.dispatchEvent(new Event(STUDIO_EVENT));
    }
  } catch {
    // Ignore
  }
}

export function clearStudioAuth() {
  if (typeof window === "undefined") return;
  safeRemoveItem("studioAuth");
  window.dispatchEvent(new Event(STUDIO_EVENT));
}

export function useAuthUser() {
  const { data: session, status } = useSession();
  const [localUser, setLocalUser] = useState(null);
  const [hydrated, setHydrated] = useState(false);

  const syncLocal = useCallback(() => {
    const stored = readStoredUser();
    const studio = stored ? null : readStudioAuth()?.userData || null;
    setLocalUser(stored || studio);
    setHydrated(true);
  }, []);

  useEffect(() => {
    syncLocal();
    const onAuthChange = () => syncLocal();
    window.addEventListener(AUTH_EVENT, onAuthChange);
    window.addEventListener(STUDIO_EVENT, onAuthChange);
    window.addEventListener("storage", onAuthChange);
    return () => {
      window.removeEventListener(AUTH_EVENT, onAuthChange);
      window.removeEventListener(STUDIO_EVENT, onAuthChange);
      window.removeEventListener("storage", onAuthChange);
    };
  }, [syncLocal]);

  const user = session?.user
    ? {
        id: session.user.id || session.user.email || "google-user",
        firstName: session.user.name?.split(" ")[0] || "Account",
        lastName: session.user.name?.split(" ").slice(1).join(" ") || "",
        name: session.user.name || "",
        email: session.user.email || "",
        username: session.user.email?.split("@")[0] || "guest",
        role: localUser?.role || "guest",
        avatar: localUser?.avatar || session.user.image || "",
      }
    : localUser;

  const fullName = user
    ? `${user.firstName || ""} ${user.lastName || ""}`.trim() ||
      user.name ||
      user.username ||
      "Account"
    : "";

  const logout = useCallback(
    async (redirectUrl = "/login") => {
      clearStoredAuth();
      clearStudioAuth();
      clearLastActivity();
      setLocalUser(null);
      if (session) {
        await signOut({ callbackUrl: redirectUrl });
        return true;
      }
      return false;
    },
    [session]
  );

  return {
    user,
    fullName,
    hasNextAuthSession: Boolean(session),
    isAuthenticated: Boolean(user),
    hydrated: hydrated && (Boolean(localUser) || status !== "loading"),
    logout,
  };
}

export function useStudioAuth() {
  const [studio, setStudio] = useState(null);
  const [hydrated, setHydrated] = useState(false);

  const syncStudio = useCallback(() => {
    setStudio(readStudioAuth());
    setHydrated(true);
  }, []);

  useEffect(() => {
    syncStudio();
    const onChange = () => syncStudio();
    window.addEventListener(STUDIO_EVENT, onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener(STUDIO_EVENT, onChange);
      window.removeEventListener("storage", onChange);
    };
  }, [syncStudio]);

  const lockStudio = useCallback(() => {
    clearStudioAuth();
    setStudio(null);
  }, []);

  return {
    studioToken: studio?.token || "",
    studioUser: studio?.userData || null,
    isStudioUnlocked: Boolean(studio?.token && studio?.userData),
    isSuperAdmin:
      studio?.userData?.role === "super_admin" ||
      studio?.userData?.email?.toLowerCase() === "stevensaidimu@gmail.com",
    hydrated,
    lockStudio,
  };
}
