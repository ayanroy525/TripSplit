import React, { createContext, useContext, useEffect, useState, useCallback } from "react";
import {
  getOfflineQueue,
  processOfflineQueue,
  getLastSyncTime,
  enqueueOfflineMutation,
  clearOfflineQueue,
  OfflineMutationType,
} from "../utils/offlineSync";
import { registerSW } from "virtual:pwa-register";
import { setSentryNetworkTag } from "../utils/sentry";

interface OfflineSyncContextType {
  isOnline: boolean;
  isSyncing: boolean;
  pendingCount: number;
  lastSyncedAt: string | null;
  triggerSync: () => Promise<void>;
  queueOfflineChange: (type: OfflineMutationType, tripId: string, payload: any) => void;
  clearQueue: () => void;
  needRefresh: boolean;
  updateServiceWorker: () => void;
}

const OfflineSyncContext = createContext<OfflineSyncContextType | undefined>(undefined);

export function OfflineSyncProvider({ children }: { children: React.ReactNode }) {
  const [isOnline, setIsOnline] = useState<boolean>(() => {
    return typeof navigator !== "undefined" ? navigator.onLine : true;
  });
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [pendingCount, setPendingCount] = useState<number>(() => getOfflineQueue().length);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(getLastSyncTime());
  const [needRefresh, setNeedRefresh] = useState(false);
  const [updateSWFn, setUpdateSWFn] = useState<((reloadPage?: boolean) => Promise<void>) | null>(null);

  useEffect(() => {
    setSentryNetworkTag(isOnline);
  }, [isOnline]);

  // Register PWA Service Worker with proactive update checks. Updates are
  // user-confirmed via the banner (prompt strategy): the controllerchange
  // reload below only fires after the user taps "Update Now", never mid-use.
  useEffect(() => {
    let registrationRef: ServiceWorkerRegistration | undefined;
    let refreshing = false;
    const hadController =
      typeof navigator !== "undefined" &&
      "serviceWorker" in navigator &&
      Boolean(navigator.serviceWorker.controller);

    const handleControllerChange = () => {
      if (!hadController || refreshing) return;
      refreshing = true;
      window.location.reload();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible" && registrationRef) {
        registrationRef.update().catch(() => {});
      }
    };

    // Also poll while the tab stays open, so a long-lived tab surfaces the
    // "new version available" banner without needing a reload first.
    const updateInterval = window.setInterval(() => {
      if (document.visibilityState === "visible" && registrationRef) {
        registrationRef.update().catch(() => {});
      }
    }, 60_000);

    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("controllerchange", handleControllerChange);
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }

    try {
      const updateSW = registerSW({
        immediate: true,
        onNeedRefresh() {
          setNeedRefresh(true);
        },
        onOfflineReady() {
          // PWA assets cached for offline use
        },
        onRegistered(registration) {
          registrationRef = registration;
          if (registration) {
            registration.update().catch(() => {});
          }
        },
      });
      setUpdateSWFn(() => updateSW);
    } catch (err) {
      console.warn("PWA Service Worker registration notice:", err);
    }

    return () => {
      window.clearInterval(updateInterval);
      if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener("controllerchange", handleControllerChange);
      }
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
    };
  }, []);

  const refreshPendingCount = useCallback(() => {
    setPendingCount(getOfflineQueue().length);
    setLastSyncedAt(getLastSyncTime());
  }, []);

  const triggerSync = useCallback(async () => {
    if (!navigator.onLine || isSyncing) return;

    setIsSyncing(true);
    try {
      await processOfflineQueue();
      refreshPendingCount();
    } catch (err) {
      console.warn("Auto sync notice:", err);
    } finally {
      setIsSyncing(false);
    }
  }, [isSyncing, refreshPendingCount]);

  // Network and custom queue change listeners
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      triggerSync();
    };

    const handleOffline = () => {
      setIsOnline(false);
    };

    const handleQueueChange = () => {
      refreshPendingCount();
      if (navigator.onLine && getOfflineQueue().length > 0) {
        triggerSync();
      }
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    window.addEventListener("tripsplit:offline-queue-changed", handleQueueChange);

    // Initial check: If online and there are pending items, sync them!
    if (navigator.onLine && getOfflineQueue().length > 0) {
      triggerSync();
    }

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("tripsplit:offline-queue-changed", handleQueueChange);
    };
  }, [triggerSync, refreshPendingCount]);

  const queueOfflineChange = useCallback(
    (type: OfflineMutationType, tripId: string, payload: any) => {
      enqueueOfflineMutation(type, tripId, payload);
      refreshPendingCount();
      if (isOnline) {
        triggerSync();
      }
    },
    [isOnline, refreshPendingCount, triggerSync]
  );

  const clearQueue = useCallback(() => {
    clearOfflineQueue();
    refreshPendingCount();
  }, [refreshPendingCount]);

  const updateServiceWorker = useCallback(() => {
    if (updateSWFn) {
      updateSWFn(true).catch((err) => console.warn("SW update error:", err));
      setNeedRefresh(false);
    }
  }, [updateSWFn]);

  return (
    <OfflineSyncContext.Provider
      value={{
        isOnline,
        isSyncing,
        pendingCount,
        lastSyncedAt,
        triggerSync,
        queueOfflineChange,
        clearQueue,
        needRefresh,
        updateServiceWorker,
      }}
    >
      {children}
    </OfflineSyncContext.Provider>
  );
}

export function useOfflineSync() {
  const context = useContext(OfflineSyncContext);
  if (!context) {
    throw new Error("useOfflineSync must be used within an OfflineSyncProvider");
  }
  return context;
}
