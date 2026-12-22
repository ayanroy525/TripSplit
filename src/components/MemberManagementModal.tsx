import React, { useEffect, useState } from "react";
import { UserPlus, Trash2, Shield, Edit2, Check, AlertCircle, Phone, User } from "lucide-react";
import { Member, Role } from "../types";
import { C, PRESET_AVATAR_PALETTE } from "../utils/constants";
import { uid } from "../utils/calculations";
import { Avatar, ModalShell, RoleBadge } from "./Atoms";
import { normalizeRole, getRoleDisplayName } from "../utils/permissions";

interface MemberManagementModalProps {
  members: Member[];
  currentUserId: string;
  balances: Record<string, { paid: number; share: number }>;
  ownerId?: string;
  /** Opens the selected member straight into edit mode. */
  initialMemberId?: string | null;
  onAddMember: (newMember: Member) => Promise<boolean | void> | boolean | void;
  onUpdateMember: (member: Member) => Promise<boolean | void> | boolean | void;
  onRemoveMember: (memberId: string) => Promise<boolean | void> | boolean | void;
  onOpenInvite?: () => void;
  onClose: () => void;
}

export function MemberManagementModal({
  members,
  currentUserId,
  balances,
  ownerId,
  initialMemberId,
  onAddMember,
  onUpdateMember,
  onRemoveMember,
  onOpenInvite,
  onClose,
}: MemberManagementModalProps) {
  const [showAddForm, setShowAddForm] = useState(false);
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("participant");
  const [color, setColor] = useState(PRESET_AVATAR_PALETTE[0]);
  const [phone, setPhone] = useState("");
  const [editingMemberId, setEditingMemberId] = useState<string | null>(initialMemberId || null);
  const [editPhone, setEditPhone] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  // The modal is mounted fresh when opened, but reuse with a different
  // selection must still switch the member being edited.
  useEffect(() => {
    if (initialMemberId) setEditingMemberId(initialMemberId);
  }, [initialMemberId]);

  const currentUser = members.find((m) => m.id === currentUserId || m.userId === currentUserId);
  const isTripOwner = Boolean(ownerId && (currentUserId === ownerId || currentUser?.id === ownerId || currentUser?.userId === ownerId));
  const currentUserRole = isTripOwner ? "admin" : (currentUser ? normalizeRole(currentUser.role) : "viewer");
  const isAdmin = currentUserRole === "admin";
  const isParticipant = currentUserRole === "participant";
  const isViewer = currentUserRole === "viewer";

  const handleCreate = async () => {
    if (isSubmitting) return;
    setErrorMsg("");
    if (!name.trim()) {
      setErrorMsg("Member name is required.");
      return;
    }

    // Participants can only invite/add Participants by default
    const finalRole: Role = isAdmin ? role : "participant";

    // Keep id and userId identical for locally-created (unregistered) members.
    // A separate userId made the server skip verified phone/email smart-linking.
    const newMemberId = uid("m");
    const newM: Member = {
      id: newMemberId,
      userId: newMemberId,
      name: name.trim(),
      role: finalRole,
      avatarColor: color,
      phone: phone.trim() || undefined,
      joinedAt: new Date().toISOString(),
      status: "active",
    };

    setIsSubmitting(true);
    try {
      const ok = await onAddMember(newM);
      if (ok === false) {
        setErrorMsg("Failed to add member. Please try again.");
        return;
      }
      setName("");
      setPhone("");
      setRole("participant");
      setShowAddForm(false);
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to add member. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const startEdit = (m: Member) => {
    setEditingMemberId(m.id);
    setEditPhone(m.phone || "");
  };

  const saveEdit = async (m: Member) => {
    if (isSubmitting) return;
    setErrorMsg("");
    setIsSubmitting(true);
    try {
      const ok = await onUpdateMember({
        ...m,
        phone: editPhone.trim() || undefined,
      });
      if (ok === false) {
        setErrorMsg("Failed to update member. Please try again.");
        return;
      }
      setEditingMemberId(null);
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to update member. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRoleChange = async (m: Member, newRole: Role) => {
    if (!isAdmin || isSubmitting) return;
    // Cannot demote the trip owner
    if (ownerId && (m.id === ownerId || m.userId === ownerId)) {
      setErrorMsg("The original trip owner cannot be demoted.");
      return;
    }
    setErrorMsg("");
    setIsSubmitting(true);
    try {
      const ok = await onUpdateMember({
        ...m,
        role: newRole,
      });
      if (ok === false) {
        setErrorMsg("Failed to update member role. Please try again.");
      }
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to update member role. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRemove = async (m: Member) => {
    if (!isAdmin || isSubmitting) return;
    setErrorMsg("");
    setIsSubmitting(true);
    try {
      const ok = await onRemoveMember(m.id);
      if (ok === false) {
        setErrorMsg("Failed to remove member. Please try again.");
      }
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to remove member. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <ModalShell
      title="Trip Members & Permissions"
      subtitle={`${members.length} people in this trip • Your role: ${getRoleDisplayName(currentUserRole)}`}
      onClose={onClose}
      width={560}
    >
      <div className="flex flex-col gap-4">
        {errorMsg && (
          <div className="bg-[var(--c-rustSoft)] border border-[var(--c-rust)] rounded-xl p-3 text-xs font-semibold text-[var(--c-rust)] flex items-center gap-2">
            <AlertCircle size={15} />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Member List */}
        <div className="flex flex-col gap-2.5 max-h-[340px] overflow-y-auto pr-1">
          {members.map((m) => {
            const isMe = m.id === currentUserId || m.userId === currentUserId;
            const isOwner = Boolean(ownerId && (m.id === ownerId || m.userId === ownerId));
            const memberNormRole = isOwner ? "admin" : normalizeRole(m.role);
            const isEditing = editingMemberId === m.id;

            return (
              <div
                key={m.id}
                className="p-3.5 bg-[var(--c-card)] border border-[var(--c-line)] rounded-xl flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between shadow-xs"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <Avatar member={m} size={36} />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-[var(--c-ink)] flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                      <span className="truncate max-w-full">{m.name}</span>
                      {isMe && (
                        <span className="text-[11px] font-medium text-[var(--c-inkSoft)] bg-[var(--c-lineSoft)] px-2 py-0.5 rounded-full shrink-0">
                          You
                        </span>
                      )}
                      <RoleBadge role={memberNormRole} />
                    </div>
                    <div className="text-xs text-[var(--c-inkSoft)] mt-0.5 truncate">
                      {m.phone ? `Phone: ${m.phone}` : "No contact added"}
                    </div>
                  </div>
                </div>

                {/* Role & remove controls: wrap under the member on narrow screens
                    instead of squeezing the name/badge off the card. */}
                {isAdmin && !isMe && !isOwner && (
                  <div className="flex items-center justify-end gap-2 shrink-0">
                    <select
                      value={memberNormRole}
                      onChange={(e) => handleRoleChange(m, e.target.value as Role)}
                      disabled={isSubmitting}
                      aria-label={`Change role for ${m.name}`}
                      className="text-xs font-semibold px-2 py-1 bg-[var(--c-paperDark)] border border-[var(--c-line)] rounded-lg text-[var(--c-ink)] focus:outline-none focus:border-[var(--c-teal)] cursor-pointer min-w-0"
                      title="Change Member Role"
                    >
                      <option value="admin">Admin</option>
                      <option value="participant">Participant</option>
                      <option value="viewer">Viewer</option>
                    </select>

                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => handleRemove(m)}
                      aria-label={`Remove ${m.name} from trip`}
                      className="p-1.5 text-[var(--c-inkSoft)] hover:text-[var(--c-rust)] hover:bg-[var(--c-rustSoft)] rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                      title="Remove member from trip"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Add Member Manually: trip admins only. Invite-by-code stays available to participants. */}
        {(isAdmin || !isViewer) && (
          <>
            {isAdmin && showAddForm ? (
              <div className="bg-[var(--c-paperDark)] border border-[var(--c-line)] rounded-xl p-4 flex flex-col gap-3.5">
                <div className="text-xs font-bold uppercase tracking-wider text-[var(--c-inkSoft)]">
                  Add New Member
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--c-inkSoft)] mb-1">
                    Name
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Ananya"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-[var(--c-card)] border border-[var(--c-line)] rounded-lg focus:ring-2 focus:ring-teal-500 focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[var(--c-inkSoft)] mb-1">
                      Phone Number (Optional)
                    </label>
                    <input
                      type="tel"
                      placeholder="+91 98765 43210"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[var(--c-card)] border border-[var(--c-line)] rounded-lg focus:ring-2 focus:ring-teal-500 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[var(--c-inkSoft)] mb-1">
                      Role
                    </label>
                    {isAdmin ? (
                      <select
                        value={role}
                        onChange={(e) => setRole(e.target.value as Role)}
                        className="w-full px-3 py-2 text-sm bg-[var(--c-card)] border border-[var(--c-line)] rounded-lg focus:ring-2 focus:ring-teal-500 focus:outline-none"
                      >
                        <option value="participant">Participant (Add & edit own expenses)</option>
                        <option value="admin">Admin (Full administrative control)</option>
                        <option value="viewer">Viewer (Read-only)</option>
                      </select>
                    ) : (
                      <div className="px-3 py-2 text-sm bg-[var(--c-card)] border border-[var(--c-line)] rounded-lg text-[var(--c-inkSoft)] font-medium">
                        Participant (Default)
                      </div>
                    )}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--c-inkSoft)] mb-1.5">
                    Avatar Color
                  </label>
                  <div className="flex gap-2 flex-wrap">
                    {PRESET_AVATAR_PALETTE.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setColor(c)}
                        className={`w-6 h-6 rounded-full cursor-pointer transition-transform ${
                          color === c ? "ring-2 ring-stone-900 scale-110" : ""
                        }`}
                        style={{ background: c }}
                      />
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--c-line)]">
                  <button
                    type="button"
                    onClick={() => setShowAddForm(false)}
                    disabled={isSubmitting}
                    className="px-3.5 py-1.5 text-xs font-semibold text-[var(--c-inkSoft)] hover:bg-[var(--c-line)] rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleCreate}
                    disabled={isSubmitting}
                    className="px-4 py-1.5 text-xs font-semibold text-[var(--c-teal-contrast-text)] bg-[var(--c-teal)] hover:bg-[var(--c-tealDark)] rounded-lg cursor-pointer shadow-xs disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    {isSubmitting ? "Adding..." : "Add to Trip"}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2 pt-2">
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => setShowAddForm(true)}
                    className="flex-1 py-2.5 px-4 text-xs font-semibold text-[var(--c-ink)] bg-[var(--c-lineSoft)] hover:bg-[var(--c-line)] border border-[var(--c-line)] rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <UserPlus size={15} />
                    <span>Add Member Manually</span>
                  </button>
                )}

                {onOpenInvite && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenInvite();
                    }}
                    className="flex-1 py-2.5 px-4 text-xs font-semibold text-[var(--c-teal-contrast-text)] bg-[var(--c-teal)] hover:bg-[var(--c-tealDark)] rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer shadow-xs"
                  >
                    <span>Invite Friends</span>
                  </button>
                )}
              </div>
            )}
            {!isAdmin && (
              <p className="text-[11px] text-[var(--c-inkSoft)]">
                Only trip admins can add members manually. Share the invite link so others can join with their own account.
              </p>
            )}
          </>
        )}
      </div>
    </ModalShell>
  );
}
