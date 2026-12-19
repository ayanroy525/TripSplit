import React from "react";
import { Home, ReceiptText, Plus, Scale, Users } from "lucide-react";
import { NavTab } from "../types";

interface BottomNavigationProps {
  activeTab: NavTab;
  onTabChange: (tab: NavTab) => void;
  onOpenAddExpense: () => void;
  pendingSettlementsCount?: number;
  expensesCount?: number;
  canAddExpense?: boolean;
}

export function BottomNavigation({
  activeTab,
  onTabChange,
  onOpenAddExpense,
  pendingSettlementsCount = 0,
  expensesCount = 0,
  canAddExpense = true,
}: BottomNavigationProps) {
  return (
    <nav
      id="bottom-navigation-bar"
      className="fixed bottom-0 left-0 right-0 z-50 backdrop-blur-xl border-t border-[var(--c-line)] pb-[env(safe-area-inset-bottom,6px)] md:hidden select-none"
      style={{
        backgroundColor: "var(--c-glass-header)",
      }}
    >
      <div className="max-w-md mx-auto flex items-center justify-around h-16 px-2 relative">
        {/* 1. HOME */}
        <button
          id="nav-tab-home"
          type="button"
          onClick={() => onTabChange("home")}
          className={`flex-1 flex flex-col items-center justify-center gap-1 h-full min-h-[44px] cursor-pointer transition-colors ${
            activeTab === "home"
              ? "text-[var(--c-teal)] font-bold"
              : "text-[var(--c-inkSoft)] font-medium hover:text-[var(--c-ink)]"
          }`}
        >
          <Home size={18} strokeWidth={activeTab === "home" ? 2.4 : 1.9} />
          <span className="text-[10px] tracking-tight">Overview</span>
        </button>

        {/* 2. EXPENSES */}
        <button
          id="nav-tab-expenses"
          type="button"
          onClick={() => onTabChange("expenses")}
          className={`flex-1 flex flex-col items-center justify-center gap-1 h-full min-h-[44px] cursor-pointer transition-colors relative ${
            activeTab === "expenses"
              ? "text-[var(--c-teal)] font-bold"
              : "text-[var(--c-inkSoft)] font-medium hover:text-[var(--c-ink)]"
          }`}
        >
          <ReceiptText size={18} strokeWidth={activeTab === "expenses" ? 2.4 : 1.9} />
          <span className="text-[10px] tracking-tight">Expenses</span>
        </button>

        {/* 3. ADD EXPENSE (Center Prominent) - Hidden for Viewers */}
        {canAddExpense ? (
          <div className="flex-1 flex items-center justify-center h-full relative">
            <button
              id="nav-btn-add-expense-center"
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenAddExpense();
              }}
              aria-label="Add new expense"
              className="w-14 h-14 rounded-2xl bg-[var(--c-teal)] text-[var(--c-teal-contrast-text)] border-2 border-[var(--c-card)] shadow-md flex items-center justify-center -translate-y-3 hover:opacity-95 active:scale-95 transition-all cursor-pointer z-10"
              title="Add Expense"
            >
              <Plus size={28} strokeWidth={2.8} />
            </button>
          </div>
        ) : null}

        {/* 4. BALANCES */}
        <button
          id="nav-tab-settlement"
          type="button"
          onClick={() => onTabChange("settlement")}
          className={`flex-1 flex flex-col items-center justify-center gap-1 h-full min-h-[44px] cursor-pointer transition-colors relative ${
            activeTab === "settlement" ||
            activeTab === "balances" ||
            activeTab === "settlements" ||
            activeTab === "analytics"
              ? "text-[var(--c-teal,#1F6259)] font-bold"
              : "text-[var(--c-inkSoft,#776C5C)] font-medium hover:text-[var(--c-ink,#2A241D)]"
          }`}
        >
          <Scale
            size={18}
            strokeWidth={
              activeTab === "settlement" ||
              activeTab === "balances" ||
              activeTab === "settlements" ||
              activeTab === "analytics"
                ? 2.5
                : 2
            }
          />
          <span className="text-[10px] tracking-tight">Balance</span>
          {pendingSettlementsCount > 0 && (
            <span className="absolute top-2 right-4 w-2 h-2 rounded-full bg-[var(--c-marigold)] ring-2 ring-[var(--c-card,#FFFDF8)]" />
          )}
        </button>

        {/* 5. PEOPLE */}
        <button
          id="nav-tab-people"
          type="button"
          onClick={() => onTabChange("people")}
          className={`flex-1 flex flex-col items-center justify-center gap-1 h-full min-h-[44px] cursor-pointer transition-colors ${
            activeTab === "people"
              ? "text-[var(--c-teal,#1F6259)] font-bold"
              : "text-[var(--c-inkSoft,#776C5C)] font-medium hover:text-[var(--c-ink,#2A241D)]"
          }`}
        >
          <Users size={18} strokeWidth={activeTab === "people" ? 2.5 : 2} />
          <span className="text-[10px] tracking-tight">People</span>
        </button>
      </div>
    </nav>
  );
}
