import React, { createContext, useContext, useState, useEffect } from "react";
import { UserAccount } from "../types";
import { supabase } from "../utils/supabaseClient";
import { linkUserToExistingTripMembers, isPhoneMatch, isEmailMatch } from "../utils/storage";

interface AuthContextType {
  currentUser: UserAccount | null;
  accounts: UserAccount[];
  isAuthenticated: boolean;
  token: string | null;
  isPasswordRecovery: boolean;
  setIsPasswordRecovery: (val: boolean) => void;
  login: (
    emailOrName: string,
    password?: string
  ) => Promise<{ success: boolean; error?: string; isEmailNotConfirmed?: boolean; user?: UserAccount }>;
  signup: (
    accountData: Omit<UserAccount, "id" | "createdAt">
  ) => Promise<{ success: boolean; error?: string; requiresConfirmation?: boolean }>;
  resendConfirmationEmail: (email: string) => Promise<{ success: boolean; error?: string }>;
  sendPasswordReset: (
    email: string
  ) => Promise<{ success: boolean; error?: string; errorCode?: string; rawError?: any }>;
  updatePassword: (
    newPassword: string,
    currentPassword?: string
  ) => Promise<{ success: boolean; error?: string }>;
  logout: () => void;
  updateProfile: (updatedData: Partial<UserAccount>) => Promise<{ success: boolean; error?: string }>;
  deleteAccount: (userId: string) => void;
  continueAsGuest: () => void;
}

export const AuthContext = createContext<AuthContextType | undefined>(undefined);

function buildUserFromSupabase(user: any, extraProfile?: Partial<UserAccount>): UserAccount {
  const meta = user.user_metadata || {};
  return {
    id: user.id,
    name: extraProfile?.name || meta.name || user.email?.split("@")[0] || "Traveler",
    email: user.email || "",
    phone: extraProfile?.phone || meta.phone || undefined,
    avatarColor: extraProfile?.avatarColor || meta.avatarColor || "#1F6259",
    avatarUrl: extraProfile?.avatarUrl || meta.avatarUrl || undefined,
    bio: extraProfile?.bio || meta.bio || "Travel Enthusiast",
    createdAt: user.created_at || new Date().toISOString(),
  };
}

export interface LocalStoredUserRecord {
  id: string;
  name: string;
  email: string;
  phone?: string;
  avatarColor: string;
  avatarUrl?: string;
  bio?: string;
  createdAt: string;
}

const LOCAL_USERS_DB_KEY = "trip_expense_splitter_registered_users_v2";
const ACTIVE_USER_KEY = "trip_expense_splitter_active_user_v1";
const USER_AVATAR_KEY_PREFIX = "trip_expense_splitter_avatar_v1_";

function getStoredUserAvatar(userId?: string): string | undefined {
  if (typeof window === "undefined" || !userId) return undefined;
  try {
    return localStorage.getItem(`${USER_AVATAR_KEY_PREFIX}${userId}`) || undefined;
  } catch {
    return undefined;
  }
}

function setStoredUserAvatar(userId: string, avatarUrl?: string) {
  if (typeof window === "undefined" || !userId) return;
  try {
    if (avatarUrl) {
      localStorage.setItem(`${USER_AVATAR_KEY_PREFIX}${userId}`, avatarUrl);
    } else {
      localStorage.removeItem(`${USER_AVATAR_KEY_PREFIX}${userId}`);
    }
  } catch {}
}

export function getLocalRegisteredUsers(): LocalStoredUserRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(LOCAL_USERS_DB_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) {}
  return [];
}

export function saveLocalRegisteredUser(user: LocalStoredUserRecord) {
  if (typeof window === "undefined") return;
  try {
    const users = getLocalRegisteredUsers();
    const existingIdx = users.findIndex(
      (u) =>
        u.id === user.id ||
        (u.email && user.email && u.email.trim().toLowerCase() === user.email.trim().toLowerCase()) ||
        (u.phone && user.phone && isPhoneMatch(u.phone, user.phone))
    );
    if (existingIdx >= 0) {
      users[existingIdx] = { ...users[existingIdx], ...user };
    } else {
      users.push(user);
    }
    localStorage.setItem(LOCAL_USERS_DB_KEY, JSON.stringify(users));
  } catch (e) {}
}

