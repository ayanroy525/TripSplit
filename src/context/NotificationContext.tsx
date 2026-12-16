import React, { createContext, useContext, useEffect, useRef, useState, useCallback } from "react";
import { AppNotification, NotificationPreferences, NotificationType, NavTab } from "../types";
import { playNotificationChime } from "../utils/notificationSound";
import { AuthContext } from "./AuthContext";

export interface ToastItem {
  id: string;
  notification: AppNotification;
  duration?: number;
}

export interface NotifyPayload {
  tripId: string;
  tripTitle: string;
  type: NotificationType;
  title: string;
  body: string;
  actorName: string;
  actorAvatarColor?: string;
  amount?: number;
  currency?: string;
  relatedId?: string;
  targetTab?: NavTab;
  skipPush?: boolean;
  skipToast?: boolean;
  /**
   * Toast-only alerts (permission/API errors, test alerts) must NOT land
   * in the notification inbox: an inbox is for activity, not for
   * confirmations of a button you just pressed.
   */
  skipInbox?: boolean;
  /**
   * An action the signed-in user performed themselves. It is real
   * activity worth keeping in the feed, but it must be stored as READ —
   * you should never get an "unread" badge for something you just did.
   */
  selfAuthored?: boolean;
}

interface NotificationContextType {
  notifications: AppNotification[];
  unreadCount: number;
  toasts: ToastItem[];
  pushPermission: NotificationPermission | "unsupported";
  preferences: NotificationPreferences;
  isPushSupported: boolean;
  requestPushPermission: () => Promise<boolean>;
  notify: (payload: NotifyPayload) => void;
  markAsRead: (id: string) => void;
  markAllAsRead: () => void;
  clearAll: () => void;
  deleteNotification: (id: string) => void;
  dismissToast: (id: string) => void;
  updatePreferences: (patch: Partial<NotificationPreferences>) => void;
  sendTestNotification: () => void;
}

const NotificationContext = createContext<NotificationContextType | undefined>(undefined);

const STORAGE_NOTIFICATIONS_KEY = "splittrip_notifications_v2";
const STORAGE_PREFS_KEY = "splittrip_notification_prefs_v2";

/** Inbox cap: a notification center is recent activity, not an archive. */
export const MAX_NOTIFICATIONS = 50;

/** Legacy fake/demo entries that must never resurface in a real user's inbox. */
const SEEDED_ID_PREFIX = "notif_init_";
const SEEDED_TRIP_ID = "trip_puri_2026";

const DEFAULT_PREFERENCES: NotificationPreferences = {
  browserPush: true,
  inAppToasts: true,
  soundEnabled: true,
  notifyOnExpense: true,
  notifyOnSettlement: true,
  notifyOnMember: true,
  notifyOnReminder: true,
  notifyOnCompletion: true,
};

/**
 * True when an identical notification already exists in the inbox.
 * Retried saves / double invocations previously stacked up dozens of
 * copies of the same alert (e.g. 37 unread copies of one settlement).
 */
export function isDuplicateNotification(
  existing: AppNotification[],
  candidate: Pick<AppNotification, "type" | "title" | "body" | "tripId" | "relatedId">
): boolean {
  return existing.some((n) => {
    if (candidate.relatedId && n.relatedId) {
      return n.relatedId === candidate.relatedId && n.type === candidate.type;
    }
    return (
      n.type === candidate.type &&
      n.title === candidate.title &&
      n.body === candidate.body &&
      n.tripId === candidate.tripId
    );
  });
}

/**
 * Sanitize a persisted inbox before showing it:
 * - drops malformed entries, the old hard-coded seed notifications and
 *   entries from the fake seed trip
 * - drops legacy "system" alerts (those were error toasts, not inbox mail)
 * - marks legacy self-action alerts (actor === current user) as read — the
 *   old code stored them as unread notifications for the person who acted
 * - collapses exact duplicates, newest first, capped at MAX_NOTIFICATIONS
 */
