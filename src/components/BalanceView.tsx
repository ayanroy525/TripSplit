import React, { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Clock,
  ArrowRight,
  PieChart,
} from "lucide-react";
import { Trip, Member, Debt } from "../types";
import { money } from "../utils/calculations";
import { Avatar } from "./Atoms";

const AnalyticsView = React.lazy(() =>
  import("./AnalyticsView").then((m) => ({ default: m.AnalyticsView }))
);

interface BalanceViewProps {
  trip: Trip;
  currentUser: Member;
  currentUserId: string;
  userStats: {
    paid: number;
    share: number;
    net: number;
  };
  netBalances?: Record<string, number>;
  simplifiedDebts: Debt[];
  paidShare: Record<string, { paid: number; share: number }>;
  initialTab?: "smart" | "history" | "insights";
  onOpenSettleModal: (preselectedDebtorId?: string, preselectedCreditorId?: string, preselectedAmount?: number) => void;
  onSendWhatsAppReminder?: (debtor: Member, amount: number) => void;
  onConfirmPayment: (paymentId: string) => void;
  onRejectPayment: (paymentId: string) => void;
}

export function BalanceView({
  trip,
  currentUser,
  currentUserId,
  userStats,
  netBalances = {},
  simplifiedDebts,
  paidShare,
  initialTab = "smart",
  onOpenSettleModal,
  onSendWhatsAppReminder,
}: BalanceViewProps) {
  const [activeTab, setActiveTab] = useState<"smart" | "history" | "insights">(initialTab);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const isMe = (id?: string) => {
    if (!id) return false;
    if (id === currentUserId || id === currentUser.id) return true;
    if (currentUser.userId && id === currentUser.userId) return true;
    if (currentUser.name && id.trim().toLowerCase() === currentUser.name.trim().toLowerCase()) return true;
    return false;
  };

  const resolveMember = (id?: string) => {
    if (!id) return undefined;
    return trip.members.find(
      (m) =>
        m.id === id ||
        (m.userId && m.userId === id) ||
        (m.name && m.name.trim().toLowerCase() === id.trim().toLowerCase())
    );
  };

  // Minimalist per-member net balance rows (creditors first, then debtors, then settled)
  const memberNetRows = useMemo(() => {
    const rows = (trip.members || []).map((member) => {
      let net = 0;
      if (netBalances[member.id] !== undefined) {
        net = netBalances[member.id];
      } else if (member.userId && netBalances[member.userId] !== undefined) {
        net = netBalances[member.userId];
      } else {
        const ps =
          paidShare[member.id] ||
          (member.userId ? paidShare[member.userId] : undefined);
        if (ps) {
          net = Math.round((ps.paid - ps.share) * 100) / 100;
        }
      }
      return {
        member,
        net: Math.abs(net) <= 0.01 ? 0 : net,
      };
    });

    return rows.sort((a, b) => {
      if (b.net !== a.net) return b.net - a.net;
      return a.member.name.localeCompare(b.member.name);
    });
  }, [trip.members, netBalances, paidShare]);

  const payments = trip.payments || [];
  const completedPayments = payments.filter((p) => p.status === "PAID" || p.status === "confirmed");

  const netStatusLabel =
    userStats.net > 0.01
      ? "You are owed"
      : userStats.net < -0.01
      ? "You owe"
      : simplifiedDebts.length > 0
      ? "You're settled"
      : "All settled up";

  const netColorClass =
    userStats.net > 0.01
      ? "text-[var(--c-positive)]"
      : userStats.net < -0.01
      ? "text-[var(--c-rust)]"
      : "text-[var(--c-ink)]";

  return (
    <div className="flex flex-col gap-5">
      {/* 1. MINIMALIST PERSONAL SUMMARY */}
      <div className="bg-[var(--c-card)] border border-[var(--c-line)] rounded-2xl p-5 flex flex-col gap-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-[var(--c-inkSoft)]">
              {netStatusLabel}
            </div>
            <div
              className={`text-3xl font-extrabold font-mono-tabular tracking-tight mt-0.5 ${netColorClass}`}
            >
              {userStats.net > 0.01
                ? `+${money(userStats.net)}`
                : userStats.net < -0.01
                ? `-${money(Math.abs(userStats.net))}`
                : "₹0.00"}
            </div>
            <div className="text-xs text-[var(--c-inkSoft)] mt-1.5 font-mono-tabular">
              Paid {money(userStats.paid)} · Share {money(userStats.share)}
            </div>
          </div>

          <button
            id="btn-open-settle-modal"
            type="button"
            onClick={() => onOpenSettleModal()}
            className="min-h-[40px] px-4 py-2 bg-[var(--c-teal)] hover:opacity-90 text-[var(--c-teal-contrast-text)] text-xs font-bold rounded-xl transition-opacity cursor-pointer whitespace-nowrap shrink-0"
          >
            Settle up
          </button>
        </div>
      </div>

      {/* 2. MINIMALIST MEMBER NET BALANCES */}
      <section aria-label="Member net balances" className="flex flex-col gap-2">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--c-inkSoft)] m-0">
            Net Balances
          </h2>
          <span className="text-xs text-[var(--c-inkSoft)]">
            {memberNetRows.length} {memberNetRows.length === 1 ? "person" : "people"}
          </span>
        </div>

        <div
          id="balance-member-net-list"
          className="bg-[var(--c-card)] border border-[var(--c-line)] rounded-2xl divide-y divide-[var(--c-lineSoft)] overflow-hidden"
        >
          {memberNetRows.map(({ member, net }) => {
            const self = isMe(member.id) || (member.userId ? isMe(member.userId) : false);
            const isPositive = net > 0.01;
            const isNegative = net < -0.01;

            return (
              <div
                key={member.id}
                className="px-4 py-3 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar member={member} size={32} />
                  <div className="min-w-0 flex items-center gap-1.5">
                    <span className="text-sm font-semibold text-[var(--c-ink)] truncate">
                      {member.name}
                    </span>
                    {self && (
                      <span className="text-[11px] font-medium text-[var(--c-inkSoft)] shrink-0">
                        (You)
                      </span>
                    )}
                  </div>
                </div>

                <div className="text-right shrink-0">
                  {isPositive ? (
                    <span className="font-mono-tabular text-sm font-bold text-[var(--c-positive)]">
                      +{money(net)}
                    </span>
                  ) : isNegative ? (
                    <span className="font-mono-tabular text-sm font-bold text-[var(--c-rust)]">
                      -{money(Math.abs(net))}
                    </span>
                  ) : (
                    <span className="text-xs font-medium text-[var(--c-inkSoft)]">
                      Settled
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 3. MINIMALIST TAB SWITCHER */}
      <div
        role="tablist"
        aria-label="Settlement sections"
        className="grid grid-cols-3 bg-[var(--c-paperDark)] border border-[var(--c-line)] p-1 rounded-xl gap-1"
      >
        <button
          id="tab-balance-suggested"
          type="button"
          role="tab"
          aria-selected={activeTab === "smart"}
          onClick={() => setActiveTab("smart")}
          className={`min-h-[40px] py-2 px-2 text-xs font-bold rounded-lg transition-colors cursor-pointer whitespace-nowrap truncate ${
            activeTab === "smart"
              ? "bg-[var(--c-card)] text-[var(--c-ink)] shadow-2xs"
              : "text-[var(--c-inkSoft)] hover:text-[var(--c-ink)]"
          }`}
        >
          Suggested ({simplifiedDebts.length})
        </button>
        <button
          id="tab-balance-history"
          type="button"
          role="tab"
          aria-selected={activeTab === "history"}
          onClick={() => setActiveTab("history")}
          className={`min-h-[40px] py-2 px-2 text-xs font-bold rounded-lg transition-colors cursor-pointer whitespace-nowrap truncate ${
            activeTab === "history"
              ? "bg-[var(--c-card)] text-[var(--c-ink)] shadow-2xs"
              : "text-[var(--c-inkSoft)] hover:text-[var(--c-ink)]"
          }`}
        >
          History ({completedPayments.length})
        </button>
        <button
          id="tab-balance-insights"
          type="button"
          role="tab"
          aria-selected={activeTab === "insights"}
          onClick={() => setActiveTab("insights")}
          className={`min-h-[40px] py-2 px-2 text-xs font-bold rounded-lg transition-colors cursor-pointer whitespace-nowrap truncate inline-flex items-center justify-center gap-1.5 ${
            activeTab === "insights"
              ? "bg-[var(--c-card)] text-[var(--c-ink)] shadow-2xs"
              : "text-[var(--c-inkSoft)] hover:text-[var(--c-ink)]"
          }`}
        >
          <PieChart className="w-3.5 h-3.5 shrink-0" />
          <span>Insights</span>
        </button>
      </div>

      {/* 4. TAB CONTENT: SUGGESTED SETTLEMENTS */}
      {activeTab === "smart" && (
        <div className="flex flex-col gap-2">
          {simplifiedDebts.length === 0 ? (
            <div className="bg-[var(--c-card)] border border-[var(--c-line)] rounded-2xl p-8 text-center">
              <CheckCircle2 className="w-7 h-7 text-[var(--c-positive)] mx-auto mb-2" />
              <div className="text-sm font-semibold text-[var(--c-ink)]">All settled up</div>
              <div className="text-xs text-[var(--c-inkSoft)] mt-1">
                No pending transfers in this trip.
              </div>
            </div>
          ) : (
            <div className="bg-[var(--c-card)] border border-[var(--c-line)] rounded-2xl divide-y divide-[var(--c-lineSoft)] overflow-hidden">
              {simplifiedDebts.map((debt, idx) => {
                const debtor = resolveMember(debt.from);
                const creditor = resolveMember(debt.to);
                const isUserDebtor = isMe(debt.from);
                const isUserCreditor = isMe(debt.to);

                return (
                  <div
                    key={idx}
                    className="px-4 py-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <Avatar member={debtor} name={debtor?.name || debt.from} size={32} />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold text-[var(--c-ink)] flex items-center gap-1.5 truncate">
                          <span className="truncate">
                            {isUserDebtor ? "You" : debtor?.name || debt.from}
                          </span>
                          <ArrowRight className="w-3.5 h-3.5 text-[var(--c-inkSoft)] shrink-0" />
                          <span className="truncate">
                            {isUserCreditor ? "You" : creditor?.name || debt.to}
                          </span>
                        </div>
                        <div className="font-mono-tabular text-xs font-bold text-[var(--c-inkSoft)] mt-0.5">
                          {money(debt.amount)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {onSendWhatsAppReminder && isUserCreditor && !isUserDebtor && debtor && (
                        <button
                          type="button"
                          onClick={() => onSendWhatsAppReminder(debtor, debt.amount)}
                          title={`Send a WhatsApp reminder to ${debtor.name}`}
                          className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-[var(--c-line)] bg-[var(--c-paper)] hover:border-[var(--c-teal)] text-[var(--c-inkSoft)] transition-colors cursor-pointer"
                        >
                          Remind
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenSettleModal(debt.from, debt.to, debt.amount)}
                        className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-[var(--c-line)] bg-[var(--c-paper)] hover:border-[var(--c-teal)] text-[var(--c-ink)] transition-colors cursor-pointer"
                      >
                        Settle
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 5. TAB CONTENT: SETTLEMENT HISTORY */}
      {activeTab === "history" && (
        <div className="flex flex-col gap-2">
          {completedPayments.length === 0 ? (
            <div className="bg-[var(--c-card)] border border-[var(--c-line)] rounded-2xl p-8 text-center">
              <Clock className="w-7 h-7 text-[var(--c-inkSoft)] mx-auto mb-2" />
              <div className="text-sm font-semibold text-[var(--c-ink)]">No settlement history</div>
              <div className="text-xs text-[var(--c-inkSoft)] mt-1">
                Completed transfers will appear here.
              </div>
            </div>
          ) : (
            <div className="bg-[var(--c-card)] border border-[var(--c-line)] rounded-2xl divide-y divide-[var(--c-lineSoft)] overflow-hidden">
              {completedPayments.map((p) => {
                const debtor = trip.members.find((m) => m.id === (p.fromUserId || p.from));
                const creditor = trip.members.find((m) => m.id === (p.toUserId || p.to));

                return (
                  <div
                    key={p.id}
                    className="px-4 py-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex -space-x-2 shrink-0">
                        <Avatar member={debtor} size={28} />
                        <Avatar member={creditor} size={28} />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[var(--c-ink)] flex items-center gap-1.5 truncate">
                          <span className="truncate">{debtor?.name || "Sender"}</span>
                          <ArrowRight className="w-3.5 h-3.5 text-[var(--c-inkSoft)] shrink-0" />
                          <span className="truncate">{creditor?.name || "Recipient"}</span>
                        </div>
                        <div className="text-xs text-[var(--c-inkSoft)] mt-0.5 truncate">
                          {p.ts || p.createdAt?.split("T")[0] || "Settled"} {p.note ? `· ${p.note}` : ""}
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="font-mono-tabular text-sm font-bold text-[var(--c-ink)]">
                        {money(p.amount)}
                      </div>
                      <div className="text-[11px] font-medium text-[var(--c-positive)]">
                        Settled
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 6. TAB CONTENT: SPENDING INSIGHTS */}
      {activeTab === "insights" && (
        <React.Suspense
          fallback={
            <div className="py-12 flex flex-col items-center justify-center text-[var(--c-inkSoft)]">
              <div className="w-6 h-6 rounded-full border-2 border-[var(--c-teal)] border-t-transparent animate-spin mb-2" />
              <span className="text-xs font-medium">Loading insights...</span>
            </div>
          }
        >
          <AnalyticsView
            expenses={trip.expenses}
            members={trip.members}
            payments={trip.payments || []}
            paidShare={paidShare}
          />
        </React.Suspense>
      )}
    </div>
  );
}