export function AuthProvider({ children }: { children: React.ReactNode }) {

  const [token, setTokenState] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(() => {
    if (typeof window !== "undefined") {
      try {
        const stored = localStorage.getItem(ACTIVE_USER_KEY);
        if (stored) {
          const parsed = JSON.parse(stored) as UserAccount;
          if (parsed && !parsed.avatarUrl) {
            const cachedAvatar = getStoredUserAvatar(parsed.id);
            if (cachedAvatar) {
              return { ...parsed, avatarUrl: cachedAvatar };
            }
          }
          return parsed;
        }
      } catch (e) {}
    }
    return null;
  });
  const [accounts, setAccounts] = useState<UserAccount[]>([]);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState<boolean>(() => {
    if (typeof window !== "undefined") {
      const hash = window.location.hash;
      return hash.includes("type=recovery") || hash.includes("access_token=");
    }
    return false;
  });
  const [profileToast, setProfileToast] = useState<string | null>(null);

  const persistUser = (user: UserAccount | null) => {
    const hydratedUser =
      user && !user.avatarUrl
        ? (() => {
            const cachedAvatar = getStoredUserAvatar(user.id);
            return cachedAvatar ? { ...user, avatarUrl: cachedAvatar } : user;
          })()
        : user;

    setCurrentUser(hydratedUser);
    if (typeof window !== "undefined") {
      try {
        if (hydratedUser) {
          localStorage.setItem(ACTIVE_USER_KEY, JSON.stringify(hydratedUser));
          if (!hydratedUser.id.startsWith("guest_")) {
            linkUserToExistingTripMembers(hydratedUser).catch(() => {});
          }
        } else {
          localStorage.removeItem(ACTIVE_USER_KEY);
        }
      } catch (e) {}
    }
  };

  // Listen to Supabase Auth state changes
  useEffect(() => {
    // 1. Check if arriving via password recovery link
    if (typeof window !== "undefined" && window.location.hash.includes("type=recovery")) {
      setIsPasswordRecovery(true);
    }

    // 2. Initial session check
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (session?.user) {
        setTokenState(session.access_token);

        let extraProfile: Partial<UserAccount> | undefined;
        try {
          const { data: profileRow } = await supabase
            .from("users")
            .select("id, name, email, phone, avatar_color, avatar_url, bio, created_at")
            .eq("id", session.user.id)
            .maybeSingle();

          if (profileRow) {
            extraProfile = {
              name: profileRow.name,
              phone: profileRow.phone,
              avatarColor: profileRow.avatar_color,
              avatarUrl: profileRow.avatar_url,
              bio: profileRow.bio,
            };
          }
        } catch (e) {}

        const userAccount = buildUserFromSupabase(session.user, extraProfile);
        persistUser(userAccount);
        setAccounts((prev) => [userAccount, ...prev.filter((a) => a.id !== userAccount.id)]);
      }
    });

    // 3. Auth state subscription
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (event === "PASSWORD_RECOVERY") {
        setIsPasswordRecovery(true);
      }

      if (session?.user) {
        setTokenState(session.access_token);

        let extraProfile: Partial<UserAccount> | undefined;
        try {
          const { data: profileRow } = await supabase
            .from("users")
            .select("id, name, email, phone, avatar_color, avatar_url, bio, created_at")
            .eq("id", session.user.id)
            .maybeSingle();

          if (profileRow) {
            extraProfile = {
              name: profileRow.name,
              phone: profileRow.phone,
              avatarColor: profileRow.avatar_color,
              avatarUrl: profileRow.avatar_url,
              bio: profileRow.bio,
            };
          }
        } catch (e) {}

        const userAccount = buildUserFromSupabase(session.user, extraProfile);
        persistUser(userAccount);
        setAccounts((prev) => [userAccount, ...prev.filter((a) => a.id !== userAccount.id)]);
      } else {
        if (typeof window !== "undefined" && !localStorage.getItem(ACTIVE_USER_KEY)) {
          setCurrentUser(null);
          setTokenState(null);
        }
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, []);

  // Listen for 401 Unauthorized API responses: show a clear error toast and log the user out cleanly
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onUnauthorized = (event: Event) => {
      const customEvent = event as CustomEvent<{ message?: string }>;
      const msg =
        customEvent.detail?.message || "Your session has expired (401). Please log in again.";
      setProfileToast(msg);
      setTimeout(() => setProfileToast(null), 5000);
      logout();
    };
    window.addEventListener("tripsplit:unauthorized", onUnauthorized);
    return () => {
      window.removeEventListener("tripsplit:unauthorized", onUnauthorized);
    };
  }, []);

  // Login supporting Email and Phone via server-mediated /api/auth/login
  const login = async (
    emailOrPhone: string,
    password?: string
  ): Promise<{ success: boolean; error?: string; isEmailNotConfirmed?: boolean; user?: UserAccount }> => {
    const rawInput = emailOrPhone.trim();
    if (!rawInput) {
      return { success: false, error: "Please enter your email address or phone number." };
    }
    if (!password) {
      return { success: false, error: "Please enter your password." };
    }

    let serverErrorMsg = "";
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: JSON.stringify({ emailOrPhone: rawInput, password }),
      });

      const contentType = response.headers.get("content-type") || "";
      if (contentType.includes("application/json")) {
        const resData = await response.json();
        if (response.ok && resData.success && resData.user) {
          const userAccount: UserAccount = resData.user;

          // Server login is the source of truth (HttpOnly cookie). Drop any
          // lingering Supabase browser session so getSession/onAuthStateChange
          // cannot switch the UI back to a previously recovered account.
          try {
            await supabase.auth.signOut({ scope: "local" });
          } catch {}

          setStoredUserAvatar(userAccount.id, userAccount.avatarUrl);
          persistUser(userAccount);
          setAccounts((prev) => [userAccount, ...prev.filter((a) => a.id !== userAccount.id)]);

          return { success: true, user: userAccount };
        }
        serverErrorMsg = resData.error || "Invalid credentials. Please verify your email/phone and password.";
        return {
          success: false,
          error: serverErrorMsg,
        };
      }
    } catch (apiErr) {
      console.warn("Backend auth endpoint unreachable:", apiErr);
      return {
        success: false,
        error: "Unable to sign in. Please verify your credentials or try again.",
      };
    }

    return {
      success: false,
      error: serverErrorMsg || "Unable to sign in. Please verify your credentials or create an account.",
    };
  };

  // Instant Account Creation - Server-side authoritative signup with duplicate checks & rate limiting
  const signup = async (
    accountData: Omit<UserAccount, "id" | "createdAt">
  ): Promise<{ success: boolean; error?: string; requiresConfirmation?: boolean }> => {
    const trimmedEmail = accountData.email.trim().toLowerCase();
    const trimmedName = accountData.name.trim();
    const rawPhone = accountData.phone ? accountData.phone.trim() : "";
    const cleanPhoneDigits = rawPhone.replace(/\D/g, "");

    if (!trimmedName) {
      return { success: false, error: "Please enter your full name." };
    }
    if (!trimmedEmail || !trimmedEmail.includes("@")) {
      return { success: false, error: "Please enter a valid email address." };
    }
    if (!accountData.password || accountData.password.length < 8) {
      return { success: false, error: "Password must be at least 8 characters long." };
    }

    // 1. Primary Signup via secure server backend (/api/auth/signup)
    // Server enforces IP rate limits, validates input, checks for email/phone duplication, and hashes password using bcrypt
    let serverResData: any = null;
    try {
      const serverRes = await fetch("/api/auth/signup", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: JSON.stringify({
          name: trimmedName,
          email: trimmedEmail,
          phone: rawPhone || undefined,
          password: accountData.password,
          avatarColor: accountData.avatarColor,
          bio: accountData.bio,
        }),
      });

      const contentType = serverRes.headers.get("content-type") || "";
      if (contentType.includes("application/json")) {
        serverResData = await serverRes.json();
      }

      if (!serverRes.ok) {
        return {
          success: false,
          error:
            serverResData?.error ||
            (serverRes.status === 409
              ? "An account with this email or phone already exists. Please log in with your password."
              : serverRes.status === 429
              ? "Too many registration attempts. Please wait before trying again."
              : "Registration failed. Please verify your details and try again."),
        };
      }
    } catch (apiErr) {
      console.warn("Backend auth signup endpoint unreachable, checking offline store:", apiErr);
      // Offline fallback: check local storage only
      const localUsers = getLocalRegisteredUsers();
      const existingLocalEmail = localUsers.find((u) => u && isEmailMatch(u.email, trimmedEmail));
      if (existingLocalEmail) {
        return {
          success: false,
          error: "An account with this email already exists. Please log in with your password.",
        };
      }
      if (cleanPhoneDigits.length >= 7) {
        const existingLocalPhone = localUsers.find(
          (u) => u && u.phone && isPhoneMatch(u.phone, rawPhone)
        );
        if (existingLocalPhone) {
          return {
            success: false,
            error: "An account with this phone number already exists. Please log in with your password.",
          };
        }
      }
    }

    // Best-effort Supabase Auth registration if configured (does not block if fails)
    let supabaseUserId: string | null = null;
    let supabaseSessionToken: string | null = null;
    try {
      const { data, error } = await supabase.auth.signUp({
        email: trimmedEmail,
        password: accountData.password,
        options: {
          data: {
            name: trimmedName,
            phone: rawPhone || "",
            avatarColor: accountData.avatarColor || "#A94F2C",
            bio: accountData.bio || "Travel Enthusiast",
          },
        },
      });
      if (!error && data?.user) {
        supabaseUserId = data.user.id;
        if (data.session) {
          supabaseSessionToken = data.session.access_token;
        }
      }
    } catch (err) {
      console.warn("Supabase signup attempt notice:", err);
    }

    const userId =
      serverResData?.user?.id ||
      supabaseUserId ||
      `u_${Math.random().toString(36).substring(2, 9)}_${Date.now().toString(36)}`;

    const newAccount: UserAccount = {
      id: userId,
      name: trimmedName,
      email: trimmedEmail,
      phone: rawPhone || undefined,
      avatarColor: accountData.avatarColor || "#A94F2C",
      bio: accountData.bio || "Travel Enthusiast",
      createdAt: serverResData?.user?.createdAt || new Date().toISOString(),
    };

    if (supabaseSessionToken) {
      setTokenState(supabaseSessionToken);
    }

    // Save to local registered users store (NO sensitive password hashes stored on client)
    saveLocalRegisteredUser({
      id: userId,
      name: trimmedName,
      email: trimmedEmail,
      phone: rawPhone || undefined,
      avatarColor: accountData.avatarColor || "#A94F2C",
      bio: accountData.bio || "Travel Enthusiast",
      createdAt: newAccount.createdAt,
    });

    // Persist active session and update state
    persistUser(newAccount);
    setAccounts((prev) => [newAccount, ...prev.filter((a) => a.id !== newAccount.id)]);

    // Smart User-Member Linking: Connect any existing trips where organizer added this phone or email
    try {
      await linkUserToExistingTripMembers(newAccount);
    } catch (e) {
      console.warn("Smart User-Member Linking notice during signup:", e);
    }

    return { success: true, requiresConfirmation: false };
  };

  // Resend confirmation email via Supabase
  const resendConfirmationEmail = async (
    email: string
  ): Promise<{ success: boolean; error?: string }> => {
    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail || !trimmedEmail.includes("@")) {
      return { success: false, error: "Please enter a valid email address." };
    }

    try {
      const { error } = await supabase.auth.resend({
        type: "signup",
        email: trimmedEmail,
      });

      if (error) {
        return { success: false, error: error.message };
      }

      return { success: true };
    } catch (err: any) {
      return {
        success: false,
        error: err.message || "Failed to resend confirmation email.",
      };
    }
  };

  // Send password reset email via Supabase
  const sendPasswordReset = async (
    email: string
  ): Promise<{ success: boolean; error?: string; errorCode?: string; rawError?: any }> => {
    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail) {
      return { success: false, error: "Please enter your email address." };
    }

    try {
      const { error } = await supabase.auth.resetPasswordForEmail(trimmedEmail, {
        redirectTo: window.location.origin,
      });

      if (error) {
        return {
          success: false,
          error: error.message,
          errorCode: error.code || "RESET_ERROR",
          rawError: error,
        };
      }

      return { success: true };
    } catch (err: any) {
      return {
        success: false,
        error: err.message || "Failed to send reset email.",
        rawError: err,
      };
    }
  };

  // Update password (requires currentPassword for /api/auth/update-password; Supabase recovery flow updates via Supabase Auth)
  const updatePassword = async (
    newPassword: string,
    currentPassword?: string
  ): Promise<{ success: boolean; error?: string }> => {
    if (!newPassword || newPassword.length < 8) {
      return { success: false, error: "Password must be at least 8 characters long." };
    }

    const { data: sessionData } = await supabase.auth.getSession();
    const supabaseAccessToken = sessionData?.session?.access_token || "";

    // Changing a password from settings: the server is the login source of truth
    // and verifies the current password, so update it first. If we updated
    // Supabase first a wrong currentPassword would still change the password.
    if (currentPassword) {
      try {
        const activeBearer = token || supabaseAccessToken || "";

        const resp = await fetch("/api/auth/update-password", {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            "X-Requested-With": "XMLHttpRequest",
            ...(activeBearer ? { Authorization: `Bearer ${activeBearer}` } : {}),
          },
          body: JSON.stringify({
            currentPassword,
            newPassword,
          }),
        });

        const errData = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          return {
            success: false,
            error: errData?.error || "Failed to update password.",
          };
        }
      } catch (syncErr: any) {
        return {
          success: false,
          error: syncErr?.message || "Network error while updating password.",
        };
      }

      // Best effort: keep Supabase Auth in sync with the server hash.
      try {
        await supabase.auth.updateUser({ password: newPassword });
      } catch {}

      setIsPasswordRecovery(false);
      if (typeof window !== "undefined" && window.location.hash) {
        window.history.replaceState(null, "", window.location.pathname);
      }
      return { success: true };
    }

    // Recovery flow: the reset link authenticates via Supabase, so there is no
    // current password. Update Supabase, then mirror the new password to the
    // server so the next /api/auth/login does not reject it with a stale hash.
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) {
        return { success: false, error: error.message || "Failed to update password." };
      }
    } catch (err: any) {
      return { success: false, error: err?.message || "Failed to update password." };
    }

    try {
      const { data: freshSession } = await supabase.auth.getSession();
      const accessToken = freshSession?.session?.access_token || supabaseAccessToken;
      if (accessToken) {
        await fetch("/api/auth/sync-password", {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            "X-Requested-With": "XMLHttpRequest",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ newPassword }),
        });
      }
    } catch {}

    setIsPasswordRecovery(false);
    // Clean up URL hash
    if (typeof window !== "undefined" && window.location.hash) {
      window.history.replaceState(null, "", window.location.pathname);
    }

    return { success: true };
  };

  // Logout handler - clear HttpOnly session cookie on server and purge client caches
  const logout = () => {
    fetch("/api/auth/logout", {
      method: "POST",
      credentials: "include",
      headers: {
        "X-Requested-With": "XMLHttpRequest",
      },
    }).catch(() => {});
    supabase.auth.signOut().catch(() => {});
    persistUser(null);
    setTokenState(null);
    if (typeof window !== "undefined") {
      try {
        localStorage.removeItem(ACTIVE_USER_KEY);
        sessionStorage.clear();
      } catch {}
    }
  };

  // Continue as guest
  const continueAsGuest = async () => {
    const localGuest: UserAccount = {
      id: `guest_${Date.now()}`,
      name: "Guest Traveler",
      email: `guest_${Date.now()}@splittrip.local`,
      avatarColor: "#1F6259",
      bio: "Guest Explorer",
      createdAt: new Date().toISOString(),
    };
    persistUser(localGuest);
  };

  // Update profile
  const updateProfile = async (
    updatedData: Partial<UserAccount>
  ): Promise<{ success: boolean; error?: string }> => {
    if (!currentUser) return { success: false, error: "Not signed in." };
    const updated: UserAccount = {
      ...currentUser,
      ...updatedData,
    };
    const isGuest = updated.id.startsWith("guest_");
    let saved = isGuest;
    let saveError = "";
    let allowSupabaseFallback = false;

    if (!isGuest) {
      const payload: Record<string, any> = {};
      if ("name" in updatedData && updatedData.name !== undefined) payload.name = updatedData.name;
      if ("phone" in updatedData) payload.phone = updatedData.phone || null;
      if ("avatarColor" in updatedData && updatedData.avatarColor) {
        payload.avatarColor = updatedData.avatarColor;
      }
      if ("avatarUrl" in updatedData) payload.avatarUrl = updatedData.avatarUrl || null;
      if ("bio" in updatedData) payload.bio = updatedData.bio || null;

      if (Object.keys(payload).length === 0) {
        saved = true;
      } else {
        try {
          const response = await fetch("/api/auth/profile", {
            method: "POST",
            credentials: "include",
            headers: {
              "Content-Type": "application/json",
              "X-Requested-With": "XMLHttpRequest",
            },
            body: JSON.stringify(payload),
          });

          let data: any = {};
          try {
            data = await response.json();
          } catch {}

          if (response.ok && data?.success) {
            saved = true;
          } else {
            saveError = data?.error || "Profile couldn't be saved.";
            allowSupabaseFallback = response.status === 401 || response.status >= 500;
          }
        } catch (e) {
          saveError = "Couldn't save profile. Check your connection and try again.";
          allowSupabaseFallback = true;
        }
      }

      if (!saved && allowSupabaseFallback) {
        try {
          const {
            data: { session },
          } = await supabase.auth.getSession();

          if (session?.user) {
            if (updatedData.name || updatedData.avatarColor || updatedData.bio || updatedData.phone) {
              await supabase.auth.updateUser({
                data: {
                  name: updated.name,
                  phone: updated.phone,
                  avatarColor: updated.avatarColor,
                  bio: updated.bio,
                },
              });
            }

            const { error } = await supabase.rpc("update_my_profile", {
              p_name: updated.name,
              p_phone: updated.phone || null,
              p_avatar_color: updated.avatarColor,
              p_avatar_url: updated.avatarUrl || null,
              p_bio: updated.bio || null,
            });

            if (!error) {
              saved = true;
              saveError = "";
            } else if (!saveError) {
              saveError = "Profile couldn't be saved.";
            }
          }
        } catch (e) {
          console.warn("Could not sync updated profile to Supabase:", e);
        }
      }
    }

    if (!saved) {
      const message = saveError || "Profile couldn't be saved.";
      setProfileToast(message);
      setTimeout(() => setProfileToast(null), 4000);
      return { success: false, error: message };
    }

    setCurrentUser(updated);

    if (typeof window !== "undefined") {
      try {
        localStorage.setItem(ACTIVE_USER_KEY, JSON.stringify(updated));
        if ("avatarUrl" in updatedData) {
          setStoredUserAvatar(updated.id, updated.avatarUrl);
        }
      } catch (e) {}

      try {
        const users = getLocalRegisteredUsers();
        const idx = users.findIndex((u) => u.id === updated.id);
        if (idx >= 0) {
          users[idx] = {
            ...users[idx],
            name: updated.name,
            phone: updated.phone,
            avatarColor: updated.avatarColor,
            avatarUrl: updated.avatarUrl,
            bio: updated.bio,
          };
          localStorage.setItem(LOCAL_USERS_DB_KEY, JSON.stringify(users));
        }
      } catch (e) {}
    }

    setAccounts((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
    return { success: true };
  };

  // Delete account
  const deleteAccount = (userId: string) => {
    setAccounts((prev) => prev.filter((a) => a.id !== userId));
    if (currentUser?.id === userId) {
      logout();
    }
  };

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        accounts,
        isAuthenticated: !!currentUser,
        token,
        isPasswordRecovery,
        setIsPasswordRecovery,
        login,
        signup,
        resendConfirmationEmail,
        sendPasswordReset,
        updatePassword,
        logout,
        updateProfile,
        deleteAccount,
        continueAsGuest,
      }}
    >
      {children}
      {profileToast && (
        <div
          role="alert"
          className="fixed bottom-20 left-1/2 -translate-x-1/2 z-[100] bg-[var(--c-rust)] text-[var(--c-teal-contrast-text)] text-xs font-semibold px-4 py-2.5 rounded-xl shadow-lg"
        >
          {profileToast}
        </div>
      )}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
