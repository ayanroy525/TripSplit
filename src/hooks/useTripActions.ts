import confetti from "canvas-confetti";
import { isValidWhatsAppPhone } from "../utils/whatsappNotifications";
import {
  Trip,
  Member,
  Expense,
  Payment,
  UserAccount,
  WhatsAppNotificationPayload,
} from "../types";
import { money, nowStr, uid } from "../utils/calculations";
import { getTripPermissions } from "../utils/permissions";
import { upsertExpenseLocally } from "../utils/doubleSubmitGuard";
import {
  saveTripToDatabase,
  deleteTripFromDatabase,
  addExpenseToDatabase,
  updateExpenseInDatabase,
  deleteExpenseFromDatabase,
  addPaymentToDatabase,
  updatePaymentInDatabase,
  addMemberToDatabase,
  updateMemberInDatabase,
  deleteMemberFromDatabase,
  addActivityToDatabase,
  saveExpenseAtomic,
  recordPaymentAtomic,
  confirmPaymentAtomic,
  saveUserLocalState,
  resetStorageState,
  DEFAULT_AUTH_USER,
} from "../utils/storage";
import { getQueuedMutations, isMutationQueued } from "../utils/offlineSync";

interface UseTripActionsProps {
  trip: Trip | null;
  trips: Trip[];
  currentUser: Member;
  authUser: UserAccount | null;
  activeTripId: string;
  setTrips: React.Dispatch<React.SetStateAction<Trip[]>>;
  setActiveTripId: React.Dispatch<React.SetStateAction<string>>;
  updateActiveTrip: (trip: Trip) => void;
  notify: (notification: any) => void;
  paidShare: Record<string, { paid: number; share: number }>;
  netBalances: Record<string, number>;
  totalTripSpent: number;
}

export function triggerConfetti() {
  confetti({
    particleCount: 50,
    spread: 60,
    origin: { y: 0.6 },
    colors: ["#2DD4BF", "#E39A2D", "#8B5CF6", "#4ADE80"],
  });
}

