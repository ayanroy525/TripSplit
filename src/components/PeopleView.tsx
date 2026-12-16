import React from "react";
import { UserPlus } from "lucide-react";
import { Trip, Member } from "../types";
import { money } from "../utils/calculations";
import { Avatar } from "./Atoms";
import { getRoleDisplayName, getTripPermissions } from "../utils/permissions";

interface PeopleViewProps {
  trip: Trip;
  currentUser: Member;
  currentUserId: string;
  memberStats: Record<
    string,
    {
      paid: number;
      share: number;
      net: number;
    }
  >;
  onOpenInviteModal: () => void;
  onOpenEditMember?: (member: Member) => void;
  onSendWhatsAppStatement?: (member: Member) => void;
}

export function PeopleView({
  trip,
  currentUser,
  currentUserId,
  memberStats,
  onOpenInviteModal,
  onOpenEditMember,
  onSendWhatsAppStatement,
}: PeopleViewProps) {
  const permissions = getTripPermissions(trip, currentUser, currentUserId);

  return (
    <div className="flex flex-col gap-4">
      {/* Header & Invite */}
      <div className="flex items-center justify-between px-0.5">
        <div>
          <h1 className="text-base font-bold text-[var(--c-ink)] tracking-tight m-0">
            People
          </h1>
          <div className="text-xs text-[var(--c-inkSoft)] mt-0.5">
            {trip.members.length} {trip.members.length === 1 ? "member" : "members"}
          </div>
        </div>

        {permissions.canInviteMember && (
          <button
            id="btn-people-invite-friends"
            type="button"
            onClick={onOpenInviteModal}
            className="min-h-[38px] px-3.5 py-2 text-xs font-bold text-[var(--c-teal-contrast-text)] bg-[var(--c-teal)] hover:opacity-90 rounded-xl transition-opacity flex items-center gap-1.5 cursor-pointer"
          >
            <UserPlus size={14} />
            <span>Invite</span>
          </button>
        )}
      </div>

      {/* Member List */}
      <div className="bg-[var(--c-card)] border border-[var(--c-line)] rounded-2xl divide-y divide-[var(--c-lineSoft)] overflow-hidden">
        {trip.members.map((m) => {
          const stats =
            memberStats[m.id] ||
            (m.userId ? memberStats[m.userId] : undefined) || { paid: 0, share: 0, net: 0 };
          const isMe =
            m.id === currentUserId ||
            m.id === currentUser.id ||
            (currentUser.userId && m.userId === currentUser.userId) ||
            (currentUser.name && m.name && m.name.trim().toLowerCase() === currentUser.name.trim().toLowerCase());

          return (
            <div key={m.id} className="px-4 py-3.5 flex flex-col gap-2.5">
              {/* Top Row */}
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <Avatar member={m} size={36} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-sm font-semibold text-[var(--c-ink)] truncate">
                        {m.name}
                      </span>
                      {isMe && (
                        <span className="text-[11px] font-medium text-[var(--c-inkSoft)] shrink-0">
                          (You)
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-[var(--c-inkSoft)] truncate mt-0.5">
                      {trip.ownerId && (m.id === trip.ownerId || m.userId === trip.ownerId)
                        ? "Admin"
                        : getRoleDisplayName(m.role)}
                      {m.phone ? ` · ${m.phone}` : ""}
                    </div>
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <div
                    className={`text-sm font-bold font-mono-tabular ${
                      stats.net > 0.01
                        ? "text-[var(--c-positive)]"
                        : stats.net < -0.01
                        ? "text-[var(--c-rust)]"
                        : "text-[var(--c-inkSoft)]"
                    }`}
                  >
                    {stats.net > 0.01
                      ? `+${money(stats.net)}`
                      : stats.net < -0.01
                      ? `-${money(Math.abs(stats.net))}`
                      : "Settled"}
                  </div>
                  <div className="text-[11px] text-[var(--c-inkSoft)] font-mono-tabular">
                    Paid {money(stats.paid)}
                  </div>
                </div>
              </div>

              {/* Subtle Actions Row */}
              {(onSendWhatsAppStatement || (onOpenEditMember && permissions.isAdmin)) && (
                <div className="flex items-center justify-between gap-2 pt-1 text-xs">
                  <span className="text-[11px] text-[var(--c-inkSoft)] font-mono-tabular">
                    Share {money(stats.share)}
                  </span>
                  <div className="flex items-center gap-2">
                    {onSendWhatsAppStatement && (
                      <button
                        type="button"
                        onClick={() => onSendWhatsAppStatement(m)}
                        className="text-[11px] font-semibold text-[var(--c-teal)] hover:opacity-80 cursor-pointer"
                      >
                        Share statement
                      </button>
                    )}
                    {onOpenEditMember && permissions.isAdmin && (
                      <button
                        type="button"
                        onClick={() => onOpenEditMember(m)}
                        className="text-[11px] font-semibold text-[var(--c-inkSoft)] hover:text-[var(--c-ink)] cursor-pointer"
                      >
                        Manage
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
