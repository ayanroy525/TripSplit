import React, { useState } from "react";
import { useNotifications } from "../context/NotificationContext";
import { NotificationType, Trip } from "../types";
import {
  Bell,
  CheckCheck,
  Trash2,
  X,
  Smartphone,
  Sliders,
  Receipt,
  CheckCircle2,
  UserPlus,
  TrendingDown,
  ArrowRight,
  Volume2,
  VolumeX,
} from "lucide-react";

interface NotificationCenterModalProps {
  isOpen: boolean;
  onClose: () => void;
  trip?: Trip;
  currentUserId?: string;
  onNavigateTab: (tabId: string) => void;
}

export function NotificationCenterModal({
  isOpen,
  onClose,
  onNavigateTab,
}: NotificationCenterModalProps) {
  const {
    notifications,
    unreadCount,
    preferences,
    updatePreferences,
    markAsRead,
    markAllAsRead,
    clearAll,
    deleteNotification,
    pushPermission,
    requestPushPermission,
    isPushSupported,
  } = useNotifications();

  const [activeTab, setActiveTab] = useState<"inbox" | "settings">("inbox");
  const [filterType, setFilterType] = useState<
    "all" | "unread" | "expense" | "settlement" | "member"
  >("all");
  const [dismissedPushBanner, setDismissedPushBanner] = useState(false);
  const [isRequestingPush, setIsRequestingPush] = useState(false);

  // Filter list based on selected chip
  const filteredList = notifications.filter((n) => {
    if (filterType === "unread") return !n.read;
    if (filterType === "expense")
      return (
        n.type === "expense_added" ||
        n.type === "expense_updated" ||
        n.type === "expense_deleted"
      );
    if (filterType === "settlement")
      return (
        n.type === "payment_recorded" ||
        n.type === "payment_confirmed" ||
        n.type === "settlement_requested" ||
        n.type === "settlement_confirmed" ||
        n.type === "settlement_cancelled" ||
        n.type === "debt_reminder"
      );
    if (filterType === "member")
      return (
        n.type === "member_joined" ||
        n.type === "member_added" ||
        n.type === "member_updated"
      );
    return true;
  });

  const handleEnablePush = async () => {
    setIsRequestingPush(true);
    try {
      const granted = await requestPushPermission();
      if (granted) {
        setDismissedPushBanner(true);
      }
    } finally {
      setIsRequestingPush(false);
    }
  };

  const formatTimeAgo = (dateStr: string) => {
    try {
      const now = Date.now();
      const time = new Date(dateStr).getTime();
      const diff = Math.max(0, Math.floor((now - time) / 1000));

      if (diff < 60) return "Just now";
      if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
      if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
      return `${Math.floor(diff / 86400)}d ago`;
    } catch {
      return "Recently";
    }
  };

  const getTypeMeta = (type: NotificationType) => {
    switch (type) {
      case "expense_added":
        return {
          icon: <Receipt size={16} style={{ color: "var(--c-cat-activities-color)" }} />,
          bgStyle: {
            backgroundColor: "var(--c-cat-activities-bg)",
            borderColor: "color-mix(in srgb, var(--c-cat-activities-color) 30%, transparent)",
          },
          accentColor: "var(--c-cat-activities-text)",
          badge: "Expense",
        };
      case "expense_updated":
        return {
          icon: <Receipt size={16} style={{ color: "var(--c-info)" }} />,
          bgStyle: {
            backgroundColor: "var(--c-infoSoft)",
            borderColor: "color-mix(in srgb, var(--c-info) 30%, transparent)",
          },
          accentColor: "var(--c-info)",
          badge: "Updated",
        };
      case "expense_deleted":
        return {
          icon: <Trash2 size={16} style={{ color: "var(--c-rust)" }} />,
          bgStyle: {
            backgroundColor: "var(--c-rustSoft)",
            borderColor: "color-mix(in srgb, var(--c-rust) 30%, transparent)",
          },
          accentColor: "var(--c-rust)",
          badge: "Deleted",
        };
      case "payment_recorded":
      case "payment_confirmed":
      case "settlement_requested":
      case "settlement_confirmed":
        return {
          icon: <CheckCircle2 size={16} style={{ color: "var(--c-positive)" }} />,
          bgStyle: {
            backgroundColor: "var(--c-positiveSoft)",
            borderColor: "color-mix(in srgb, var(--c-positive) 30%, transparent)",
          },
          accentColor: "var(--c-positive)",
          badge: "Settlement",
        };
      case "member_joined":
      case "member_added":
      case "member_updated":
        return {
          icon: <UserPlus size={16} style={{ color: "var(--c-plum)" }} />,
          bgStyle: {
            backgroundColor: "var(--c-plumSoft)",
            borderColor: "color-mix(in srgb, var(--c-plum) 30%, transparent)",
          },
          accentColor: "var(--c-plum)",
          badge: "Member",
        };
      case "debt_reminder":
        return {
          icon: <TrendingDown size={16} style={{ color: "var(--c-marigoldDark)" }} />,
          bgStyle: {
            backgroundColor: "var(--c-badge-yellow-bg)",
            borderColor: "color-mix(in srgb, var(--c-marigold) 30%, transparent)",
          },
          accentColor: "var(--c-marigoldDark)",
          badge: "Reminder",
        };
      default:
        return {
          icon: <Bell size={16} style={{ color: "var(--c-teal)" }} />,
          bgStyle: {
            backgroundColor: "var(--c-tealSoft)",
            borderColor: "color-mix(in srgb, var(--c-teal) 30%, transparent)",
          },
          accentColor: "var(--c-teal)",
          badge: "Notice",
        };
    }
  };

  if (!isOpen) return null;

  return (
    <div
      id="modal-notification-center"
      className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-4 bg-[var(--c-modal-overlay)] animate-in fade-in duration-150"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="rounded-2xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden shadow-2xl border animate-in zoom-in-95 duration-200"
        style={{
          backgroundColor: "var(--c-paper, #F6F1E6)",
          color: "var(--c-ink, #2A241D)",
          borderColor: "var(--c-line, #E3D9C8)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="px-5 py-4 border-b flex items-center justify-between sticky top-0 z-10"
          style={{
            backgroundColor: "var(--c-paper, #F6F1E6)",
            borderColor: "var(--c-line, #E3D9C8)",
          }}
        >
          <div className="flex items-center gap-3">
            <div
              className="w-10 h-10 rounded-xl flex items-center justify-center border shadow-xs"
              style={{
                backgroundColor: "var(--c-tealSoft, rgba(31, 98, 89, 0.10))",
                color: "var(--c-teal, #1F6259)",
                borderColor: "var(--c-line, #E3D9C8)",
              }}
            >
              <Bell size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2
                  className="text-lg font-bold tracking-tight"
                  style={{ color: "var(--c-ink, #2A241D)" }}
                >
                  Notifications
                </h2>
                {unreadCount > 0 && (
                  <span
                    className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold border"
                    style={{
                      backgroundColor: "var(--c-rustSoft, rgba(180, 67, 47, 0.10))",
                      color: "var(--c-rust, #B4432F)",
                      borderColor: "var(--c-rust, #B4432F)",
                    }}
                  >
                    {unreadCount} new
                  </span>
                )}
              </div>
              <p
                className="text-xs font-medium"
                style={{ color: "var(--c-inkSoft, #776C5C)" }}
              >
                Activity, settlement updates & alerts
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {unreadCount > 0 && activeTab === "inbox" && (
              <button
                id="btn-notif-mark-all-read"
                type="button"
                onClick={markAllAsRead}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-transparent transition-colors cursor-pointer hover:opacity-80"
                style={{
                  color: "var(--c-teal, #1F6259)",
                  backgroundColor: "var(--c-tealSoft, rgba(31, 98, 89, 0.10))",
                  borderColor: "var(--c-line, #E3D9C8)",
                }}
                title="Mark all as read"
              >
                <CheckCheck size={14} />
                <span className="hidden sm:inline">Mark all read</span>
              </button>
            )}

            <button
              id="btn-close-notif-modal"
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer hover:opacity-80"
              style={{
                color: "var(--c-inkSoft, #776C5C)",
                backgroundColor: "var(--c-paperDark, #EFE8DA)",
              }}
              aria-label="Close"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Tab Selector */}
        <div
          className="px-5 pt-3 pb-2 border-b flex items-center justify-between gap-2"
          style={{
            backgroundColor: "var(--c-paper, #F6F1E6)",
            borderColor: "var(--c-line, #E3D9C8)",
          }}
        >
          <div
            className="flex items-center p-0.5 rounded-xl text-xs font-medium w-full sm:w-auto border"
            style={{
              backgroundColor: "var(--c-paperDark, #EFE8DA)",
              borderColor: "var(--c-line, #E3D9C8)",
            }}
          >
            <button
              type="button"
              onClick={() => setActiveTab("inbox")}
              className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-2.5 sm:px-4 py-1.5 rounded-lg whitespace-nowrap text-[11.5px] sm:text-xs transition-all cursor-pointer"
              style={{
                backgroundColor:
                  activeTab === "inbox" ? "var(--c-card, #FFFDF8)" : "transparent",
                color:
                  activeTab === "inbox"
                    ? "var(--c-ink, #2A241D)"
                    : "var(--c-inkSoft, #776C5C)",
                fontWeight: activeTab === "inbox" ? 600 : 500,
              }}
            >
              <Bell
                size={13}
                className="shrink-0"
                style={{
                  color:
                    activeTab === "inbox"
                      ? "var(--c-teal, #1F6259)"
                      : "var(--c-inkSoft, #776C5C)",
                }}
              />
              <span>Activity Feed</span>
              {unreadCount > 0 && (
                <span
                  className="ml-1 px-1.5 py-0.2 rounded-full text-[10px] font-bold text-white"
                  style={{ backgroundColor: "var(--c-rust, #B4432F)" }}
                >
                  {unreadCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("settings")}
              className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-2.5 sm:px-4 py-1.5 rounded-lg whitespace-nowrap text-[11.5px] sm:text-xs transition-all cursor-pointer"
              style={{
                backgroundColor:
                  activeTab === "settings" ? "var(--c-card, #FFFDF8)" : "transparent",
                color:
                  activeTab === "settings"
                    ? "var(--c-ink, #2A241D)"
                    : "var(--c-inkSoft, #776C5C)",
                fontWeight: activeTab === "settings" ? 600 : 500,
              }}
            >
              <Sliders
                size={13}
                className="shrink-0"
                style={{
                  color:
                    activeTab === "settings"
                      ? "var(--c-teal, #1F6259)"
                      : "var(--c-inkSoft, #776C5C)",
                }}
              />
              <span>Preferences</span>
            </button>
          </div>

          {activeTab === "inbox" && notifications.length > 0 && (
            <button
              type="button"
              onClick={clearAll}
              className="text-xs flex items-center gap-1 font-medium transition-colors ml-auto shrink-0 cursor-pointer hover:opacity-80"
              style={{ color: "var(--c-inkSoft, #776C5C)" }}
              title="Clear all notifications"
            >
              <Trash2 size={13} />
              <span className="hidden sm:inline">Clear feed</span>
            </button>
          )}
        </div>

        {/* Modal Body */}
        <div
          className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3 pb-8"
          style={{ backgroundColor: "var(--c-paper, #F6F1E6)" }}
        >
          {activeTab === "inbox" && (
            <>
              {/* Optional Push Banner */}
              {pushPermission !== "granted" &&
                isPushSupported &&
                !dismissedPushBanner && (
                  <div
                    className="border rounded-xl p-3.5 flex items-center justify-between gap-3 shadow-xs"
                    style={{
                      backgroundColor: "var(--c-tealSoft, rgba(31, 98, 89, 0.10))",
                      borderColor: "var(--c-teal, #1F6259)",
                    }}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                        style={{
                          backgroundColor: "var(--c-teal, #1F6259)",
                          color: "var(--c-teal-contrast-text, #FFFDF8)",
                        }}
                      >
                        <Smartphone size={16} />
                      </div>
                      <div className="min-w-0">
                        <h4
                          className="text-xs font-bold leading-snug"
                          style={{ color: "var(--c-ink, #2A241D)" }}
                        >
                          Enable Instant Device Alerts
                        </h4>
                        <p
                          className="text-[11px] leading-snug line-clamp-2"
                          style={{ color: "var(--c-inkSoft, #776C5C)" }}
                        >
                          Get notified when expenses or payments are added
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={handleEnablePush}
                        disabled={isRequestingPush}
                        className="px-3 py-1.5 text-xs font-semibold rounded-lg shadow-xs transition-opacity cursor-pointer hover:opacity-90"
                        style={{
                          backgroundColor: "var(--c-teal, #1F6259)",
                          color: "var(--c-teal-contrast-text, #FFFDF8)",
                        }}
                      >
                        {isRequestingPush ? "Prompting..." : "Enable"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setDismissedPushBanner(true)}
                        className="p-1 rounded-md cursor-pointer hover:opacity-80"
                        style={{ color: "var(--c-inkSoft, #776C5C)" }}
                        title="Dismiss"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  </div>
                )}

              {/* Filter Pills */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none px-1 pr-4">
                {[
                  { id: "all", label: "All", count: notifications.length },
                  { id: "unread", label: "Unread", count: unreadCount },
                  { id: "expense", label: "Expenses" },
                  { id: "settlement", label: "Settle" },
                  { id: "member", label: "Members" },
                ].map((f) => {
                  const isActive = filterType === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setFilterType(f.id as any)}
                      className="px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap transition-all flex items-center gap-1.5 border cursor-pointer"
                      style={{
                        backgroundColor: isActive
                          ? "var(--c-teal, #1F6259)"
                          : "var(--c-paperDark, #EFE8DA)",
                        color: isActive
                          ? "var(--c-teal-contrast-text, #FFFDF8)"
                          : "var(--c-inkSoft, #776C5C)",
                        borderColor: isActive
                          ? "var(--c-teal, #1F6259)"
                          : "var(--c-line, #E3D9C8)",
                        fontWeight: isActive ? 600 : 500,
                      }}
                    >
                      <span>{f.label}</span>
                      {f.count !== undefined && f.count > 0 && (
                        <span
                          className="text-[10px] px-1.5 py-0.2 rounded-full font-bold"
                          style={{
                            backgroundColor: isActive
                              ? "var(--c-teal-contrast-text, #FFFDF8)"
                              : "var(--c-line, #E3D9C8)",
                            color: isActive
                              ? "var(--c-teal, #1F6259)"
                              : "var(--c-ink, #2A241D)",
                          }}
                        >
                          {f.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Notification Cards List */}
              {filteredList.length === 0 ? (
                <div className="py-12 text-center flex flex-col items-center justify-center">
                  <div
                    className="w-12 h-12 rounded-2xl flex items-center justify-center mb-3 border"
                    style={{
                      backgroundColor: "var(--c-paperDark, #EFE8DA)",
                      borderColor: "var(--c-line, #E3D9C8)",
                    }}
                  >
                    <CheckCheck
                      size={22}
                      style={{ color: "var(--c-teal, #1F6259)" }}
                    />
                  </div>
                  <h3
                    className="text-sm font-bold mb-1"
                    style={{ color: "var(--c-ink, #2A241D)" }}
                  >
                    You're all caught up!
                  </h3>
                  <p
                    className="text-xs max-w-xs"
                    style={{ color: "var(--c-inkSoft, #776C5C)" }}
                  >
                    {filterType === "unread"
                      ? "No unread notifications right now."
                      : "Expenses, settlements and member activity from your trips will appear here."}
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredList.map((n) => {
                    const meta = getTypeMeta(n.type);

                    return (
                      <div
                        key={n.id}
                        id={`notif-item-${n.id}`}
                        onClick={() => {
                          if (!n.read) markAsRead(n.id);
                        }}
                        className="group relative p-3 rounded-xl border transition-all cursor-pointer"
                        style={{
                          backgroundColor: !n.read
                            ? "var(--c-card-unread, rgba(31, 98, 89, 0.06))"
                            : "var(--c-card, #FFFDF8)",
                          borderColor: !n.read
                            ? "var(--c-teal, #1F6259)"
                            : "var(--c-line, #E3D9C8)",
                        }}
                      >
                        <div className="flex items-start gap-2.5">
                          {/* Icon Container */}
                          <div
                            className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border"
                            style={meta.bgStyle}
                          >
                            {meta.icon}
                          </div>

                          {/* Main Body */}
                          <div className="flex-1 min-w-0">
                            {/* Single-line summary: what happened + when */}
                            <div className="flex items-start justify-between gap-2">
                              <p
                                className="text-xs leading-snug break-words"
                                style={{
                                  color: !n.read
                                    ? "var(--c-ink, #2A241D)"
                                    : "var(--c-inkSoft, #776C5C)",
                                }}
                              >
                                {n.body}
                              </p>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {!n.read && (
                                  <span
                                    className="w-2 h-2 rounded-full"
                                    style={{ backgroundColor: "var(--c-teal, #1F6259)" }}
                                    title="Unread"
                                  />
                                )}
                                <span
                                  className="text-[10px] font-medium whitespace-nowrap"
                                  style={{ color: "var(--c-inkSoft, #776C5C)" }}
                                >
                                  {formatTimeAgo(n.timestamp)}
                                </span>
                              </div>
                            </div>

                            {/* Context line: trip + category + View, only when useful */}
                            <div className="flex items-center gap-2 mt-1.5 text-[11px]">
                              <span
                                className="inline-flex items-center px-1.5 py-0.5 rounded-md border shrink-0"
                                style={{
                                  color: meta.accentColor,
                                  backgroundColor: "var(--c-paperDark, #EFE8DA)",
                                  borderColor: "var(--c-line, #E3D9C8)",
                                }}
                              >
                                {meta.badge}
                              </span>
                              <span
                                className="font-medium truncate min-w-0"
                                style={{ color: "var(--c-inkSoft, #776C5C)" }}
                                title={n.tripTitle}
                              >
                                {n.tripTitle}
                              </span>
                              <div className="flex items-center gap-0.5 ml-auto shrink-0">
                                {n.targetTab && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      markAsRead(n.id);
                                      onNavigateTab(n.targetTab);
                                      onClose();
                                    }}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-semibold cursor-pointer hover:opacity-80"
                                    style={{
                                      color: "var(--c-teal, #1F6259)",
                                      backgroundColor:
                                        "var(--c-tealSoft, rgba(31, 98, 89, 0.10))",
                                    }}
                                  >
                                    View <ArrowRight size={10} />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    deleteNotification(n.id);
                                  }}
                                  className="p-1 rounded cursor-pointer hover:opacity-80"
                                  style={{ color: "var(--c-inkSoft, #776C5C)" }}
                                  title="Delete"
                                >
                                  <Trash2 size={11} />
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {activeTab === "settings" && (
            <div className="space-y-4">
              {/* Push Notifications Card */}
              <div
                className="p-4 rounded-xl border space-y-3"
                style={{
                  backgroundColor: "var(--c-paperDark, #EFE8DA)",
                  borderColor: "var(--c-line, #E3D9C8)",
                }}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div
                      className="w-8 h-8 rounded-lg flex items-center justify-center"
                      style={{
                        backgroundColor: "var(--c-tealSoft, rgba(31, 98, 89, 0.10))",
                        color: "var(--c-teal, #1F6259)",
                      }}
                    >
                      <Smartphone size={16} />
                    </div>
                    <div>
                      <h4
                        className="text-xs font-bold"
                        style={{ color: "var(--c-ink, #2A241D)" }}
                      >
                        Browser Push Notifications
                      </h4>
                      <p
                        className="text-[11px]"
                        style={{ color: "var(--c-inkSoft, #776C5C)" }}
                      >
                        Alerts on this device while the app is open
                      </p>
                    </div>
                  </div>

                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={preferences.browserPush}
                      onChange={(e) => updatePreferences({ browserPush: e.target.checked })}
                      className="sr-only peer"
                    />
                    <div
                      className="w-9 h-5 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all"
                      style={{
                        backgroundColor: preferences.browserPush
                          ? "var(--c-teal, #1F6259)"
                          : "var(--c-line, #E3D9C8)",
                      }}
                    />
                  </label>
                </div>

                <div
                  className="p-2.5 rounded-lg border flex items-center justify-between text-xs"
                  style={{
                    backgroundColor: "var(--c-card, #FFFDF8)",
                    borderColor: "var(--c-line, #E3D9C8)",
                  }}
                >
                  <div className="flex items-center gap-2">
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{
                        backgroundColor:
                          pushPermission === "granted"
                            ? "var(--c-positive)"
                            : pushPermission === "denied"
                            ? "var(--c-rust)"
                            : "var(--c-marigold)",
                      }}
                    />
                    <span
                      className="font-medium"
                      style={{ color: "var(--c-inkSoft, #776C5C)" }}
                    >
                      Status:{" "}
                      <strong style={{ color: "var(--c-ink, #2A241D)" }}>
                        {pushPermission === "granted"
                          ? "Active & Permitted"
                          : pushPermission === "denied"
                          ? "Blocked by Browser"
                          : "Permission Needed"}
                      </strong>
                    </span>
                  </div>

                  {pushPermission !== "granted" ? (
                    <button
                      type="button"
                      onClick={handleEnablePush}
                      className="px-2.5 py-1 rounded-md text-[11px] font-semibold transition-opacity cursor-pointer hover:opacity-90"
                      style={{
                        backgroundColor: "var(--c-teal, #1F6259)",
                        color: "var(--c-teal-contrast-text, #FFFDF8)",
                      }}
                    >
                      Allow Push
                    </button>
                  ) : (
                    <span
                      className="text-[11px] font-semibold shrink-0"
                      style={{ color: "var(--c-teal, #1F6259)" }}
                    >
                      Enabled
                    </span>
                  )}
                </div>
              </div>

              {/* Sound & In-App Toasts */}
              <div
                className="p-4 rounded-xl border space-y-3"
                style={{
                  backgroundColor: "var(--c-paperDark, #EFE8DA)",
                  borderColor: "var(--c-line, #E3D9C8)",
                }}
              >
                <h4
                  className="text-xs font-bold tracking-tight"
                  style={{ color: "var(--c-ink, #2A241D)" }}
                >
                  Display & Sound
                </h4>

                <div className="space-y-2.5">
                  <label
                    className="flex items-center justify-between p-2 rounded-lg cursor-pointer transition-colors"
                    style={{ backgroundColor: "var(--c-paper, #F6F1E6)" }}
                  >
                    <div>
                      <div
                        className="text-xs font-semibold"
                        style={{ color: "var(--c-ink, #2A241D)" }}
                      >
                        In-App Toast Banners
                      </div>
                      <div
                        className="text-[11px]"
                        style={{ color: "var(--c-inkSoft, #776C5C)" }}
                      >
                        Show pop-up notification cards on the top-right
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={preferences.inAppToasts}
                      onChange={(e) => updatePreferences({ inAppToasts: e.target.checked })}
                      className="w-4 h-4 rounded"
                      style={{ accentColor: "var(--c-teal, #1F6259)" }}
                    />
                  </label>

                  <label
                    className="flex items-center justify-between p-2 rounded-lg cursor-pointer transition-colors"
                    style={{ backgroundColor: "var(--c-paper, #F6F1E6)" }}
                  >
                    <div className="flex items-center gap-2">
                      {preferences.soundEnabled ? (
                        <Volume2
                          size={16}
                          style={{ color: "var(--c-teal, #1F6259)" }}
                        />
                      ) : (
                        <VolumeX
                          size={16}
                          style={{ color: "var(--c-inkSoft, #776C5C)" }}
                        />
                      )}
                      <div>
                        <div
                          className="text-xs font-semibold"
                          style={{ color: "var(--c-ink, #2A241D)" }}
                        >
                          Audio Chimes
                        </div>
                        <div
                          className="text-[11px]"
                          style={{ color: "var(--c-inkSoft, #776C5C)" }}
                        >
                          Play soft synthesized tone on new notifications
                        </div>
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={preferences.soundEnabled}
                      onChange={(e) => updatePreferences({ soundEnabled: e.target.checked })}
                      className="w-4 h-4 rounded"
                      style={{ accentColor: "var(--c-teal, #1F6259)" }}
                    />
                  </label>
                </div>
              </div>

              {/* Event Type Filters */}
              <div
                className="p-4 rounded-xl border space-y-3"
                style={{
                  backgroundColor: "var(--c-paperDark, #EFE8DA)",
                  borderColor: "var(--c-line, #E3D9C8)",
                }}
              >
                <h4
                  className="text-xs font-bold tracking-tight"
                  style={{ color: "var(--c-ink, #2A241D)" }}
                >
                  Activity Alerts
                </h4>
                <p
                  className="text-[11px] -mt-1"
                  style={{ color: "var(--c-inkSoft, #776C5C)" }}
                >
                  Choose which trip events create alerts for you.
                </p>

                <div className="space-y-2">
                  {[
                    {
                      key: "notifyOnExpense" as const,
                      label: "Expenses Added & Edited",
                      desc: "When you add or adjust trip spending",
                    },
                    {
                      key: "notifyOnSettlement" as const,
                      label: "Payments & Settlements",
                      desc: "When you record or confirm a payment",
                    },
                  ].map((item) => (
                    <label
                      key={item.key}
                      className="flex items-center justify-between p-1.5 rounded-lg cursor-pointer transition-colors"
                      style={{ backgroundColor: "var(--c-paper, #F6F1E6)" }}
                    >
                      <div>
                        <div
                          className="text-xs font-semibold"
                          style={{ color: "var(--c-ink, #2A241D)" }}
                        >
                          {item.label}
                        </div>
                        <div
                          className="text-[11px]"
                          style={{ color: "var(--c-inkSoft, #776C5C)" }}
                        >
                          {item.desc}
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={preferences[item.key]}
                        onChange={(e) =>
                          updatePreferences({ [item.key]: e.target.checked })
                        }
                        className="w-4 h-4 rounded"
                        style={{ accentColor: "var(--c-teal, #1F6259)" }}
                      />
                    </label>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className="px-5 py-3 border-t flex items-center justify-between"
          style={{
            backgroundColor: "var(--c-paper, #F6F1E6)",
            borderColor: "var(--c-line, #E3D9C8)",
          }}
        >
          <div
            className="flex items-center gap-2 text-xs"
            style={{ color: "var(--c-inkSoft, #776C5C)" }}
          >
            <span
              className="w-2 h-2 rounded-full"
              style={{
                backgroundColor:
                  pushPermission === "granted" ? "var(--c-positive)" : "var(--c-marigold)",
              }}
            />
            <span>
              Push alerts:{" "}
              <strong style={{ color: "var(--c-ink, #2A241D)" }}>
                {pushPermission === "granted" ? "Enabled" : "In-App only"}
              </strong>
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 border text-xs font-semibold rounded-lg shadow-xs transition-colors cursor-pointer hover:opacity-80"
            style={{
              backgroundColor: "var(--c-paperDark, #EFE8DA)",
              borderColor: "var(--c-line, #E3D9C8)",
              color: "var(--c-ink, #2A241D)",
            }}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