export function useTripActions({
  trip,
  trips,
  currentUser,
  authUser,
  activeTripId,
  setTrips,
  setActiveTripId,
  updateActiveTrip,
  notify,
  paidShare,
  netBalances,
  totalTripSpent,
}: UseTripActionsProps) {
  const showAlertToast = (message: string) => {
    notify({
      tripId: trip?.id || activeTripId || "system",
      tripTitle: trip?.title || "TripSplit",
      type: "system",
      title: "Notice",
      body: message,
      actorName: currentUser?.name || "System",
      actorAvatarColor: currentUser?.avatarColor || "#DC2626",
      skipPush: true,
      skipInbox: true,
    });
  };

  // 1. EXPENSE HANDLERS
  const handleSaveExpense = async (savedExpense: Expense) => {
    if (!trip) return;
    const isEdit = trip.expenses.some((e) => e.id === savedExpense.id);
    const perms = getTripPermissions(trip, currentUser, authUser?.id);

    if (isEdit && !perms.canEditExpense(savedExpense)) {
      showAlertToast("Permission Denied: Participants can only edit their own expenses.");
      return false;
    }
    if (!isEdit && !perms.canAddExpense) {
      showAlertToast("Permission Denied: Viewers cannot add expenses.");
      return false;
    }

    const expenseToSave: Expense = {
      ...savedExpense,
      id: savedExpense.id || uid("exp"),
      tripId: trip.id,
      updatedAt: new Date().toISOString(),
      createdAt: savedExpense.createdAt || new Date().toISOString(),
    };

    const actionText = isEdit
      ? `updated "${expenseToSave.title}" — ${money(expenseToSave.amount, trip.currency)}`
      : `added "${expenseToSave.title}" — ${money(expenseToSave.amount, trip.currency)}`;

    const newActivity = {
      id: uid("act"),
      ts: nowStr(),
      user: currentUser.name,
      action: isEdit ? "updated" : "added",
      detail: actionText,
      actorId: currentUser.id,
    };

    // Dedupe-safe: a repeated/retried save with the same id replaces the
    // existing row instead of prepending a duplicate.
    const updatedExpenses = upsertExpenseLocally(trip.expenses, expenseToSave);
    const updatedTripObj: Trip = {
      ...trip,
      expenses: updatedExpenses,
      activities: [newActivity, ...(trip.activities || [])],
    };

    // Optimistic save: show the expense and close the form immediately, then
    // persist in the background. A stalled request is aborted client-side and
    // parked in the offline queue, so the button can never stay on "Saving...".
    updateActiveTrip(updatedTripObj);

    notify({
      tripId: trip.id,
      tripTitle: trip.title,
      type: isEdit ? "expense_updated" : "expense_added",
      title: isEdit ? "Expense Updated" : "New Expense Logged",
      body: `${currentUser.name} ${actionText}`,
      actorName: currentUser.name,
      actorAvatarColor: currentUser.avatarColor,
      amount: expenseToSave.amount,
      currency: trip.currency,
      relatedId: expenseToSave.id,
      targetTab: "expenses",
      selfAuthored: true,
    });

    triggerConfetti();

    void saveExpenseAtomic(trip.id, expenseToSave, newActivity).catch((err: any) => {
      console.error("Failed to save expense:", err);
      const queued = getQueuedMutations().some(
        (m) =>
          m.tripId === trip.id &&
          m.type === "SAVE_EXPENSE" &&
          m.payload?.id === expenseToSave.id
      );
      if (queued) {
        showAlertToast("Saved offline — it will sync automatically when you're back online.");
        return;
      }
      // Permanent rejection (permission/validation): the regular trip poll
      // reconciles the optimistic local row with the server state.
      showAlertToast(err?.message || "Failed to save expense. Please check your network connection and try again.");
    });

    return true;
  };

  const handleDeleteExpense = async (expenseId: string) => {
    if (!trip) return;
    const exp = trip.expenses.find((e) => e.id === expenseId);
    if (!exp) return;

    const perms = getTripPermissions(trip, currentUser, authUser?.id);
    if (!perms.canDeleteExpense(exp)) {
      showAlertToast("Permission Denied: Participants can only delete their own expenses.");
      return;
    }

    const newActivity = {
      id: uid("act"),
      ts: nowStr(),
      user: currentUser.name,
      action: "deleted",
      detail: `deleted "${exp.title}"`,
      actorId: currentUser.id,
    };
    const updatedTripObj: Trip = {
      ...trip,
      expenses: trip.expenses.filter((e) => e.id !== expenseId),
      activities: [newActivity, ...(trip.activities || [])],
    };

    try {
      await deleteExpenseFromDatabase(trip.id, expenseId);
      try {
        await addActivityToDatabase(trip.id, newActivity);
      } catch (activityErr) {
        console.warn("Activity log failed after expense delete:", activityErr);
      }
      updateActiveTrip(updatedTripObj);
    } catch (err: any) {
      console.error("Failed to delete expense:", err);
      if (isMutationQueued("DELETE_EXPENSE", trip.id, expenseId)) {
        updateActiveTrip(updatedTripObj);
        showAlertToast("Delete saved offline — it will sync when you're back online.");
        return;
      }
      showAlertToast(err?.message || "Failed to delete expense. Please try again.");
    }
  };

  // 2. SETTLEMENT / PAYMENT HANDLERS
  const handleRecordPayment = async (payment: Payment) => {
    if (!trip) return;
    let paymentIdForQueue = "";
    let optimisticPaymentTrip: Trip | null = null;

    try {
      const authoritativePayment: Payment = {
        ...payment,
        id: payment.id || uid("pay"),
        tripId: trip.id,
        from: payment.from || payment.fromUserId || "",
        to: payment.to || payment.toUserId || "",
        fromUserId: payment.fromUserId || payment.from || "",
        toUserId: payment.toUserId || payment.to || "",
        amount: payment.amount,
        method: payment.method || "Cash",
        note: payment.note || "",
        status: payment.status || "confirmed",
        ts: payment.ts || nowStr(),
        createdAt: payment.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const debtor = trip.members.find((m) => m.id === authoritativePayment.from)?.name || authoritativePayment.from;
      const creditor = trip.members.find((m) => m.id === authoritativePayment.to)?.name || authoritativePayment.to;
      const isConfirmed = authoritativePayment.status === "confirmed" || authoritativePayment.status === "PAID";

      const newActivity = {
        id: uid("act"),
        ts: nowStr(),
        user: currentUser.name,
        action: isConfirmed ? "confirmed manual payment" : "recorded manual payment",
        detail: isConfirmed
          ? `${debtor} paid ${creditor} — ${money(authoritativePayment.amount, trip.currency)} (Confirmed)`
          : `${debtor} recorded manual payment of ${money(authoritativePayment.amount, trip.currency)} to ${creditor} (Waiting for confirmation)`,
        actorId: currentUser.id,
      };

      const updatedPayments = [authoritativePayment, ...(trip.payments || []).filter(p => p.id !== authoritativePayment.id)];
      const updatedTripObj: Trip = {
        ...trip,
        payments: updatedPayments,
        activities: [newActivity, ...(trip.activities || [])],
      };
      paymentIdForQueue = authoritativePayment.id;
      optimisticPaymentTrip = updatedTripObj;

      // Atomic write: records settlement and activity log simultaneously in 1 Postgres transaction
      await recordPaymentAtomic(trip.id, authoritativePayment, newActivity);

      updateActiveTrip(updatedTripObj);

      notify({
        tripId: trip.id,
        tripTitle: trip.title,
        type: "payment_recorded",
        title: isConfirmed ? "Manual Settlement Confirmed" : "Manual Payment Recorded",
        body: isConfirmed
          ? `${creditor} confirmed manual payment of ${money(authoritativePayment.amount, trip.currency)} from ${debtor}.`
          : `${debtor} recorded a manual payment of ${money(authoritativePayment.amount, trip.currency)} to ${creditor}. Waiting for confirmation.`,
        actorName: currentUser.name,
        actorAvatarColor: currentUser.avatarColor,
        amount: authoritativePayment.amount,
        currency: trip.currency,
        relatedId: authoritativePayment.id,
        targetTab: "settlement",
        selfAuthored: true,
      });

      triggerConfetti();
      return true;
    } catch (err: any) {
      console.error("Failed to record payment:", err);
      if (isMutationQueued("RECORD_PAYMENT", trip.id, paymentIdForQueue)) {
        updateActiveTrip(optimisticPaymentTrip!);
        showAlertToast("Payment saved offline — it will sync when you're back online.");
        return true;
      }
      showAlertToast(err?.message || "Failed to record payment. Please try again.");
      return false;
    }
  };

  const handleConfirmPayment = async (paymentId: string) => {
    if (!trip) return;
    let optimisticConfirmTrip: Trip | null = null;
    try {
      const existing = trip.payments?.find((p) => p.id === paymentId);
      if (!existing) return;

      const updatedPayment: Payment = {
        ...existing,
        id: paymentId,
        status: "confirmed",
        confirmedBy: currentUser.id,
        confirmedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const debtor = trip.members.find((m) => m.id === updatedPayment.from)?.name || "Payer";
      const creditor = trip.members.find((m) => m.id === updatedPayment.to)?.name || "Receiver";

      const confirmActivity = {
        id: uid("act"),
        ts: nowStr(),
        user: currentUser.name,
        action: "confirmed settlement",
        detail: `${creditor} confirmed payment of ${money(updatedPayment.amount, trip.currency)} from ${debtor}`,
        actorId: currentUser.id,
      };

      const updatedPayments = (trip.payments || []).map((p) =>
        p.id === paymentId ? updatedPayment : p
      );
      const updatedTripObj = {
        ...trip,
        payments: updatedPayments,
        activities: [confirmActivity, ...(trip.activities || [])],
      };
      optimisticConfirmTrip = updatedTripObj;

      await confirmPaymentAtomic(trip.id, paymentId, currentUser.id, confirmActivity);

      updateActiveTrip(updatedTripObj);

      notify({
        tripId: trip.id,
        tripTitle: trip.title,
        type: "payment_confirmed",
        title: "Manual Payment Confirmed",
        body: `${creditor} confirmed the manual payment of ${money(updatedPayment.amount, trip.currency)} from ${debtor}.`,
        actorName: currentUser.name,
        actorAvatarColor: currentUser.avatarColor,
        amount: updatedPayment.amount,
        currency: trip.currency,
        relatedId: paymentId,
        targetTab: "settlement",
        selfAuthored: true,
      });
    } catch (err: any) {
      console.error("Failed to confirm payment:", err);
      if (isMutationQueued("RECORD_PAYMENT", trip.id, paymentId)) {
        updateActiveTrip(optimisticConfirmTrip!);
        showAlertToast("Confirmation saved offline — it will sync when you're back online.");
        return;
      }
      showAlertToast(err?.message || "Failed to confirm payment. Please try again.");
    }
  };

  const handleRejectPayment = async (paymentId: string) => {
    if (!trip) return;
    try {
      const existing = trip.payments?.find((p) => p.id === paymentId);
      if (!existing) return;

      const updatedPayment: Payment = {
        ...existing,
        id: paymentId,
        status: "cancelled",
        cancelledBy: currentUser.id,
        cancelledAt: new Date().toISOString(),
        cancellationReason: "Cancelled by user",
        updatedAt: new Date().toISOString(),
      };

      await updatePaymentInDatabase(trip.id, updatedPayment);

      const updatedPayments = (trip.payments || []).map((p) =>
        p.id === paymentId ? updatedPayment : p
      );
      const updatedTripObj = { ...trip, payments: updatedPayments };
      updateActiveTrip(updatedTripObj);
    } catch (err: any) {
      console.error("Failed to cancel payment:", err);
      showAlertToast(err?.message || "Failed to cancel payment. Please try again.");
    }
  };

  // 3. MEMBER HANDLERS
  const handleSaveMember = async (member: Member) => {
    if (!trip) return false;
    const perms = getTripPermissions(trip, currentUser, authUser?.id);
    const isEdit = trip.members.some((m) => m.id === member.id);

    if (!isEdit && !perms.canAddManualMember) {
      showAlertToast("Permission Denied: Only trip admins can add members manually.");
      return false;
    }

    if (isEdit) {
      const existing = trip.members.find((m) => m.id === member.id);
      if (existing && existing.role !== member.role && !perms.canChangeRole) {
        showAlertToast("Permission Denied: Only a Trip Admin can change member roles.");
        return false;
      }
    }

    try {
      let savedMember = member;
      if (isEdit) {
        savedMember = await updateMemberInDatabase(trip.id, member);
      } else {
        savedMember = await addMemberToDatabase(trip.id, member);
      }

      let updatedMembers: Member[];
      if (isEdit) {
        // Server may resolve a stale/colliding member id to the existing row id.
        const baseMembers =
          savedMember.id && savedMember.id !== member.id
            ? trip.members.filter((m) => m.id !== savedMember.id)
            : trip.members;
        updatedMembers = baseMembers.map((m) =>
          m.id === member.id ? { ...m, ...savedMember } : m
        );
      } else {
        const alreadyPresent = trip.members.some((m) => m.id === savedMember.id);
        updatedMembers = alreadyPresent
          ? trip.members.map((m) => (m.id === savedMember.id ? savedMember : m))
          : [...trip.members, savedMember];
      }

      const nextLinkedUserIds = Array.from(
        new Set(
          [
            ...(trip.memberUserIds || []),
            savedMember.userId,
          ].filter(Boolean) as string[]
        )
      );

      const updatedTripObj = {
        ...trip,
        members: updatedMembers,
        memberUserIds: nextLinkedUserIds,
      };
      updateActiveTrip(updatedTripObj);
      return true;
    } catch (err: any) {
      console.error("Failed to save member:", err);
      showAlertToast(err?.message || "Failed to save member. Please try again.");
      return false;
    }
  };

  const handleDeleteMember = async (memberId: string) => {
    if (!trip) return;
    const perms = getTripPermissions(trip, currentUser, authUser?.id);
    if (!perms.canRemoveMember(memberId)) {
      showAlertToast("Permission Denied: Only a Trip Admin can remove members.");
      return false;
    }

    const removedMember = trip.members.find((m) => m.id === memberId || m.userId === memberId);
    const removedUserId = removedMember?.userId || removedMember?.id || memberId;
    const updatedMembers = trip.members.filter((m) => m.id !== memberId);
    // Keep local authorization state consistent with the server: an
    // evicted member's id must not remain in memberUserIds or a later
    // trip snapshot would silently restore their access.
    const stillLinked = updatedMembers.some(
      (m) => m.userId === removedUserId || m.id === removedUserId
    );
    const updatedTripObj = {
      ...trip,
      members: updatedMembers,
      memberUserIds: stillLinked
        ? trip.memberUserIds
        : (trip.memberUserIds || []).filter((id) => id !== removedUserId),
    };

    try {
      await deleteMemberFromDatabase(trip.id, memberId);
      updateActiveTrip(updatedTripObj);
      return true;
    } catch (err: any) {
      console.error("Failed to delete member:", err);
      if (isMutationQueued("DELETE_MEMBER", trip.id, removedUserId)) {
        updateActiveTrip(updatedTripObj);
        showAlertToast("Removal saved offline — it will sync when you're back online.");
        return true;
      }
      showAlertToast(err?.message || "Failed to delete member. Please try again.");
      return false;
    }
  };

  // 4. TRIP LIFECYCLE HANDLERS
  const handleCreateTrip = async (newTripData: Trip) => {
    const activeUid = authUser?.id || "";
    const completeTrip: Trip = {
      ...newTripData,
      ownerId: newTripData.ownerId || activeUid,
      ownerName: newTripData.ownerName || authUser?.name || "Traveler",
      memberUserIds: Array.from(
        new Set([
          newTripData.ownerId || activeUid,
          ...(newTripData.memberUserIds || []),
          ...(newTripData.members || []).map((m) => m.userId || m.id),
        ].filter(Boolean))
      ),
    };

    try {
      await saveTripToDatabase(completeTrip);

      setTrips((prev) => [completeTrip, ...prev.filter((t) => t.id !== completeTrip.id)]);
      setActiveTripId(completeTrip.id);

      if (activeUid) {
        saveUserLocalState(activeUid, {
          trips: [completeTrip, ...trips.filter((t) => t.id !== completeTrip.id)],
          activeTripId: completeTrip.id,
        });
      }

      return true;
    } catch (err: any) {
      console.error("Failed to create trip:", err);
      showAlertToast(err?.message || "Failed to create trip. Please try again.");
      return false;
    }
  };

  const handleDeleteTrip = async (id: string) => {
    try {
      await deleteTripFromDatabase(id);
      const filtered = trips.filter((t) => t.id !== id);
      setTrips(filtered);
      if (activeTripId === id && filtered.length > 0) {
        setActiveTripId(filtered[0].id);
      }
    } catch (err: any) {
      console.error("Failed to delete trip:", err);
      showAlertToast(err?.message || "Failed to delete trip. Please try again.");
    }
  };

  const handleConfirmReset = (mode: "clean_scratch") => {
    const freshState = resetStorageState(mode, authUser || DEFAULT_AUTH_USER);
    setTrips(freshState.trips);
    setActiveTripId(freshState.activeTripId || freshState.trips[0]?.id || "");
  };

  // 5. COMMUNICATION & WHATSAPP HELPERS
  const buildWhatsAppStatementPayload = (member: Member): WhatsAppNotificationPayload | null => {
    if (!trip) return null;
    const ps = paidShare[member.id] || { paid: 0, share: 0 };
    const net = netBalances[member.id] || 0;
    const statusText =
      net > 0.01
        ? `*You are owed ${money(net, trip.currency)}* by the group.`
        : net < -0.01
        ? `*You owe ${money(Math.abs(net), trip.currency)}* to the group.`
        : `*All Settled Up!* No pending balance.`;

    const message =
      `🏖️ *${trip.title} Statement for ${member.name}*\n\n` +
      `• Total Spent by Group: ${money(totalTripSpent, trip.currency)}\n` +
      `• You Paid Upfront: ${money(ps.paid, trip.currency)}\n` +
      `• Your Fair Share: ${money(ps.share, trip.currency)}\n` +
      `• *Net Balance*: ${statusText}\n\n` +
      `Track full details on SplitTrip!`;

    const hasValidPhone = member.phone ? isValidWhatsAppPhone(member.phone) : false;
    const cleanPhone = hasValidPhone ? member.phone!.trim() : undefined;

    return {
      title: `Send Statement to ${member.name}`,
      messageText: message,
      targetPhone: cleanPhone,
      targetMemberIds: [member.id],
      eventType: "reminder",
    };
  };

  const buildWhatsAppReminderPayload = (
    debtor: Member,
    amount: number
  ): WhatsAppNotificationPayload | null => {
    if (!trip) return null;
    const hasValidPhone = debtor.phone ? isValidWhatsAppPhone(debtor.phone) : false;
    const cleanPhone = hasValidPhone ? debtor.phone!.trim() : undefined;
    const msg = `Hi ${debtor.name}, a friendly reminder regarding our *${trip.title}* trip expenses: you have an outstanding balance of *${money(amount, trip.currency)}*.`;
    return {
      title: `Send Reminder to ${debtor.name}`,
      messageText: msg,
      targetPhone: cleanPhone,
      targetMemberIds: [debtor.id],
      eventType: "reminder",
    };
  };

  return {
    handleSaveExpense,
    handleDeleteExpense,
    handleRecordPayment,
    handleConfirmPayment,
    handleRejectPayment,
    handleSaveMember,
    handleDeleteMember,
    handleCreateTrip,
    handleDeleteTrip,
    handleConfirmReset,
    buildWhatsAppStatementPayload,
    buildWhatsAppReminderPayload,
  };
}