export function cleanStoredNotifications(
  raw: unknown,
  currentUserName?: string | null
): AppNotification[] {
  if (!Array.isArray(raw)) return [];
  const selfName = currentUserName?.trim().toLowerCase();

  const valid = raw.filter((item): item is AppNotification => {
    if (!item || typeof item !== "object") return false;
    const n = item as AppNotification;
    if (typeof n.id !== "string" || typeof n.title !== "string" || typeof n.body !== "string") return false;
    if (typeof n.timestamp !== "string" || Number.isNaN(Date.parse(n.timestamp))) return false;
    if (n.id.startsWith(SEEDED_ID_PREFIX)) return false;
    if (n.tripId === SEEDED_TRIP_ID) return false;
    if (n.type === "system") return false;
    return true;
  });

  valid.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));

  const cleaned: AppNotification[] = [];
  const seenIds = new Set<string>();
  for (const n of valid) {
    if (seenIds.has(n.id)) continue;
    if (isDuplicateNotification(cleaned, n)) continue;
    seenIds.add(n.id);
    const isSelfAction =
      Boolean(selfName) &&
      typeof n.actorName === "string" &&
      n.actorName.trim().toLowerCase() === selfName;
    cleaned.push({ ...n, read: Boolean(n.read) || isSelfAction });
    if (cleaned.length >= MAX_NOTIFICATIONS) break;
  }
  return cleaned;
}

function loadNotifications(storageKey: string, currentUserName?: string | null): AppNotification[] {
  try {
    const saved = localStorage.getItem(storageKey);
    if (!saved) return [];
    return cleanStoredNotifications(JSON.parse(saved), currentUserName);
  } catch {
    return [];
  }
}

