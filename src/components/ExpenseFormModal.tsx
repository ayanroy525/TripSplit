import React, { useState, useMemo, useRef } from "react";
import {
  Check,
  AlertCircle,
  UtensilsCrossed,
  Car,
  Hotel,
  Ticket,
  ShoppingBag,
  ShoppingCart,
  Drama,
  Briefcase,
  Tag,
  Split,
  Percent,
  Calculator,
  Calendar,
  FileText,
  Wand2,
} from "lucide-react";
import { Expense, Member, SplitMethod } from "../types";
import {
  equalSplit,
  percentageSplit,
  autoBalanceExactSplit,
  autoBalancePercentageSplit,
  money,
  round2,
  uid,
} from "../utils/calculations";
import { Avatar, ModalShell } from "./Atoms";
import { getCategoryMeta } from "../utils/constants";
import { createSubmitLock, getOrCreateStableId } from "../utils/doubleSubmitGuard";
import { getExpenseParticipantError } from "../utils/expenseValidation";

interface ExpenseFormModalProps {
  members: Member[];
  initialExpense?: Expense | null;
  currentUserId: string;
  onSave: (expense: Expense) => Promise<boolean> | boolean;
  onClose: () => void;
}

const CATEGORY_OPTIONS = [
  { id: "Food", name: "Food", icon: UtensilsCrossed },
  { id: "Accommodation", name: "Stay", icon: Hotel },
  { id: "Transportation", name: "Transportation", icon: Car },
  { id: "Activities", name: "Activities", icon: Ticket },
  { id: "Shopping", name: "Shopping", icon: ShoppingBag },
  { id: "Groceries", name: "Groceries", icon: ShoppingCart },
  { id: "Entertainment", name: "Entertainment", icon: Drama },
  { id: "Essentials", name: "Essentials", icon: Briefcase },
  { id: "Other", name: "Other", icon: Tag },
];

type SupportedSplitMethod = "equal" | "custom" | "percentage";

function resolveInitialMethod(method?: SplitMethod): SupportedSplitMethod {
  if (method === "equal" || method === "custom" || method === "percentage") {
    return method;
  }
  // Gracefully preserve legacy shares/itemized expenses as exact amounts on edit
  return method ? "custom" : "equal";
}

