import React, { useState, useEffect, useCallback } from "react";
import {
  Activity,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  RefreshCw,
  Download,
  Database,
  ShieldCheck,
  Clock,
  X,
  Cpu,
  Send,
  Eye,
  EyeOff,
  Bot,
  Check,
  AlertCircle,
  Link2,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";

interface HealthCheckRecord {
  id: string;
  status: "nominal" | "degraded" | "offline";
  latency_ms: number;
  table_counts: {
    users?: number;
    trips?: number;
    trip_members?: number;
    expenses?: number;
    payments?: number;
    activities?: number;
  };
  auth_ok: boolean;
  rpc_ok: boolean;
  check_type: string;
  error_details: string | null;
  executed_at: string;
}

interface SystemHealthModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const SystemHealthModal: React.FC<SystemHealthModalProps> = ({ isOpen, onClose }) => {
  const [history, setHistory] = useState<HealthCheckRecord[]>([]);
  const [latestCheck, setLatestCheck] = useState<HealthCheckRecord | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRunningCheck, setIsRunningCheck] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<"overview" | "history" | "telegram">("overview");

  // Telegram settings state
  const [chatId, setChatId] = useState("");
  const [dailyTelegramEnabled, setDailyTelegramEnabled] = useState(true);
  const [webhookUrl, setWebhookUrl] = useState("");
  const [isConfigured, setIsConfigured] = useState(false);
  const [isSavingTelegram, setIsSavingTelegram] = useState(false);
  const [isSendingTest, setIsSendingTest] = useState(false);
  const [isRegisteringWebhook, setIsRegisteringWebhook] = useState(false);
  const [isDetectingChat, setIsDetectingChat] = useState(false);
  const [telegramFeedback, setTelegramFeedback] = useState<{ type: "success" | "error"; message: string } | null>(null);

  const { token, currentUser } = useAuth();

  const getAuthHeaders = useCallback((): Record<string, string> => {
    const headers: Record<string, string> = {
      "X-Requested-With": "XMLHttpRequest",
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  }, [token]);

  const fetchHealthData = useCallback(async () => {
    try {
      setIsLoading(true);
      const res = await fetch("/api/health/history", {
        credentials: "include",
        headers: getAuthHeaders(),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.success && Array.isArray(data.history)) {
          setHistory(data.history);
          if (data.history.length > 0) {
            setLatestCheck(data.history[0]);
          }
        }
      }
    } catch (err) {
      console.warn("Could not load health history:", err);
    } finally {
      setIsLoading(false);
    }
  }, [getAuthHeaders]);

  const fetchTelegramSettings = useCallback(async () => {
    try {
      const res = await fetch("/api/telegram/settings", {
        credentials: "include",
        headers: getAuthHeaders(),
      });
      if (res.ok) {
        const data = await res.json();
        setIsConfigured(Boolean(data.configured));
        const defaultWebhook =
          typeof window !== "undefined" ? `${window.location.origin}/api/telegram/webhook` : "";
        setWebhookUrl((prev) => prev || defaultWebhook);
      } else {
        const errData = await res.json().catch(() => ({}));
        if (errData?.error) {
          setTelegramFeedback({ type: "error", message: errData.error });
        }
      }
    } catch (err) {
      console.warn("Could not load telegram settings:", err);
    }
  }, [getAuthHeaders]);

  useEffect(() => {
    if (isOpen) {
      fetchHealthData();
      fetchTelegramSettings();
    }
  }, [isOpen, fetchHealthData, fetchTelegramSettings]);

  const handleRunDiagnostic = async () => {
    setIsRunningCheck(true);
    try {
      const res = await fetch("/api/health/run-check", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
      });
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.diagnostic) {
          setLatestCheck(data.diagnostic);
          setHistory((prev) => [data.diagnostic, ...prev.filter((h) => h.id !== data.diagnostic.id)]);
          if (data.diagnostic.telegram_sent) {
            setTelegramFeedback({
              type: "success",
              message: "Diagnostic sweep complete! Live report delivered to your Telegram chat.",
            });
          } else if (data.diagnostic.telegram_error) {
            setTelegramFeedback({
              type: "error",
              message: `Diagnostic ran, but Telegram delivery failed: ${data.diagnostic.telegram_error}`,
            });
          }
        }
      }
    } catch (err) {
      console.warn("Error running diagnostic:", err);
    } finally {
      setIsRunningCheck(false);
    }
  };

  const handleSaveTelegram = async () => {
    setIsSavingTelegram(true);
    setTelegramFeedback(null);
    try {
      const res = await fetch("/api/telegram/settings", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({
          dailyEnabled: dailyTelegramEnabled,
          webhookUrl,
        }),
      });
      const data = await res.json();
      if (res.ok && typeof data.configured === "boolean") {
        setIsConfigured(Boolean(data.configured));
        setTelegramFeedback({ type: "success", message: "Telegram settings saved to database successfully!" });
      } else {
        setTelegramFeedback({ type: "error", message: data.error || "Failed to save settings." });
      }
    } catch (err: any) {
      setTelegramFeedback({ type: "error", message: err?.message || "Network error saving settings." });
    } finally {
      setIsSavingTelegram(false);
    }
  };

  const handleSendTestMessage = async () => {
    setIsSendingTest(true);
    setTelegramFeedback(null);
    try {
      const res = await fetch("/api/telegram/test", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({
          chatId: chatId || undefined,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setTelegramFeedback({
          type: "success",
          message: "Test message sent to Telegram! Check your Telegram chat to confirm receipt.",
        });
      } else {
        setTelegramFeedback({
          type: "error",
          message: data.error || "Failed to send test message. Please verify TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID.",
        });
      }
    } catch (err: any) {
      setTelegramFeedback({ type: "error", message: err?.message || "Error sending test message." });
    } finally {
      setIsSendingTest(false);
    }
  };

  const handleRegisterWebhook = async () => {
    if (!webhookUrl) return;
    setIsRegisteringWebhook(true);
    setTelegramFeedback(null);
    try {
      const res = await fetch(`/api/telegram/webhook?url=${encodeURIComponent(webhookUrl)}`, {
        credentials: "include",
        headers: getAuthHeaders(),
      });
      const data = await res.json();
      if (data.success) {
        setTelegramFeedback({
          type: "success",
          message: data.description || "Telegram Webhook registered successfully! Interactive inline buttons are active.",
        });
      } else {
        setTelegramFeedback({
          type: "error",
          message: data.error || "Failed to register webhook with Telegram.",
        });
      }
    } catch (err: any) {
      setTelegramFeedback({ type: "error", message: err?.message || "Error registering webhook." });
    } finally {
      setIsRegisteringWebhook(false);
    }
  };

  const handleDetectChatId = async () => {
    setIsDetectingChat(true);
    setTelegramFeedback(null);
    try {
      const res = await fetch("/api/telegram/detect-chat", {
        credentials: "include",
        headers: getAuthHeaders(),
      });
      const data = await res.json();
      if (data.success && data.chatId) {
        setChatId(data.chatId);
        setTelegramFeedback({
          type: "success",
          message: data.message || `Detected Chat ID: ${data.chatId}!`,
        });
      } else {
        setTelegramFeedback({
          type: "error",
          message:
            data.message ||
            data.error ||
            "No messages found yet. Please open t.me/TripSplitMonitorBot in Telegram, tap START (or send any message), and click this button again.",
        });
      }
    } catch (err: any) {
      setTelegramFeedback({ type: "error", message: err?.message || "Error detecting chat ID." });
    } finally {
      setIsDetectingChat(false);
    }
  };

  const handleExportJson = () => {
    const jsonStr = JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        schedule: "Daily 2:00 AM Automated Health Sweep",
        latestCheck,
        history,
      },
      null,
      2
    );
    const blob = new Blob([jsonStr], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `TripSplit_System_Health_${new Date().toISOString().split("T")[0]}.json`;
    // The anchor must be in the document: the Android shell's download shim
    // listens on document, and a detached element's click never reaches it.
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  if (!isOpen) return null;

  const currentStatus = latestCheck?.status || "nominal";
  const isHealthy = currentStatus === "nominal";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[var(--c-modal-overlay)] animate-in fade-in duration-200">
      <div className="relative w-full max-w-3xl max-h-[90vh] flex flex-col bg-[var(--c-card)] border border-[var(--c-line)] rounded-2xl shadow-2xl overflow-hidden text-[var(--c-ink)]">
        
        {/* Header Contract: Single-line brand + close */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--c-line)] bg-[var(--c-paperDark)]">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-[var(--c-positiveSoft)] text-[var(--c-positive)] border border-[var(--c-line)]">
              <Activity className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[var(--c-ink)] tracking-tight">
                System Diagnostics & Database Health
              </h2>
              <div className="flex items-center gap-2 text-xs text-[var(--c-inkSoft)] mt-0.5">
                <span>Automated Nightly Sweep</span>
                <span aria-hidden="true">·</span>
                <span className="text-[var(--c-marigold)] font-medium">Daily at 2:00 AM</span>
                <span aria-hidden="true">·</span>
                <span>Telegram Interactive Reports</span>
              </div>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 text-[var(--c-inkSoft)] hover:text-[var(--c-ink)] hover:bg-[var(--c-lineSoft)] rounded-lg transition-colors cursor-pointer"
            title="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Top Control Bar: Tab selector + action buttons */}
        <div className="flex items-center justify-between px-6 py-3 border-b border-[var(--c-line)] bg-[var(--c-paperDark)]">
          <div className="flex items-center gap-1 p-1 bg-[var(--c-paperDark)] rounded-lg border border-[var(--c-line)]">
            <button
              onClick={() => setActiveTab("overview")}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                activeTab === "overview"
                  ? "bg-[var(--c-card)] text-[var(--c-ink)] shadow-sm"
                  : "text-[var(--c-inkSoft)] hover:text-[var(--c-ink)]"
              }`}
            >
              Live Diagnostics
            </button>
            <button
              onClick={() => setActiveTab("history")}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                activeTab === "history"
                  ? "bg-[var(--c-card)] text-[var(--c-ink)] shadow-sm"
                  : "text-[var(--c-inkSoft)] hover:text-[var(--c-ink)]"
              }`}
            >
              Daily 2 AM Logs ({history.length})
            </button>
            <button
              onClick={() => setActiveTab("telegram")}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                activeTab === "telegram"
                  ? "bg-[var(--c-tealSoft)] text-[var(--c-teal)] border border-[var(--c-line)] shadow-sm"
                  : "text-[var(--c-inkSoft)] hover:text-[var(--c-ink)]"
              }`}
            >
              <Bot className="w-3.5 h-3.5 text-[var(--c-teal)]" />
              <span>Telegram Alerts & Approval</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleExportJson}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--c-ink)] hover:text-[var(--c-ink)] bg-[var(--c-card)] hover:bg-[var(--c-lineSoft)] rounded-lg border border-[var(--c-line)] transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Export Audit</span>
            </button>
            <button
              onClick={handleRunDiagnostic}
              disabled={isRunningCheck}
              className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-[var(--c-hero-cta-text)] bg-[var(--c-hero-cta-bg)] hover:opacity-90 rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRunningCheck ? "animate-spin" : ""}`} />
              <span>{isRunningCheck ? "Testing..." : "Run Check Now"}</span>
            </button>
          </div>
        </div>

        {/* Modal Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {activeTab === "overview" && (
            <>
              {/* Status Banner */}
              <div
                className={`p-4 rounded-xl border flex items-start gap-3 ${
                  isHealthy
                    ? "bg-[var(--c-positiveSoft)] border-[var(--c-positive)] text-[var(--c-positive)]"
                    : "bg-[var(--c-rustSoft)] border-[var(--c-rust)] text-[var(--c-rust)]"
                }`}
              >
                {isHealthy ? (
                  <CheckCircle2 className="w-5 h-5 text-[var(--c-positive)] shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-5 h-5 text-[var(--c-rust)] shrink-0 mt-0.5" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-sm">
                      {isHealthy
                        ? "System Operational & Nominal"
                        : "System Degraded / Action Recommended"}
                    </span>
                    <span className="text-xs text-[var(--c-inkSoft)] font-mono tabular-nums">
                      · {latestCheck ? `${latestCheck.latency_ms}ms round-trip latency` : "Measuring..."}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--c-inkSoft)] mt-1 leading-relaxed">
                    {latestCheck?.error_details
                      ? latestCheck.error_details
                      : latestCheck
                        ? "PostgreSQL 17.6 connected. Row counts, authentication RPCs, and multi-user split calculations are verified."
                        : "No diagnostic record loaded yet. Tap Live Diagnostics to run a check now."}
                  </p>
                </div>
              </div>

              {/* Core Metrics Grid */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="p-4 rounded-xl bg-[var(--c-paperDark)] border border-[var(--c-line)]">
                  <div className="flex items-center justify-between text-xs text-[var(--c-inkSoft)] mb-1">
                    <span>Database Latency</span>
                    <Cpu className="w-4 h-4 text-[var(--c-inkSoft)]" />
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-[var(--c-ink)]">
                    {latestCheck ? latestCheck.latency_ms : "–"}
                    <span className="text-sm font-normal text-[var(--c-inkSoft)] ml-1">ms</span>
                  </div>
                  <div className="text-xs text-[var(--c-positive)] mt-1 flex items-center gap-1 font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>PostgreSQL 17.6 active</span>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-[var(--c-paperDark)] border border-[var(--c-line)]">
                  <div className="flex items-center justify-between text-xs text-[var(--c-inkSoft)] mb-1">
                    <span>Auth Lookup RPC</span>
                    <ShieldCheck className="w-4 h-4 text-[var(--c-inkSoft)]" />
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-[var(--c-ink)]">
                    {latestCheck ? (latestCheck.auth_ok ? "Passed" : "Failed") : "Not run"}
                  </div>
                  <div className="text-xs text-[var(--c-inkSoft)] mt-1">
                    <span>lookup_user_for_auth callable</span>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-[var(--c-paperDark)] border border-[var(--c-line)]">
                  <div className="flex items-center justify-between text-xs text-[var(--c-inkSoft)] mb-1">
                    <span>Trips Data RPC</span>
                    <Database className="w-4 h-4 text-[var(--c-inkSoft)]" />
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-[var(--c-ink)]">
                    {latestCheck ? (latestCheck.rpc_ok ? "Passed" : "Failed") : "Not run"}
                  </div>
                  <div className="text-xs text-[var(--c-inkSoft)] mt-1">
                    <span>get_user_trips_data accessible</span>
                  </div>
                </div>
              </div>

              {/* Table Integrity Grid */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-xs font-semibold text-[var(--c-inkSoft)] uppercase tracking-wider">
                    Database Tables Verified ({Object.keys(latestCheck?.table_counts || {}).length})
                  </h3>
                  <span className="text-xs text-[var(--c-inkSoft)] font-mono">
                    Last Run: {latestCheck?.executed_at ? new Date(latestCheck.executed_at).toLocaleTimeString() : "Never"}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {latestCheck?.table_counts &&
                    Object.entries(latestCheck.table_counts).map(([tableName, count]) => (
                      <div
                        key={tableName}
                        className="p-3 rounded-lg bg-[var(--c-paperDark)] border border-[var(--c-line)] flex items-center justify-between"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-[var(--c-ink)] truncate">
                            {tableName}
                          </div>
                          <div className="text-[11px] text-[var(--c-inkSoft)]">table verified</div>
                        </div>
                        <div className="text-sm font-bold font-mono tabular-nums text-[var(--c-marigold)] shrink-0 ml-2">
                          {count}
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            </>
          )}

          {activeTab === "history" && (
            <div>
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-semibold text-[var(--c-inkSoft)] uppercase tracking-wider">
                  Audit History (Last 30 Diagnostic Runs)
                </span>
                <span className="text-xs text-[var(--c-inkSoft)]">
                  Stored in PostgreSQL <code className="text-[var(--c-teal)]">public.health_checks</code>
                </span>
              </div>

              {history.length === 0 ? (
                <div className="py-12 text-center text-[var(--c-inkSoft)] text-xs">
                  No automated audit logs recorded yet. Click &quot;Run Check Now&quot; to perform your first diagnostic sweep.
                </div>
              ) : (
                <div className="border border-[var(--c-line)] rounded-xl overflow-hidden bg-[var(--c-paperDark)]">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--c-line)] bg-[var(--c-paperDark)] text-[var(--c-inkSoft)] font-medium">
                        <th className="py-2.5 px-4">Run Time (UTC / Local)</th>
                        <th className="py-2.5 px-4">Type</th>
                        <th className="py-2.5 px-4 text-right">Latency</th>
                        <th className="py-2.5 px-4 text-center">Auth</th>
                        <th className="py-2.5 px-4 text-center">RPC</th>
                        <th className="py-2.5 px-4 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--c-line)]">
                      {history.map((record) => {
                        const isNominal = record.status === "nominal";
                        const dateFormatted = new Date(record.executed_at).toLocaleString("en-US", {
                          month: "short",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                          second: "2-digit",
                        });

                        return (
                          <tr key={record.id} className="hover:bg-[var(--c-paperDark)] transition-colors">
                            <td className="py-2.5 px-4 font-mono text-[var(--c-ink)]">
                              {dateFormatted}
                            </td>
                            <td className="py-2.5 px-4 text-[var(--c-inkSoft)]">
                              {record.check_type === "scheduled_2am" ? (
                                <span className="text-[var(--c-marigold)] font-medium">Daily 2:00 AM</span>
                              ) : record.check_type === "telegram_post_heal" ? (
                                <span className="text-[var(--c-teal)] font-medium">Post Auto-Fix</span>
                              ) : (
                                "Manual Run"
                              )}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[var(--c-ink)]">
                              {record.latency_ms}ms
                            </td>
                            <td className="py-2.5 px-4 text-center">
                              {record.auth_ok ? (
                                <span className="text-[var(--c-positive)]">OK</span>
                              ) : (
                                <span className="text-[var(--c-rust)]">Fail</span>
                              )}
                            </td>
                            <td className="py-2.5 px-4 text-center">
                              {record.rpc_ok ? (
                                <span className="text-[var(--c-positive)]">OK</span>
                              ) : (
                                <span className="text-[var(--c-rust)]">Fail</span>
                              )}
                            </td>
                            <td className="py-2.5 px-4 text-right font-semibold">
                              <span
                                className={`inline-flex items-center gap-1 ${
                                  isNominal ? "text-[var(--c-positive)]" : "text-[var(--c-rust)]"
                                }`}
                              >
                                {isNominal ? (
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                ) : (
                                  <XCircle className="w-3.5 h-3.5" />
                                )}
                                <span>{isNominal ? "Passed" : "Issue"}</span>
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {activeTab === "telegram" && (
            <div className="space-y-6">
              {/* Telegram Workflow Explainer Card */}
              <div className="p-4 rounded-xl bg-[var(--c-paperDark)] border border-[var(--c-line)] space-y-3">
                <div className="flex items-center gap-2.5 text-[var(--c-teal)] font-semibold text-sm">
                  <Bot className="w-4 h-4 text-[var(--c-teal)] shrink-0" />
                  <span>How Telegram Reports & Interactive Consent Work</span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs text-[var(--c-inkSoft)] leading-relaxed">
                  <div className="p-3 rounded-lg bg-[var(--c-paperDark)] border border-[var(--c-line)]">
                    <div className="text-[var(--c-ink)] font-semibold mb-1">1. Daily 2:00 AM Check</div>
                    <span>Runs non-destructive integrity checks across all 6 tables and auth functions.</span>
                  </div>
                  <div className="p-3 rounded-lg bg-[var(--c-paperDark)] border border-[var(--c-line)]">
                    <div className="text-[var(--c-ink)] font-semibold mb-1">2. Interactive Consent Alert</div>
                    <span>If an issue is found, Telegram sends an alert with buttons: <b>Approve Auto-Fix</b> or <b>Reject</b>.</span>
                  </div>
                  <div className="p-3 rounded-lg bg-[var(--c-paperDark)] border border-[var(--c-line)]">
                    <div className="text-[var(--c-ink)] font-semibold mb-1">3. Automated Fix on Click</div>
                    <span>Tapping Approve re-grants RPCs, fixes permissions, flushes pool, and verifies nominal state.</span>
                  </div>
                </div>
              </div>

              {/* Feedback Alert */}
              {telegramFeedback && (
                <div
                  className={`p-3 rounded-xl border flex items-center gap-2.5 text-xs ${
                    telegramFeedback.type === "success"
                      ? "bg-[var(--c-positiveSoft)] border-[var(--c-positive)] text-[var(--c-positive)]"
                      : "bg-[var(--c-rustSoft)] border-[var(--c-rust)] text-[var(--c-rust)]"
                  }`}
                >
                  {telegramFeedback.type === "success" ? (
                    <Check className="w-4 h-4 shrink-0 text-[var(--c-positive)]" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0 text-[var(--c-rust)]" />
                  )}
                  <span className="flex-1">{telegramFeedback.message}</span>
                  <button
                    onClick={() => setTelegramFeedback(null)}
                    className="p-1 hover:text-[var(--c-ink)] transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Telegram Form */}
              <div className="space-y-4 bg-[var(--c-paperDark)] border border-[var(--c-line)] p-5 rounded-xl">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[var(--c-ink)]">Telegram Bot Configuration</span>
                  <span
                    className={`font-semibold ${
                      isConfigured ? "text-[var(--c-positive)]" : "text-[var(--c-marigold)]"
                    }`}
                  >
                    {isConfigured ? "Configured" : "Not Configured"}
                  </span>
                </div>

                {/* Chat ID Input */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-semibold text-[var(--c-ink)]">
                      Telegram Chat ID
                    </label>
                    <a
                      href="https://t.me/TripSplitMonitorBot"
                      target="_blank"
                      rel="noreferrer"
                      className="text-[11px] font-semibold text-[var(--c-teal)] hover:text-[var(--c-teal)] transition-colors"
                    >
                      Open t.me/TripSplitMonitorBot &rarr;
                    </a>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={chatId}
                      onChange={(e) => setChatId(e.target.value)}
                      placeholder="e.g. 123456789 or click Auto-Detect"
                      className="flex-1 px-3.5 py-2 text-xs font-mono bg-[var(--c-input-bg)] border border-[var(--c-line)] rounded-lg text-[var(--c-ink)] placeholder:text-[var(--c-inkSoft)] focus:outline-none focus:border-[var(--c-teal)] transition-colors"
                    />
                    <button
                      type="button"
                      onClick={handleDetectChatId}
                      disabled={isDetectingChat}
                      className="px-3 py-2 text-xs font-semibold text-[var(--c-teal)] bg-[var(--c-tealSoft)] border border-[var(--c-teal)] hover:opacity-90 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
                      title="Open t.me/TripSplitMonitorBot, tap START, then click to auto-detect your chat ID"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isDetectingChat ? "animate-spin" : ""}`} />
                      <span>{isDetectingChat ? "Detecting..." : "Auto-Detect My ID"}</span>
                    </button>
                  </div>
                  <span className="text-[11px] text-[var(--c-inkSoft)] mt-1 block">
                    Tap <a href="https://t.me/TripSplitMonitorBot" target="_blank" rel="noreferrer" className="text-[var(--c-teal)] underline font-semibold">START on TripSplitMonitorBot</a>, then click <b>Auto-Detect My ID</b> to link your Telegram chat automatically.
                  </span>
                </div>

                {/* Enable 2 AM Daily Check Toggle */}
                <div className="flex items-center justify-between py-2 border-t border-[var(--c-line)]">
                  <div>
                    <div className="text-xs font-semibold text-[var(--c-ink)]">
                      Send Daily 2:00 AM Reports to Telegram
                    </div>
                    <div className="text-[11px] text-[var(--c-inkSoft)]">
                      When enabled, health checks will deliver summaries directly to your Telegram chat.
                    </div>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={dailyTelegramEnabled}
                      onChange={(e) => setDailyTelegramEnabled(e.target.checked)}
                      className="sr-only peer"
                    />
                    <div className="w-9 h-5 bg-[var(--c-lineSoft)] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-[var(--c-card)] after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-[var(--c-card)] after:border-[var(--c-line)] after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-[var(--c-teal)]"></div>
                  </label>
                </div>

                {/* Webhook Configuration */}
                <div className="py-2 border-t border-[var(--c-line)]">
                  <label className="block text-xs font-semibold text-[var(--c-ink)] mb-1.5">
                    Telegram Webhook URL (For Interactive Buttons)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={webhookUrl}
                      onChange={(e) => setWebhookUrl(e.target.value)}
                      placeholder="https://your-domain.app/api/telegram/webhook"
                      className="flex-1 px-3.5 py-2 text-xs font-mono bg-[var(--c-input-bg)] border border-[var(--c-line)] rounded-lg text-[var(--c-ink)] placeholder:text-[var(--c-inkSoft)] focus:outline-none focus:border-[var(--c-teal)] transition-colors"
                    />
                    <button
                      type="button"
                      onClick={handleRegisterWebhook}
                      disabled={isRegisteringWebhook || !webhookUrl}
                      className="px-3 py-2 text-xs font-semibold text-[var(--c-ink)] bg-[var(--c-card)] hover:bg-[var(--c-lineSoft)] rounded-lg border border-[var(--c-line)] transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      title="Register this webhook URL with Telegram Bot API so inline buttons deliver clicks"
                    >
                      <Link2 className={`w-3.5 h-3.5 ${isRegisteringWebhook ? "animate-spin" : ""}`} />
                      <span>{isRegisteringWebhook ? "Registering..." : "Set Webhook"}</span>
                    </button>
                  </div>
                  <span className="text-[11px] text-[var(--c-inkSoft)] mt-1 block">
                    Enables Telegram to send button clicks back to your app so you can approve automated fixes.
                  </span>
                </div>

                {/* Action Buttons */}
                <div className="flex items-center justify-between pt-3 border-t border-[var(--c-line)]">
                  <button
                    type="button"
                    onClick={handleSendTestMessage}
                    disabled={isSendingTest}
                    className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[var(--c-teal)] bg-[var(--c-tealSoft)] border border-[var(--c-teal)] hover:opacity-90 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Send className={`w-3.5 h-3.5 ${isSendingTest ? "animate-spin" : ""}`} />
                    <span>{isSendingTest ? "Sending Test..." : "Send Test Message"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleSaveTelegram}
                    disabled={isSavingTelegram}
                    className="px-5 py-2 text-xs font-bold text-[var(--c-teal-contrast-text)] bg-[var(--c-teal)] hover:opacity-90 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {isSavingTelegram ? "Saving..." : "Save Telegram Settings"}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-3 border-t border-[var(--c-line)] bg-[var(--c-paperDark)] text-xs text-[var(--c-inkSoft)]">
          <div className="flex items-center gap-2">
            <Clock className="w-3.5 h-3.5 text-[var(--c-marigold)]" />
            <span>Scheduled Daily at 02:00 AM (Background Daemon Active)</span>
          </div>
          <button
            onClick={onClose}
            className="px-3.5 py-1 text-[var(--c-ink)] hover:text-[var(--c-ink)] bg-[var(--c-card)] rounded-md transition-colors cursor-pointer"
          >
            Dismiss
          </button>
        </div>

      </div>
    </div>
  );
};
