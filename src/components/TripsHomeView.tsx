import React, { useState } from "react";
import {
  Plus,
  ChevronRight,
  Compass,
  KeyRound,
  Trash2,
} from "lucide-react";
import { Trip, Member, UserAccount } from "../types";
import { C, PRESET_AVATAR_PALETTE } from "../utils/constants";
import { money, uid } from "../utils/calculations";
import { ConfirmDialog } from "./ConfirmDialog";

interface TripsHomeViewProps {
  authUser: UserAccount;
  trips: Trip[];
  onEnterTrip: (tripId: string) => void;
  onCreateTrip: (newTrip: Trip) => Promise<boolean | void> | void;
  onDeleteTrip: (tripId: string) => void;
  onOpenJoinModal: () => void;
}

export function TripsHomeView({
  authUser,
  trips,
  onEnterTrip,
  onCreateTrip,
  onDeleteTrip,
  onOpenJoinModal,
}: TripsHomeViewProps) {
  const [newTripName, setNewTripName] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [pendingDeleteTrip, setPendingDeleteTrip] = useState<Trip | null>(null);

  const hour = new Date().getHours();
  const greeting =
    hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

  const handleQuickCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTripName.trim();
    if (!trimmed || isCreating) return;

    setIsCreating(true);
    try {
      const today = new Date().toISOString().split("T")[0];
      const end = new Date();
      end.setDate(end.getDate() + 3);
      const endDate = end.toISOString().split("T")[0];

      const creatorId = authUser.id || uid("m");
      const creatorName = authUser.name?.trim() || "Traveler";
      const creatorMemberId = uid("m");

      const creatorMember: Member = {
        id: creatorMemberId,
        userId: creatorId,
        name: creatorName,
        email: authUser.email,
        phone: authUser.phone || "",
        role: "owner",
        avatarColor: authUser.avatarColor || PRESET_AVATAR_PALETTE[0],
        avatarUrl: authUser.avatarUrl,
        joinedAt: new Date().toISOString(),
        status: "active",
      };

      const slug = trimmed.toLowerCase().replace(/[^a-z0-9]/g, "_").slice(0, 24) || "trip";
      const newTripId = `trip_${slug}_${Date.now().toString(36)}`;

      const newTrip: Trip = {
        id: newTripId,
        title: trimmed,
        location: trimmed,
        destination: trimmed,
        startDate: today,
        endDate,
        currency: "INR",
        status: "ACTIVE",
        ownerId: creatorId,
        ownerName: creatorName,
        memberUserIds: [creatorId],
        inviteCode: `TRIP-${newTripId.slice(-6).toUpperCase()}`,
        members: [creatorMember],
        expenses: [],
        payments: [],
        activities: [
          {
            id: uid("act"),
            ts: "Just now",
            user: creatorName,
            action: "created the trip",
            detail: trimmed,
          },
        ],
        createdAt: new Date().toISOString(),
      };

      setNewTripName("");
      const result = await onCreateTrip(newTrip);
      if (result === false) return;
      onEnterTrip(newTrip.id);
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <div className="flex flex-col gap-6 pt-2">
      {/* 1. Greeting & Join Action */}
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-medium text-[var(--c-inkSoft)]">
            {greeting}
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight text-[var(--c-ink)] truncate mt-0.5 m-0">
            {authUser.name}
          </h1>
        </div>

        <button
          id="btn-home-join-trip"
          type="button"
          onClick={onOpenJoinModal}
          className="min-h-[38px] px-3 py-1.5 rounded-xl border border-[var(--c-line)] bg-[var(--c-card)] text-[var(--c-ink)] hover:border-[var(--c-teal)] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <KeyRound size={13} className="text-[var(--c-inkSoft)] shrink-0" />
          <span>Join code</span>
        </button>
      </div>

      {/* 2. Quick Create Trip (Trip name only) */}
      <form onSubmit={handleQuickCreate} className="flex items-center gap-2">
        <input
          id="input-quick-create-trip"
          type="text"
          aria-label="New trip name"
          placeholder="New trip name (e.g. Goa, Manali)"
          value={newTripName}
          onChange={(e) => setNewTripName(e.target.value)}
          className="flex-1 min-w-0 min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[var(--c-card)] border border-[var(--c-line)] text-sm font-medium text-[var(--c-ink)] placeholder:text-[var(--c-inkSoft)] focus:border-[var(--c-teal)] focus:outline-none transition-colors"
        />
        <button
          id="btn-quick-create-trip-submit"
          type="submit"
          disabled={!newTripName.trim() || isCreating}
          className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[var(--c-teal)] text-[var(--c-teal-contrast-text)] text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 hover:opacity-90 active:scale-95 transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
        >
          <Plus size={17} strokeWidth={2.6} />
          <span>{isCreating ? "Creating..." : "Create"}</span>
        </button>
      </form>

      {/* 3. All Trips List */}
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--c-inkSoft)] m-0">
            Trips ({trips.length})
          </h2>
        </div>

        {trips.length === 0 ? (
          <div className="bg-[var(--c-card)] border border-[var(--c-line)] rounded-2xl p-8 text-center flex flex-col items-center gap-2">
            <Compass size={24} className="text-[var(--c-inkSoft)]" />
            <div className="text-sm font-semibold text-[var(--c-ink)]">No trips yet</div>
            <div className="text-xs text-[var(--c-inkSoft)] max-w-xs">
              Enter a trip name above to get started, or join with a code.
            </div>
          </div>
        ) : (
          <div className="bg-[var(--c-card)] border border-[var(--c-line)] rounded-2xl divide-y divide-[var(--c-lineSoft)] overflow-hidden">
            {trips.map((t) => {
              const activeExpenses = (t.expenses || []).filter((e) => !e.deleted);
              const totalSpent = activeExpenses.reduce((sum, e) => sum + e.amount, 0);
              const canDelete =
                t.ownerId === authUser.id ||
                t.members.some(
                  (m) =>
                    (m.userId === authUser.id || m.id === authUser.id) &&
                    (m.role === "owner" || m.role === "admin")
                );

              return (
                <div
                  key={t.id}
                  id={`trip-card-${t.id}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => onEnterTrip(t.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onEnterTrip(t.id);
                    }
                  }}
                  className="px-4 py-3.5 flex items-center justify-between gap-3 cursor-pointer hover:bg-[var(--c-paper)]/60 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div
                      className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 font-bold text-sm"
                      style={{
                        background: C.tealSoft,
                        color: C.teal,
                      }}
                    >
                      {t.title.trim().charAt(0).toUpperCase() || "T"}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="text-[15px] font-bold text-[var(--c-ink)] truncate">
                        {t.title}
                      </div>
                      <div className="text-xs text-[var(--c-inkSoft)] mt-0.5 truncate">
                        {t.members.length} {t.members.length === 1 ? "member" : "members"} · {activeExpenses.length} {activeExpenses.length === 1 ? "expense" : "expenses"}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono-tabular text-sm font-bold text-[var(--c-ink)]">
                      {money(totalSpent, t.currency)}
                    </span>

                    {canDelete && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPendingDeleteTrip(t);
                        }}
                        aria-label={`Delete ${t.title}`}
                        title="Delete trip"
                        className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--c-inkSoft)] hover:text-[var(--c-rust)] hover:bg-[var(--c-rustSoft)] transition-colors cursor-pointer"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}

                    <ChevronRight size={16} className="text-[var(--c-inkSoft)] shrink-0" />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(pendingDeleteTrip)}
        title="Delete Trip"
        message={
          pendingDeleteTrip
            ? `Are you sure you want to delete "${pendingDeleteTrip.title}"? This cannot be undone.`
            : ""
        }
        confirmLabel="Delete"
        onCancel={() => setPendingDeleteTrip(null)}
        onConfirm={() => {
          if (pendingDeleteTrip) {
            onDeleteTrip(pendingDeleteTrip.id);
          }
          setPendingDeleteTrip(null);
        }}
      />
    </div>
  );
}
