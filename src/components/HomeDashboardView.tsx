import React from "react";
import {
  Receipt,
  ArrowRight,
  CheckCircle2,
} from "lucide-react";
import { Trip, Member, Debt } from "../types";
import { getCategoryMeta } from "../utils/constants";
import { money, formatDate } from "../utils/calculations";
import { Avatar } from "./Atoms";

interface HomeDashboardViewProps {
  trip: Trip;
  currentUser: Member;
  currentUserId: string;
  totalTripSpent: number;
  userStats: {
    paid: number;
    share: number;
    net: number;
  };
  simplifiedDebts: Debt[];
  onOpenAddExpense: () => void;
  onOpenSettleModal: () => void;
  onNavigateToExpenses: () => void;
  onNavigateToSettlement: () => void;
}

export function HomeDashboardView({
  trip,
  currentUser,
  currentUserId,
  totalTripSpent,
  userStats,
  simplifiedDebts,
  onOpenAddExpense,
  onOpenSettleModal,
  onNavigateToExpenses,
  onNavigateToSettlement,
}: HomeDashboardViewProps) {
  const activeExpenses = trip.expenses.filter((e) => !e.deleted);
  const recentExpenses = activeExpenses.slice(0, 4);

  return (
    <div className="flex flex-col gap-5">
      {/* 1. MINIMALIST HERO SUMMARY */}
      <div
        className="p-5 sm:p-6 rounded-2xl flex flex-col gap-4"
        style={{
          background: "var(--c-hero-surface)",
          border: "1px solid var(--c-hero-border)",
          color: "var(--c-hero-text)",
        }}
      >
        <div className="grid grid-cols-2 gap-4">
          <div className="min-w-0">
            <div
              className="text-[11px] font-semibold uppercase tracking-wider"
              style={{ color: "var(--c-hero-muted)" }}
            >
              Total Spent
            </div>
            <div
              className="font-mono-tabular text-2xl sm:text-[26px] font-extrabold tracking-tight truncate mt-1"
              style={{ color: "var(--c-hero-text)" }}
            >
              {money(totalTripSpent)}
            </div>
            <div className="text-[11px] mt-0.5" style={{ color: "var(--c-hero-muted)" }}>
              {activeExpenses.length} {activeExpenses.length === 1 ? "expense" : "expenses"}
            </div>
          </div>

          <div
            className="min-w-0 pl-4 border-l"
            style={{ borderColor: "var(--c-hero-panel-border)" }}
          >
            <div
              className="text-[11px] font-semibold uppercase tracking-wider"
              style={{ color: "var(--c-hero-muted)" }}
            >
              You Paid
            </div>
            <div
              className="font-mono-tabular text-2xl sm:text-[26px] font-extrabold tracking-tight truncate mt-1"
              style={{ color: "var(--c-hero-accent)" }}
            >
              {money(userStats.paid)}
            </div>
            <div className="text-[11px] truncate mt-0.5" style={{ color: "var(--c-hero-muted)" }}>
              Share:{" "}
              <span
                className="font-mono-tabular font-semibold"
                style={{ color: "var(--c-hero-text)" }}
              >
                {money(userStats.share)}
              </span>
            </div>
          </div>
        </div>

        {/* Net Balance Row */}
        <div
          className="pt-3.5 border-t flex items-center justify-between gap-3"
          style={{ borderColor: "var(--c-hero-panel-border)" }}
        >
          <div className="min-w-0">
            <div
              className="text-[11px] font-semibold uppercase tracking-wider"
              style={{ color: "var(--c-hero-muted)" }}
            >
              {userStats.net > 0.01
                ? "You receive"
                : userStats.net < -0.01
                ? "You owe"
                : simplifiedDebts.length > 0
                ? "Group pending"
                : "Status"}
            </div>
            <div
              className="font-mono-tabular text-xl font-extrabold tracking-tight mt-0.5"
              style={{
                color:
                  userStats.net > 0.01
                    ? "var(--c-hero-success)"
                    : userStats.net < -0.01
                    ? "var(--c-hero-danger)"
                    : "var(--c-hero-text)",
              }}
            >
              {userStats.net > 0.01
                ? `+${money(userStats.net)}`
                : userStats.net < -0.01
                ? `-${money(Math.abs(userStats.net))}`
                : "₹0.00"}
            </div>
          </div>

          {Math.abs(userStats.net) > 0.01 || simplifiedDebts.length > 0 ? (
            <button
              id="btn-home-settle-up-cta"
              type="button"
              onClick={onOpenSettleModal}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[var(--c-hero-cta-bg)] hover:opacity-90 text-[var(--c-hero-cta-text)] text-xs font-bold transition-opacity cursor-pointer whitespace-nowrap shrink-0"
            >
              Settle up
            </button>
          ) : (
            <span
              id="btn-home-settle-up-cta"
              className="inline-flex items-center gap-1.5 text-xs font-semibold"
              style={{ color: "var(--c-hero-success)" }}
            >
              <CheckCircle2 size={15} />
              <span>Settled</span>
            </span>
          )}
        </div>
      </div>

      {/* 2. RECENT EXPENSES */}
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--c-inkSoft)] m-0">
            Recent Expenses
          </h2>
          <button
            type="button"
            onClick={onNavigateToExpenses}
            className="text-xs font-semibold text-[var(--c-teal)] hover:opacity-80 inline-flex items-center gap-1 cursor-pointer"
          >
            <span>See all ({activeExpenses.length})</span>
            <ArrowRight size={13} />
          </button>
        </div>

        {recentExpenses.length === 0 ? (
          <div className="bg-[var(--c-card)] border border-[var(--c-line)] rounded-2xl p-8 text-center">
            <Receipt size={26} className="text-[var(--c-inkSoft)] mx-auto mb-2" />
            <div className="text-sm font-semibold text-[var(--c-ink)]">No expenses yet</div>
            <div className="text-xs text-[var(--c-inkSoft)] mt-1 mb-4">
              Add your first group expense to start splitting.
            </div>
            <button
              type="button"
              onClick={onOpenAddExpense}
              className="px-4 py-2 rounded-xl bg-[var(--c-teal)] text-[var(--c-teal-contrast-text)] text-xs font-bold cursor-pointer hover:opacity-90"
            >
              Add Expense
            </button>
          </div>
        ) : (
          <div className="bg-[var(--c-card)] border border-[var(--c-line)] rounded-2xl divide-y divide-[var(--c-lineSoft)] overflow-hidden">
            {recentExpenses.map((exp) => {
              const payer = trip.members.find(
                (m) =>
                  m.id === exp.paidBy ||
                  (m.userId && m.userId === exp.paidBy) ||
                  (m.name && exp.paidBy && m.name.trim().toLowerCase() === exp.paidBy.trim().toLowerCase())
              );
              const isPaidByMe =
                exp.paidBy === currentUserId ||
                exp.paidBy === currentUser.id ||
                (currentUser.userId && exp.paidBy === currentUser.userId) ||
                (payer && (
                  payer.id === currentUser.id ||
                  (currentUser.userId && payer.userId === currentUser.userId) ||
                  (payer.name && currentUser.name && payer.name.trim().toLowerCase() === currentUser.name.trim().toLowerCase())
                ));
              const myShare =
                exp.splits[currentUser.id] ||
                (currentUser.userId ? exp.splits[currentUser.userId] : 0) ||
                exp.splits[currentUserId] ||
                0;

              const meta = getCategoryMeta(exp.category, exp.title);
              const CatIcon = meta.icon;

              return (
                <div
                  key={exp.id}
                  onClick={onNavigateToExpenses}
                  className="px-4 py-3 flex items-center justify-between gap-3 cursor-pointer hover:bg-[var(--c-paper)]/60 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div
                      className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                      style={{
                        background: meta.bg || `color-mix(in srgb, ${meta.color} 14%, transparent)`,
                        color: meta.text || meta.color,
                      }}
                      title={meta.resolvedCategory}
                    >
                      <CatIcon size={16} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-[var(--c-ink)] truncate">
                        {exp.title}
                      </div>
                      <div className="text-xs text-[var(--c-inkSoft)] truncate mt-0.5">
                        {isPaidByMe ? "You paid" : `${payer?.name || "Member"} paid`} · {formatDate(exp.date)}
                      </div>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <div className="font-mono-tabular text-sm font-bold text-[var(--c-ink)]">
                      {money(exp.amount)}
                    </div>
                    <div className="font-mono-tabular text-[11px] text-[var(--c-inkSoft)]">
                      {myShare > 0 ? `Share ${money(myShare)}` : "Not split"}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 3. SETTLEMENT PREVIEW */}
      {simplifiedDebts.length > 0 && (
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--c-inkSoft)] m-0">
              Suggested Settlements
            </h2>
            <button
              type="button"
              onClick={onNavigateToSettlement}
              className="text-xs font-semibold text-[var(--c-teal)] hover:opacity-80 inline-flex items-center gap-1 cursor-pointer"
            >
              <span>Balances</span>
              <ArrowRight size={13} />
            </button>
          </div>

          <div className="bg-[var(--c-card)] border border-[var(--c-line)] rounded-2xl divide-y divide-[var(--c-lineSoft)] overflow-hidden">
            {simplifiedDebts.slice(0, 3).map((debt, idx) => {
              const debtor = trip.members.find(
                (m) =>
                  m.id === debt.from ||
                  (m.userId && m.userId === debt.from) ||
                  (m.name && m.name.trim().toLowerCase() === debt.from.trim().toLowerCase())
              );
              const creditor = trip.members.find(
                (m) =>
                  m.id === debt.to ||
                  (m.userId && m.userId === debt.to) ||
                  (m.name && m.name.trim().toLowerCase() === debt.to.trim().toLowerCase())
              );
              const isUserDebtor =
                debt.from === currentUserId ||
                debt.from === currentUser.id ||
                (currentUser.userId && debt.from === currentUser.userId) ||
                (debtor && (debtor.id === currentUser.id || (currentUser.userId && debtor.userId === currentUser.userId) || (debtor.name && currentUser.name && debtor.name.trim().toLowerCase() === currentUser.name.trim().toLowerCase())));
              const isUserCreditor =
                debt.to === currentUserId ||
                debt.to === currentUser.id ||
                (currentUser.userId && debt.to === currentUser.userId) ||
                (creditor && (creditor.id === currentUser.id || (currentUser.userId && creditor.userId === currentUser.userId) || (creditor.name && currentUser.name && creditor.name.trim().toLowerCase() === currentUser.name.trim().toLowerCase())));

              return (
                <div
                  key={idx}
                  onClick={onNavigateToSettlement}
                  className="px-4 py-3 flex items-center justify-between gap-3 cursor-pointer hover:bg-[var(--c-paper)]/60 transition-colors"
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div className="flex items-center shrink-0">
                      <Avatar member={debtor} name={debtor?.name || debt.from} size={26} />
                      <div className="-ml-1.5">
                        <Avatar member={creditor} name={creditor?.name || debt.to} size={26} />
                      </div>
                    </div>
                    <div className="min-w-0 text-sm font-medium text-[var(--c-ink)] truncate">
                      <span>{isUserDebtor ? "You" : debtor?.name || debt.from}</span>
                      <span className="text-[var(--c-inkSoft)] mx-1.5">→</span>
                      <span>{isUserCreditor ? "You" : creditor?.name || debt.to}</span>
                    </div>
                  </div>

                  <span
                    className={`font-mono-tabular text-sm font-bold shrink-0 ${
                      isUserCreditor
                        ? "text-[var(--c-positive)]"
                        : isUserDebtor
                        ? "text-[var(--c-rust)]"
                        : "text-[var(--c-ink)]"
                    }`}
                  >
                    {money(debt.amount)}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