export function NotificationProvider({ children }: { children: React.ReactNode }) {
  // Auth is optional here (provider ordering in main.tsx guarantees it,
  // but isolated renders/tests may mount without it). When present, the
  // inbox is scoped per account so one user's alerts never surface in
  // another user's session on a shared browser.
  const auth = useContext(AuthContext);
  const userId = auth?.currentUser?.id ?? null;
  const userName = auth?.currentUser?.name ?? null;
  const storageKey = userId ? `${STORAGE_NOTIFICATIONS_KEY}:${userId}` : STORAGE_NOTIFICATIONS_KEY;

  // 1. Notification list state. Starts empty: a brand-new user has no
  // activity yet, so the inbox must not invent fake Alex/Rohit/Sneha
  // notifications about a trip that is not theirs.
  const [notifications, setNotifications] = useState<AppNotification[]>(() =>
    loadNotifications(storageKey, userName)
  );
  const notificationsRef = useRef(notifications);
  useEffect(() => {
    notificationsRef.current = notifications;
  }, [notifications]);

  // Reload when the signed-in account changes.
  const prevUserIdRef = useRef(userId);
  useEffect(() => {
    if (prevUserIdRef.current === userId) return;
    prevUserIdRef.current = userId;
    setNotifications(loadNotifications(storageKey, userName));
    setToasts([]);
    // storageKey/userName are derived from userId; userId is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  // 2. Preferences state (device-level, intentionally not user-scoped)
  const [preferences, setPreferences] = useState<NotificationPreferences>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_PREFS_KEY);
      if (saved) {
        return { ...DEFAULT_PREFERENCES, ...JSON.parse(saved) };
      }
    } catch {
      // Ignore errors
    }
    return DEFAULT_PREFERENCES;
  });

  // 3. Active toasts list
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  // 4. Push Permission state
  const [pushPermission, setPushPermission] = useState<NotificationPermission | "unsupported">(() => {
    if (typeof window !== "undefined" && "Notification" in window) {
      return Notification.permission;
    }
    return "unsupported";
  });

  const isPushSupported = pushPermission !== "unsupported";

  // Persist notifications (scoped to the active account)
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(notifications.slice(0, MAX_NOTIFICATIONS)));
    } catch {
      // Ignore quota errors
    }
  }, [notifications, storageKey]);

  // Persist preferences
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_PREFS_KEY, JSON.stringify(preferences));
    } catch {
      // Ignore quota errors
    }
  }, [preferences]);

  // Sync push permission on mount
  useEffect(() => {
    if (typeof window !== "undefined" && "Notification" in window) {
      setPushPermission(Notification.permission);
    }
  }, []);

  const unreadCount = notifications.filter((n) => !n.read).length;

  // Dismiss a specific toast
  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Request Push Permission
  const requestPushPermission = useCallback(async (): Promise<boolean> => {
    if (typeof window === "undefined" || !("Notification" in window)) {
      setPushPermission("unsupported");
      return false;
    }

    try {
      const perm = await Notification.requestPermission();
      setPushPermission(perm);
      return perm === "granted";
    } catch (err) {
      console.warn("Failed to request notification permission:", err);
      return false;
    }
  }, []);

  // Dispatch both in-app and push notification
  const notify = useCallback(
    (payload: NotifyPayload) => {
      // Check user preferences filter
      if (
        (payload.type.startsWith("expense") && !preferences.notifyOnExpense) ||
        (payload.type.startsWith("payment") && !preferences.notifyOnSettlement) ||
        (payload.type.startsWith("member") && !preferences.notifyOnMember) ||
        (payload.type === "debt_reminder" && !preferences.notifyOnReminder)
      ) {
        return;
      }

      // Never stack a second copy of the same alert in the inbox.
      if (!payload.skipInbox && isDuplicateNotification(notificationsRef.current, payload)) {
        return;
      }

      const notifId = `notif_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      const newNotif: AppNotification = {
        id: notifId,
        tripId: payload.tripId,
        tripTitle: payload.tripTitle,
        type: payload.type,
        title: payload.title,
        body: payload.body,
        actorName: payload.actorName,
        actorAvatarColor: payload.actorAvatarColor || "#E39A2D",
        amount: payload.amount,
        currency: payload.currency || "INR",
        relatedId: payload.relatedId,
        targetTab: payload.targetTab || "expenses",
        // Your own actions are read immediately — no fake unread badge.
        read:
          Boolean(payload.skipInbox || payload.selfAuthored) ||
          Boolean(
            userName &&
              payload.actorName &&
              payload.actorName.trim().toLowerCase() === userName.trim().toLowerCase()
          ),
        timestamp: new Date().toISOString(),
      };

      // 1. Add to the inbox unless this is a toast-only alert
      //    (own action confirmations and errors).
      if (!payload.skipInbox) {
        notificationsRef.current = [newNotif, ...notificationsRef.current].slice(0, MAX_NOTIFICATIONS);
        setNotifications((prev) => [newNotif, ...prev].slice(0, MAX_NOTIFICATIONS));

        // 2. Play sound chime if enabled
        if (preferences.soundEnabled) {
          const soundType = payload.type.startsWith("payment")
            ? "success"
            : payload.type === "debt_reminder"
            ? "alert"
            : "default";
          playNotificationChime(soundType);
        }
      }

      // 3. Show In-App Toast banner if enabled
      if (preferences.inAppToasts && !payload.skipToast) {
        const toastId = `toast_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
        setToasts((prev) => [{ id: toastId, notification: newNotif }, ...prev.slice(0, 4)]);

        // Auto-dismiss toast after 5.5 seconds
        setTimeout(() => {
          dismissToast(toastId);
        }, 5500);
      }

      // 4. Dispatch Browser / Web Push Notification if granted & enabled
      if (
        !payload.skipInbox &&
        preferences.browserPush &&
        !payload.skipPush &&
        typeof window !== "undefined" &&
        "Notification" in window &&
        Notification.permission === "granted"
      ) {
        try {
          const push = new Notification(`SplitTrip • ${payload.title}`, {
            body: `${payload.body}\nTrip: ${payload.tripTitle}`,
            icon: "/favicon.ico",
            badge: "/favicon.ico",
            tag: payload.relatedId || notifId,
            silent: !preferences.soundEnabled,
          });

          push.onclick = () => {
            window.focus();
            push.close();
          };
        } catch (e) {
          console.warn("Browser notification creation failed:", e);
        }
      }
    },
    [preferences, dismissToast, userName]
  );

  const markAsRead = useCallback((id: string) => {
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, read: true } : n))
    );
  }, []);

  const markAllAsRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }, []);

  const clearAll = useCallback(() => {
    setNotifications([]);
  }, []);

  const deleteNotification = useCallback((id: string) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const updatePreferences = useCallback((patch: Partial<NotificationPreferences>) => {
    setPreferences((prev) => ({ ...prev, ...patch }));
  }, []);

  // Send a quick test notification to demonstrate push and sound
  const sendTestNotification = useCallback(async () => {
    // If browser push permission not requested yet, prompt
    if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "default") {
      await requestPushPermission();
    }

    const actorName = userName || "TripSplit";
    notify({
      tripId: "demo",
      tripTitle: "TripSplit",
      type: "system",
      title: "Test notification",
      body: `${actorName}, this is a test alert. You're all set!`,
      actorName,
      actorAvatarColor: auth?.currentUser?.avatarColor || "#0F6B65",
      targetTab: "expenses",
      skipInbox: true,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notify, requestPushPermission, userName]);

  return (
    <NotificationContext.Provider
      value={{
        notifications,
        unreadCount,
        toasts,
        pushPermission,
        preferences,
        isPushSupported,
        requestPushPermission,
        notify,
        markAsRead,
        markAllAsRead,
        clearAll,
        deleteNotification,
        dismissToast,
        updatePreferences,
        sendTestNotification,
      }}
    >
      {children}
    </NotificationContext.Provider>
  );
}

export function useNotifications() {
  const ctx = useContext(NotificationContext);
  if (!ctx) {
    throw new Error("useNotifications must be used within a NotificationProvider");
  }
  return ctx;
}