export function ExpenseFormModal({
  members,
  initialExpense,
  currentUserId,
  onSave,
  onClose,
}: ExpenseFormModalProps) {
  const [title, setTitle] = useState(initialExpense?.title || "");
  const [category, setCategory] = useState(() =>
    initialExpense
      ? getCategoryMeta(initialExpense.category, initialExpense.title).resolvedCategory
      : "Food"
  );

  const handleTitleChange = (val: string) => {
    setTitle(val);
    if (!initialExpense && (category === "Food" || category === "Other")) {
      const meta = getCategoryMeta(category, val);
      if (meta.resolvedCategory !== "Food" && meta.resolvedCategory !== "Other") {
        setCategory(meta.resolvedCategory);
      }
    }
  };

  const [amount, setAmount] = useState<string>(
    initialExpense?.amount ? initialExpense.amount.toString() : ""
  );
  const [date, setDate] = useState(
    initialExpense?.date || new Date().toISOString().split("T")[0]
  );
  const [notes, setNotes] = useState(initialExpense?.notes || "");
  const [errorMsg, setErrorMsg] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  // One stable expense id per form instance: repeated Save clicks / retries
  // reuse it, so the server upsert converges to a single expense row.
  const stableIdRef = useRef(new Map<string, string>());
  const submitLockRef = useRef(createSubmitLock());

  // Payer Mode: Single Payer vs Multi-Payer
  const [isMultiPayer, setIsMultiPayer] = useState<boolean>(
    Boolean(initialExpense?.payers && Object.keys(initialExpense.payers).length > 1)
  );

  // Single payer ID
  const [singlePayerId, setSinglePayerId] = useState<string>(
    initialExpense?.paidBy && initialExpense.paidBy !== "multiple"
      ? initialExpense.paidBy
      : currentUserId
  );

  // Multi-payer amounts
  const [multiPayerVals, setMultiPayerVals] = useState<Record<string, string>>(() => {
    if (initialExpense?.payers) {
      const res: Record<string, string> = {};
      Object.entries(initialExpense.payers).forEach(([k, v]) => {
        res[k] = v.toString();
      });
      return res;
    }
    return { [currentUserId]: initialExpense?.amount ? initialExpense.amount.toString() : "" };
  });

  // Participants
  const [participants, setParticipants] = useState<string[]>(
    initialExpense?.participants || members.map((m) => m.id)
  );

  // Split Method (Equal, Exact, Percentage)
  const [method, setMethod] = useState<SupportedSplitMethod>(() =>
    resolveInitialMethod(initialExpense?.method)
  );

  // Custom Exact Split amounts
  const [customVals, setCustomVals] = useState<Record<string, string>>(() => {
    const resolvedMethod = resolveInitialMethod(initialExpense?.method);
    if (resolvedMethod === "custom" && initialExpense?.splits) {
      const res: Record<string, string> = {};
      Object.entries(initialExpense.splits).forEach(([k, v]) => {
        res[k] = v.toString();
      });
      return res;
    }
    return {};
  });

  // Percentage values
  const [pctVals, setPctVals] = useState<Record<string, string>>(() => {
    if (initialExpense?.splitPercentages) {
      const res: Record<string, string> = {};
      Object.entries(initialExpense.splitPercentages).forEach(([k, v]) => {
        res[k] = v.toString();
      });
      return res;
    }
    if (initialExpense?.method === "percentage" && initialExpense.amount > 0) {
      const res: Record<string, string> = {};
      Object.entries(initialExpense.splits).forEach(([k, v]) => {
        res[k] = round2((v / initialExpense.amount) * 100).toString();
      });
      return res;
    }
    return {};
  });

  const numAmount = parseFloat(amount) || 0;

  // Participant management
  const toggleParticipant = (id: string) => {
    setParticipants((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]
    );
  };
  const selectAll = () => setParticipants(members.map((m) => m.id));
  const deselectAll = () => setParticipants([]);

  // Multi-Payer Sum Check
  const multiPayerSum = useMemo(() => {
    return Object.values(multiPayerVals).reduce((sum, v) => sum + (parseFloat(v) || 0), 0);
  }, [multiPayerVals]);

  // Live Splits Calculation
  const calculatedSplits = useMemo(() => {
    const res: Record<string, number> = {};
    if (numAmount <= 0) return res;

    if (method === "equal") {
      if (participants.length === 0) return res;
      return equalSplit(numAmount, participants);
    } else if (method === "custom") {
      participants.forEach((id) => {
        res[id] = parseFloat(customVals[id]) || 0;
      });
      return res;
    } else if (method === "percentage") {
      const pctMap: Record<string, number> = {};
      participants.forEach((id) => {
        pctMap[id] = parseFloat(pctVals[id]) || 0;
      });
      return percentageSplit(numAmount, pctMap, participants);
    }
    return res;
  }, [numAmount, participants, method, customVals, pctVals]);

  // Sum of current calculated splits
  const sumSplits = useMemo(() => {
    return round2(Object.values(calculatedSplits).reduce((s, v) => s + v, 0));
  }, [calculatedSplits]);

  const splitDifference = round2(numAmount - sumSplits);

  // Precision Auto-Balance Helpers
  const handleAutoBalanceRemainder = (targetId?: string) => {
    if (method === "custom" && participants.length > 0) {
      const currentNumeric: Record<string, number> = {};
      participants.forEach((id) => {
        currentNumeric[id] = parseFloat(customVals[id]) || 0;
      });
      const balanced = autoBalanceExactSplit(
        numAmount,
        currentNumeric,
        targetId || participants[0],
        participants
      );
      const newVals: Record<string, string> = {};
      Object.entries(balanced).forEach(([k, v]) => {
        newVals[k] = v.toString();
      });
      setCustomVals((prev) => ({ ...prev, ...newVals }));
    } else if (method === "percentage" && participants.length > 0) {
      const currentNumeric: Record<string, number> = {};
      participants.forEach((id) => {
        currentNumeric[id] = parseFloat(pctVals[id]) || 0;
      });
      const balanced = autoBalancePercentageSplit(
        currentNumeric,
        targetId || participants[0]
      );
      const newVals: Record<string, string> = {};
      Object.entries(balanced).forEach(([k, v]) => {
        newVals[k] = v.toString();
      });
      setPctVals((prev) => ({ ...prev, ...newVals }));
    }
  };

  const handleDistributeRemainingEvenly = () => {
    if (method === "custom" && participants.length > 0) {
      const currentNumeric: Record<string, number> = {};
      participants.forEach((id) => {
        currentNumeric[id] = parseFloat(customVals[id]) || 0;
      });
      const balanced = autoBalanceExactSplit(
        numAmount,
        currentNumeric,
        undefined,
        participants
      );
      const newVals: Record<string, string> = {};
      Object.entries(balanced).forEach(([k, v]) => {
        newVals[k] = v.toString();
      });
      setCustomVals((prev) => ({ ...prev, ...newVals }));
    }
  };

  // Submit Handler
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    // Synchronous lock (before any await) blocks double-clicks / Enter spam.
    if (!submitLockRef.current.tryLock()) return;
    const failValidation = (message: string) => {
      submitLockRef.current.unlock();
      setErrorMsg(message);
    };

    const currentMember = members.find((m) => m.id === currentUserId || m.userId === currentUserId);
    const memberRole = currentMember?.role?.toLowerCase();

    if (memberRole === "viewer") {
      failValidation("Permission Denied: Viewers have read-only access and cannot add or edit expenses."); return;
    }

    if (initialExpense && (memberRole === "participant" || memberRole === "member")) {
      const isOwner =
        initialExpense.createdBy === currentUserId ||
        initialExpense.paidBy === currentUserId ||
        (currentMember && (initialExpense.createdBy === currentMember.id || initialExpense.paidBy === currentMember.id)) ||
        (initialExpense.payers && (initialExpense.payers[currentUserId] || (currentMember && initialExpense.payers[currentMember.id])));

      if (!isOwner) {
        failValidation("Permission Denied: Participants can only edit their own expenses."); return;
      }
    }

    if (!title.trim()) {
      failValidation("Please enter an expense title."); return;
    }

    if (numAmount <= 0) {
      failValidation("Please enter a valid expense amount greater than 0."); return;
    }

    const participantError = getExpenseParticipantError(participants);
    if (participantError) {
      failValidation(participantError); return;
    }

    // Payer Validation
    let finalPaidBy = singlePayerId;
    let finalPayers: Record<string, number> | undefined = undefined;

    if (isMultiPayer) {
      const payersRecord: Record<string, number> = {};
      let totalPaid = 0;
      Object.entries(multiPayerVals).forEach(([pid, val]) => {
        const amt = parseFloat(val) || 0;
        if (amt > 0) {
          payersRecord[pid] = amt;
          totalPaid = round2(totalPaid + amt);
        }
      });

      if (Object.keys(payersRecord).length === 0) {
        failValidation("Please enter amounts for the members who paid."); return;
      }

      if (Math.abs(totalPaid - numAmount) > 0.05) {
        failValidation(`Multi-payer amounts total (${money(totalPaid)}) must match bill total (${money(numAmount)}).`); return;
      }

      finalPaidBy = Object.keys(payersRecord).length === 1 ? Object.keys(payersRecord)[0] : "multiple";
      finalPayers = payersRecord;
    } else {
      if (!singlePayerId) {
        failValidation("Please select who paid for this expense."); return;
      }
    }

    // Split Validation
    if (method === "custom" || method === "percentage") {
      if (Math.abs(splitDifference) > 0.05) {
        failValidation(`Total allocated shares (${money(sumSplits)}) do not match expense total (${money(numAmount)}).`); return;
      }
    }

    const resolvedCat = getCategoryMeta(category, title).resolvedCategory;

    const payload: Expense = {
      id: getOrCreateStableId(stableIdRef.current, initialExpense?.id || "__new_expense__", () =>
        uid("exp")
      ),
      tripId: initialExpense?.tripId,
      title: title.trim(),
      amount: numAmount,
      category: resolvedCat,
      date,
      paidBy: finalPaidBy,
      payers: finalPayers,
      createdBy: initialExpense?.createdBy || currentUserId,
      method,
      participants,
      splits: calculatedSplits,
      splitPercentages:
        method === "percentage"
          ? Object.fromEntries(participants.map((id) => [id, parseFloat(pctVals[id]) || 0]))
          : undefined,
      notes: notes.trim() || undefined,
      createdAt: initialExpense?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      deleted: false,
    };

    setIsSubmitting(true);
    try {
      const success = await onSave(payload);
      if (success === false) {
        submitLockRef.current.unlock();
        setIsSubmitting(false);
      }
      // On success the parent closes/unmounts this modal; keep the lock held.
    } catch {
      submitLockRef.current.unlock();
      setIsSubmitting(false);
      setErrorMsg("Failed to save expense. Please try again.");
    }
  };

  return (
    <ModalShell
      title={initialExpense ? "Edit Expense" : "Add New Expense"}
      subtitle="Log group costs, choose payers, and split mathematically in INR (₹)"
      onClose={onClose}
      width={620}
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        {/* Error Alert */}
        {errorMsg && (
          <div className="p-3.5 bg-[var(--c-rustSoft)] border border-[var(--c-rust)] rounded-xl flex items-center gap-2.5 text-[var(--c-rust)] text-xs font-semibold">
            <AlertCircle size={16} className="text-[var(--c-rust)] shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* 1. Title & Amount Inputs */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2 flex flex-col gap-1.5">
            <label className="text-xs font-bold text-[var(--c-inkSoft)]">Expense Title *</label>
            <input
              id="input-expense-title"
              type="text"
              required
              placeholder="e.g. Seafood Dinner, Taxi, Hotel Stay"
              value={title}
              onChange={(e) => handleTitleChange(e.target.value)}
              className="px-3.5 py-2.5 bg-[var(--c-paperDark)] border border-[var(--c-line)] rounded-xl text-[var(--c-ink)] text-sm font-medium focus:bg-[var(--c-input-bg)] focus:border-[var(--c-teal)] focus:outline-none transition-all"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-bold text-[var(--c-inkSoft)]">Total Amount (₹) *</label>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--c-inkSoft)] font-bold text-sm">₹</span>
              <input
                id="input-expense-amount"
                type="number"
                step="0.01"
                min="0.01"
                required
                placeholder="0.00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full pl-8 pr-3.5 py-2.5 rounded-xl text-sm font-bold border transition-all bg-[var(--c-paperDark)] border-[var(--c-line)] text-[var(--c-ink)] focus:bg-[var(--c-input-bg)] focus:border-[var(--c-teal)] focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* 2. Category Picker (8 Major Trip Categories + Other) */}
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-bold text-[var(--c-inkSoft)]">Category</label>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {CATEGORY_OPTIONS.map((cat) => {
              const Icon = cat.icon;
              const isSelected = category === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategory(cat.id)}
                  className={`min-h-[40px] px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 border transition-all text-left cursor-pointer whitespace-nowrap ${
                    isSelected
                      ? "bg-[var(--c-teal)] text-[var(--c-teal-contrast-text)] border-[var(--c-teal)] shadow-xs"
                      : "bg-[var(--c-paperDark)] hover:bg-[var(--c-line)] text-[var(--c-inkSoft)] border-[var(--c-line)]"
                  }`}
                >
                  <Icon
                    size={14}
                    className={`shrink-0 ${
                      isSelected ? "text-[var(--c-teal-contrast-text)]" : "text-[var(--c-inkSoft)]"
                    }`}
                  />
                  <span>{cat.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 3. Date Picker & Note */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-bold text-[var(--c-inkSoft)] flex items-center gap-1.5">
              <Calendar size={13} className="text-[var(--c-inkSoft)]" />
              <span>Date</span>
            </label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="px-3.5 py-2 bg-[var(--c-paperDark)] border border-[var(--c-line)] rounded-xl text-[var(--c-ink)] text-xs font-medium focus:bg-[var(--c-input-bg)] focus:border-[var(--c-teal)] focus:outline-none"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-bold text-[var(--c-inkSoft)] flex items-center gap-1.5">
              <FileText size={13} className="text-[var(--c-inkSoft)]" />
              <span>Notes / Details (Optional)</span>
            </label>
            <input
              type="text"
              placeholder="e.g. Ocean view resort, bill #4092"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="px-3.5 py-2 bg-[var(--c-paperDark)] border border-[var(--c-line)] rounded-xl text-[var(--c-ink)] text-xs font-medium focus:bg-[var(--c-input-bg)] focus:border-[var(--c-teal)] focus:outline-none"
            />
          </div>
        </div>

        {/* 4. Who Paid? (Single vs Multi-Payer) */}
        <div className="bg-[var(--c-paperDark)] border border-[var(--c-line)] rounded-2xl p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <label className="text-xs font-bold text-[var(--c-ink)]">Who Paid Upfront?</label>
            <div className="flex items-center bg-[var(--c-line)] p-0.5 rounded-lg text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setIsMultiPayer(false)}
                className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                  !isMultiPayer ? "bg-[var(--c-card)] text-[var(--c-teal)] shadow-xs font-bold" : "text-[var(--c-inkSoft)] hover:text-[var(--c-ink)]"
                }`}
              >
                Single Payer
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsMultiPayer(true);
                  if (numAmount > 0 && !multiPayerVals[singlePayerId]) {
                    setMultiPayerVals({ [singlePayerId]: numAmount.toString() });
                  }
                }}
                className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                  isMultiPayer ? "bg-[var(--c-card)] text-[var(--c-teal)] shadow-xs font-bold" : "text-[var(--c-inkSoft)] hover:text-[var(--c-ink)]"
                }`}
              >
                Multiple Payers
              </button>
            </div>
          </div>

          {!isMultiPayer ? (
            <div className="flex flex-wrap gap-2 pt-1">
              {members.map((m) => {
                const isSelected = singlePayerId === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSinglePayerId(m.id)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-2 border transition-all cursor-pointer ${
                      isSelected
                        ? "bg-[var(--c-teal)] text-[var(--c-teal-contrast-text)] border-[var(--c-teal)] shadow-xs"
                        : "bg-[var(--c-card)] text-[var(--c-inkSoft)] border-[var(--c-line)] hover:border-[var(--c-line)]"
                    }`}
                  >
                    <Avatar name={m.name} color={m.avatarColor} size={20} />
                    <span>{m.name}</span>
                    {m.id === currentUserId && <span className="opacity-70 text-[10px]">(You)</span>}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="flex flex-col gap-2 pt-1">
              <div className="text-[11px] text-[var(--c-inkSoft)]">Enter the exact amount each member contributed upfront:</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {members.map((m) => (
                  <div key={m.id} className="bg-[var(--c-card)] border border-[var(--c-line)] rounded-xl p-2.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Avatar name={m.name} color={m.avatarColor} size={22} />
                      <span className="text-xs font-bold text-[var(--c-ink)] truncate">{m.name}</span>
                    </div>
                    <div className="relative w-28">
                      <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--c-inkSoft)] font-bold text-xs">₹</span>
                      <input
                        type="number"
                        step="0.01"
                        placeholder="0.00"
                        value={multiPayerVals[m.id] || ""}
                        onChange={(e) =>
                          setMultiPayerVals((prev) => ({ ...prev, [m.id]: e.target.value }))
                        }
                        className="w-full pl-6 pr-2 py-1 bg-[var(--c-paperDark)] border border-[var(--c-line)] rounded-lg text-xs font-bold text-right text-[var(--c-ink)] focus:bg-[var(--c-input-bg)] focus:border-[var(--c-teal)] focus:outline-none"
                      />
                    </div>
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-between text-xs font-bold px-1 pt-1">
                <span className="text-[var(--c-inkSoft)]">Total Paid by Members:</span>
                <span className={Math.abs(multiPayerSum - numAmount) < 0.01 ? "text-[var(--c-positive)]" : "text-[var(--c-rust)]"}>
                  {money(multiPayerSum)} / {money(numAmount)}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* 5. Split Strategy & Participants (Equal, Exact, Percentage) */}
        <div className="border border-[var(--c-line)] rounded-2xl p-4 flex flex-col gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <label className="text-xs font-bold text-[var(--c-ink)]">Split Strategy</label>
              <div className="text-[11px] text-[var(--c-inkSoft)]">How should this expense be divided?</div>
            </div>

            {/* Split Method Tabs */}
            <div className="grid grid-cols-3 bg-[var(--c-lineSoft)] p-0.5 rounded-xl text-xs font-semibold gap-0.5">
              {(
                [
                  { id: "equal", label: "Equal", icon: Split },
                  { id: "custom", label: "Exact (₹)", icon: Calculator },
                  { id: "percentage", label: "Percent (%)", icon: Percent },
                ] as const
              ).map((t) => {
                const isSelected = method === t.id;
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setMethod(t.id)}
                    className={`px-2.5 py-1.5 rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                      isSelected
                        ? "bg-[var(--c-teal)] text-[var(--c-teal-contrast-text)] font-bold shadow-xs"
                        : "text-[var(--c-inkSoft)] hover:text-[var(--c-ink)]"
                    }`}
                  >
                    <Icon size={13} className="shrink-0" />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Quick Select All / Deselect buttons */}
          <div className="flex items-center justify-between pt-1 border-t border-[var(--c-lineSoft)]">
            <span className="text-xs font-bold text-[var(--c-inkSoft)]">
              Participants ({participants.length}/{members.length})
            </span>
            <div className="flex items-center gap-2 text-xs font-semibold">
              <button
                type="button"
                onClick={selectAll}
                className="text-[var(--c-teal)] hover:text-[var(--c-tealDark)] cursor-pointer"
              >
                Select All
              </button>
              <span className="text-[var(--c-line)]">•</span>
              <button
                type="button"
                onClick={deselectAll}
                className="text-[var(--c-inkSoft)] hover:text-[var(--c-ink)] cursor-pointer"
              >
                Deselect All
              </button>
            </div>
          </div>

          {/* Participant Rows */}
          <div className="flex flex-col gap-2 max-h-60 overflow-y-auto pr-1">
            {members.map((m) => {
              const isIncluded = participants.includes(m.id);
              const shareAmt = calculatedSplits[m.id] || 0;

              return (
                <div
                  key={m.id}
                  className={`p-3 rounded-xl border flex items-center justify-between gap-3 transition-all ${
                    isIncluded
                      ? "bg-[var(--c-card)] border-[var(--c-line)] shadow-xs"
                      : "bg-[var(--c-paperDark)] border-[var(--c-lineSoft)] opacity-60"
                  }`}
                >
                  <label className="flex items-center gap-3 cursor-pointer select-none flex-1 min-w-0">
                    <input
                      type="checkbox"
                      checked={isIncluded}
                      onChange={() => toggleParticipant(m.id)}
                      className="w-4 h-4 text-[var(--c-teal)] rounded-md border-[var(--c-line)] focus:ring-[var(--c-teal)] cursor-pointer"
                    />
                    <Avatar name={m.name} color={m.avatarColor} size={24} />
                    <div className="truncate">
                      <div className="text-xs font-bold text-[var(--c-ink)]">{m.name}</div>
                      <div className="text-[10px] text-[var(--c-inkSoft)]">{m.role}</div>
                    </div>
                  </label>

                  {/* Input based on Split Method */}
                  {isIncluded && (
                    <div className="flex items-center gap-2">
                      {method === "equal" && (
                        <div className="text-xs font-bold text-[var(--c-teal)] bg-[var(--c-tealSoft)] px-2.5 py-1 rounded-lg">
                          {money(shareAmt)}
                        </div>
                      )}

                      {method === "custom" && (
                        <div className="flex items-center gap-1.5">
                          <div className="relative w-28">
                            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--c-inkSoft)] font-bold text-xs">
                              ₹
                            </span>
                            <input
                              type="number"
                              step="0.01"
                              placeholder="0.00"
                              value={customVals[m.id] || ""}
                              onChange={(e) =>
                                setCustomVals((prev) => ({ ...prev, [m.id]: e.target.value }))
                              }
                              className="w-full pl-6 pr-2 py-1 bg-[var(--c-paperDark)] border border-[var(--c-line)] rounded-lg text-xs font-bold text-right text-[var(--c-ink)] focus:bg-[var(--c-input-bg)] focus:border-[var(--c-teal)] focus:outline-none"
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => handleAutoBalanceRemainder(m.id)}
                            title="Auto-fill remaining balance to this member"
                            className="p-1 text-[var(--c-teal)] hover:bg-[var(--c-tealSoft)] rounded-md transition-colors cursor-pointer"
                          >
                            <Wand2 size={13} />
                          </button>
                        </div>
                      )}

                      {method === "percentage" && (
                        <div className="flex items-center gap-1.5">
                          <div className="relative w-20">
                            <input
                              type="number"
                              step="0.1"
                              placeholder="0"
                              value={pctVals[m.id] || ""}
                              onChange={(e) =>
                                setPctVals((prev) => ({ ...prev, [m.id]: e.target.value }))
                              }
                              className="w-full pl-2 pr-5 py-1 bg-[var(--c-paperDark)] border border-[var(--c-line)] rounded-lg text-xs font-bold text-right text-[var(--c-ink)] focus:bg-[var(--c-input-bg)] focus:border-[var(--c-teal)] focus:outline-none"
                            />
                            <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--c-inkSoft)] font-bold text-xs">
                              %
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleAutoBalanceRemainder(m.id)}
                            title="Auto-balance remaining % to 100%"
                            className="p-1 text-[var(--c-teal)] hover:bg-[var(--c-tealSoft)] rounded-md transition-colors cursor-pointer"
                          >
                            <Wand2 size={13} />
                          </button>
                          <span className="text-[11px] font-bold text-[var(--c-inkSoft)] w-16 text-right">
                            {money(shareAmt)}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Allocation Summary & Auto-Balance Remainder Bar */}
          {(method === "custom" || method === "percentage") && (
            <div className="pt-2 border-t border-[var(--c-lineSoft)] flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
              <div className="flex items-center gap-2">
                <span className="text-[var(--c-inkSoft)]">Allocated:</span>
                <span
                  className={
                    Math.abs(splitDifference) < 0.01 ? "text-[var(--c-positive)]" : "text-[var(--c-rust)]"
                  }
                >
                  {money(sumSplits)} / {money(numAmount)}
                </span>
                {Math.abs(splitDifference) >= 0.01 && (
                  <span className="text-[11px] text-[var(--c-rust)] font-normal">
                    ({splitDifference > 0 ? "Under by" : "Over by"} {money(Math.abs(splitDifference))})
                  </span>
                )}
              </div>

              {Math.abs(splitDifference) > 0.01 && (
                <div className="flex items-center gap-1.5">
                  {method === "custom" && (
                    <button
                      type="button"
                      onClick={handleDistributeRemainingEvenly}
                      className="px-2.5 py-1 bg-[var(--c-paperDark)] text-[var(--c-ink)] border border-[var(--c-line)] rounded-lg text-[11px] font-semibold hover:border-[var(--c-teal)] transition-colors cursor-pointer"
                    >
                      Split Remainder Evenly
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleAutoBalanceRemainder()}
                    className="px-2.5 py-1 bg-[var(--c-badge-yellow-bg)] text-[var(--c-marigoldDark)] border border-[var(--c-marigold)] rounded-lg text-[11px] font-semibold hover:opacity-80 transition-colors flex items-center gap-1 cursor-pointer"
                  >
                    <Wand2 size={12} />
                    <span>Fix Remainder ({money(splitDifference)})</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Submit Actions */}
        <div className="flex items-center justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="px-4 py-2.5 rounded-xl border border-[var(--c-line)] text-[var(--c-inkSoft)] text-xs font-bold hover:bg-[var(--c-paperDark)] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Cancel
          </button>
          <button
            id="btn-save-expense"
            type="submit"
            disabled={isSubmitting}
            className="px-5 py-2.5 rounded-xl bg-[var(--c-teal)] hover:bg-[var(--c-tealDark)] text-[var(--c-teal-contrast-text)] text-xs font-bold shadow-sm transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
          >
            <Check size={14} />
            <span>
              {isSubmitting
                ? "Saving..."
                : initialExpense
                ? "Update Expense"
                : "Save Expense"}
            </span>
          </button>
        </div>
      </form>
    </ModalShell>
  );
}
