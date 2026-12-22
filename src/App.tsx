import React, { useState } from "react";
import {
  ArrowLeft,
  ChevronDown,
  MoreVertical,
  Compass,
  Plus,
} from "lucide-react";
import {
  Member,
  Expense,
  NavTab,
  WhatsAppNotificationPayload,
} from "./types";
import { useAuth } from "./context/AuthContext";
import { useNotifications } from "./context/NotificationContext";
import { useTripData } from "./hooks/useTripData";
import { useTripActions } from "./hooks/useTripActions";
import { getTripPermissions } from "./utils/permissions";
import { loadSavedNavState, saveNavState } from "./utils/navPersistence";
import { setSentryTripTag } from "./utils/sentry";

// Views (Initial & Core)
import { TripsHomeView } from "./components/TripsHomeView";
import { HomeDashboardView } from "./components/HomeDashboardView";
import { ExpensesListView } from "./components/ExpensesListView";
import { BalanceView } from "./components/BalanceView";
import { LoginPage } from "./components/LoginPage";

// Shell & Navigation Components
import { Avatar } from "./components/Atoms";
import { BottomNavigation } from "./components/BottomNavigation";
import { NotificationBell } from "./components/NotificationBell";
import { NotificationToastContainer } from "./components/NotificationToastContainer";
import { OfflineSyncBanner } from "./components/OfflineSyncBanner";

// Lazy-loaded Views (Auxiliary tabs)
const PeopleView = React.lazy(() =>
  import("./components/PeopleView").then((m) => ({ default: m.PeopleView }))
);
const ActivityLogView = React.lazy(() =>
  import("./components/ActivityLogView").then((m) => ({ default: m.ActivityLogView }))
);

// Lazy-loaded Modals (Loaded strictly on-demand)
const ExpenseFormModal = React.lazy(() =>
  import("./components/ExpenseFormModal").then((m) => ({ default: m.ExpenseFormModal }))
);
const SettleUpModal = React.lazy(() =>
  import("./components/SettleUpModal").then((m) => ({ default: m.SettleUpModal }))
);
const MemberManagementModal = React.lazy(() =>
  import("./components/MemberManagementModal").then((m) => ({ default: m.MemberManagementModal }))
);
const InviteMembersModal = React.lazy(() =>
  import("./components/InviteMembersModal").then((m) => ({ default: m.InviteMembersModal }))
);
const ResetTripModal = React.lazy(() =>
  import("./components/ResetTripModal").then((m) => ({ default: m.ResetTripModal }))
);
const TripsHubModal = React.lazy(() =>
  import("./components/TripsHubModal").then((m) => ({ default: m.TripsHubModal }))
);
const ShareExportModal = React.lazy(() =>
  import("./components/ShareExportModal").then((m) => ({ default: m.ShareExportModal }))
);
const TripMoreMenuModal = React.lazy(() =>
  import("./components/TripMoreMenuModal").then((m) => ({ default: m.TripMoreMenuModal }))
);
const UserProfileModal = React.lazy(() =>
  import("./components/UserProfileModal").then((m) => ({ default: m.UserProfileModal }))
);
const NotificationCenterModal = React.lazy(() =>
  import("./components/NotificationCenterModal").then((m) => ({ default: m.NotificationCenterModal }))
);
const WhatsAppNotificationModal = React.lazy(() =>
  import("./components/WhatsAppNotificationModal").then((m) => ({ default: m.WhatsAppNotificationModal }))
);
const JoinTripModal = React.lazy(() =>
  import("./components/JoinTripModal").then((m) => ({ default: m.JoinTripModal }))
);
const ResetPasswordModal = React.lazy(() =>
  import("./components/ResetPasswordModal").then((m) => ({ default: m.ResetPasswordModal }))
);
const SystemHealthModal = React.lazy(() =>
  import("./components/SystemHealthModal").then((m) => ({ default: m.SystemHealthModal }))
);

export default function App() {
  const {
    currentUser: authUser,
    logout,
  } = useAuth();
  const { notify } = useNotifications();

  // 1. Data Layer Hook
  const {
    isHydrated,
    setIsHydrated,
    trips,
    setTrips,
    activeTripId,
    setActiveTripId,
    userTrips,
    trip,
    currentUser,
    updateActiveTrip,
    activeExpenses,
    totalTripSpent,
    paidShare,
    netBalances,
    simplifiedDebts,
    userStats,
    memberStatsObj,
    initialJoinCode,
    setInitialJoinCode,
    autoOpenJoinModal,
    setAutoOpenJoinModal,
  } = useTripData({ authUser, onNotify: notify });

  // 2. Action Layer Hook
  const {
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
  } = useTripActions({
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
  });

  // 3. UI Presentation States
  const [isInsideTrip, setIsInsideTrip] = useState(false);
  const [activeTab, setActiveTab] = useState<NavTab>("home");

  // Persist "inside trip + tab" per user so any reload (SW update, browser
  // tab discard, crash) returns the user where they were instead of the
  // Trips hub. Restore runs once per user+trip, then every change is saved.
  const navRestoreKeyRef = React.useRef("");
  React.useEffect(() => {
    const navUserId = authUser?.id || "";
    if (!navUserId || !trip || typeof window === "undefined") return;

    const restoreKey = `${navUserId}:${trip.id}`;
    if (navRestoreKeyRef.current !== restoreKey) {
      navRestoreKeyRef.current = restoreKey;
      const saved = loadSavedNavState(window.localStorage, navUserId);
      if (saved?.inside && saved.tripId === trip.id) {
        setIsInsideTrip(true);
        setActiveTab(saved.tab);
        return;
      }
    }

    saveNavState(window.localStorage, navUserId, {
      tripId: trip.id,
      inside: isInsideTrip,
      tab: activeTab,
    });
  }, [authUser?.id, trip?.id, isInsideTrip, activeTab]);
  const isAdmin = Boolean(
    authUser?.email && authUser.email.toLowerCase() === "ayanroy525@gmail.com"
  );
  const permissions = React.useMemo(
    () => getTripPermissions(trip, currentUser, authUser?.id),
    [trip, currentUser, authUser?.id]
  );
  const [isExpenseModalOpen, setIsExpenseModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [isSettleModalOpen, setIsSettleModalOpen] = useState(false);
  const [settlePreselect, setSettlePreselect] = useState<{ debtorId?: string; creditorId?: string; amount?: number }>({});
  const [isInviteModalOpen, setIsInviteModalOpen] = useState(false);
  const [isMembersModalOpen, setIsMembersModalOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<Member | null>(null);
  const [isResetModalOpen, setIsResetModalOpen] = useState(false);
  const [isTripsHubModalOpen, setIsTripsHubModalOpen] = useState(false);
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [isUserProfileOpen, setIsUserProfileOpen] = useState(false);
  const [isWhatsAppModalOpen, setIsWhatsAppModalOpen] = useState(false);
  const [whatsAppPayload, setWhatsAppPayload] = useState<WhatsAppNotificationPayload | null>(null);
  const [isJoinTripModalOpen, setIsJoinTripModalOpen] = useState(false);
  const [isHealthModalOpen, setIsHealthModalOpen] = useState(false);

  // Sync autoOpenJoinModal from deep-link routing
  React.useEffect(() => {
    if (autoOpenJoinModal) {
      setIsJoinTripModalOpen(true);
      setAutoOpenJoinModal(false);
    }
  }, [autoOpenJoinModal, setAutoOpenJoinModal]);

  // Tag Sentry errors with the current trip id
  React.useEffect(() => {
    setSentryTripTag(activeTripId || trip?.id || null);
  }, [activeTripId, trip?.id]);

  // Modal open helper with preselection
  const handleOpenSettleModalWithParams = (debtorId?: string, creditorId?: string, amount?: number) => {
    setSettlePreselect({ debtorId, creditorId, amount });
    setIsSettleModalOpen(true);
  };

  // WhatsApp statement trigger
  const handleSendWhatsAppStatement = (member: Member) => {
    const payload = buildWhatsAppStatementPayload(member);
    if (payload) {
      setWhatsAppPayload(payload);
      setIsWhatsAppModalOpen(true);
    }
  };

  // Enter a particular trip from the Home trips list
  const handleEnterTrip = (tripId: string) => {
    setActiveTripId(tripId);
    setActiveTab("home");
    setIsInsideTrip(true);
  };

  // Step-by-step Back navigation: sub-tab -> Trip Overview -> Home (All Trips)
  const handleGoBack = () => {
    if (activeTab !== "home") {
      setActiveTab("home");
    } else {
      setIsInsideTrip(false);
    }
  };

  // WhatsApp reminder trigger
  const handleSendWhatsAppReminder = (debtor: Member, amt: number) => {
    const payload = buildWhatsAppReminderPayload(debtor, amt);
    if (payload) {
      setWhatsAppPayload(payload);
      setIsWhatsAppModalOpen(true);
    }
  };

  // 4. Loading State
  if (!isHydrated) {
    return (
      <div className="min-h-screen bg-[var(--c-paper,#F6F1E6)] text-[var(--c-ink,#2A241D)] flex flex-col items-center justify-center p-6 text-center">
        <div className="w-14 h-14 rounded-2xl bg-[var(--c-teal,#1F6259)] text-[var(--c-teal-contrast-text,#FFFDF8)] flex items-center justify-center shadow-lg animate-pulse mb-4">
          <Compass size={28} />
        </div>
        <div className="text-base font-bold">Trip Expense Splitter</div>
        <div className="text-xs text-[var(--c-inkSoft,#776C5C)] mt-1">Loading saved trip state...</div>
        <button
          type="button"
          onClick={() => setIsHydrated(true)}
          className="mt-4 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[var(--c-paperDark,#EFE8DA)] border border-[var(--c-line,#E3D9C8)] hover:border-[var(--c-teal)] text-[var(--c-teal)] transition-colors cursor-pointer"
        >
          Open App Now &rarr;
        </button>
      </div>
    );
  }

  // 5. Auth Gate
  if (!authUser) {
    return <LoginPage />;
  }

  const showTripDetail = Boolean(isInsideTrip && trip);

  const currentSectionLabel =
    activeTab === "expenses"
      ? "Expenses"
      : activeTab === "settlement" || activeTab === "balances" || activeTab === "settlements" || activeTab === "analytics"
      ? "Balance & Insights"
      : activeTab === "people" || activeTab === "members"
      ? "People"
      : activeTab === "activity"
      ? "Activity"
      : "Trip Overview";

  const displayName = showTripDetail ? currentUser.name : authUser.name;
  const displayAvatarColor = showTripDetail
    ? currentUser.avatarColor || "#0F766E"
    : authUser.avatarColor || "#0F766E";
  const displayAvatarUrl = showTripDetail
    ? currentUser.avatarUrl || authUser.avatarUrl
    : authUser.avatarUrl;

  // 6. Main Application Shell (Home = All Trips List; Inside Trip = Trip Details + Back Button)
  return (
    <div
      className={`min-h-screen bg-[var(--c-paper)] text-[var(--c-ink)] ${
        showTripDetail ? "pb-28 md:pb-12" : "pb-12"
      }`}
    >
      <OfflineSyncBanner />
      {/* Top App Bar */}
      <header
        className="sticky top-0 z-30 w-full shrink-0 backdrop-blur-xl border-b border-[var(--c-line)]"
        style={{
          backgroundColor: "var(--c-glass-header)",
        }}
      >
        <div className="max-w-4xl mx-auto px-3.5 sm:px-6 h-14 sm:h-15 flex items-center justify-between gap-2 sm:gap-3">
          {/* Left: Back Button (when inside a trip) OR Brand Logo (when on Home trips list) */}
          <div className="flex items-center gap-2.5 min-w-0 flex-1 overflow-hidden">
            {showTripDetail && trip ? (
              <>
                <button
                  id="btn-header-back"
                  type="button"
                  onClick={handleGoBack}
                  aria-label={activeTab !== "home" ? "Back to trip overview" : "Back to all trips"}
                  title={activeTab !== "home" ? "Back to Trip Overview" : "Back to All Trips"}
                  className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border border-[var(--c-line)] bg-[var(--c-card)] text-[var(--c-ink)] transition-colors cursor-pointer hover:border-[var(--c-teal)] active:scale-95"
                >
                  <ArrowLeft size={18} strokeWidth={2.25} />
                </button>

                <div className="min-w-0 flex flex-col justify-center flex-1 overflow-hidden">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      id="header-trip-title"
                      className="text-[15px] font-bold tracking-tight truncate min-w-0 text-[var(--c-ink)]"
                    >
                      {trip.title}
                    </span>

                    <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold uppercase shrink-0 font-mono-tabular leading-none bg-[var(--c-paperDark)] text-[var(--c-inkSoft)]">
                      {trip.currency || "INR"}
                    </span>
                  </div>

                  <div className="text-[11px] font-medium truncate text-[var(--c-inkSoft)]">
                    {currentSectionLabel}
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 overflow-hidden border border-[var(--c-line)]">
                  <img
                    src="/assets/brand/tripsplit-logo-icon.jpg"
                    alt="TripSplit Logo"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>

                <div className="min-w-0 flex flex-col justify-center flex-1 overflow-hidden">
                  <span className="text-[15px] font-bold tracking-tight truncate text-[var(--c-ink)]">
                    TripSplit
                  </span>
                </div>
              </>
            )}
          </div>

          {/* Right: User Profile + Notification Bell + More Menu Dots */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              id="btn-user-profile-menu"
              type="button"
              onClick={() => setIsUserProfileOpen(true)}
              className="h-9 flex items-center gap-1.5 rounded-xl px-2 sm:px-2.5 border border-[var(--c-line)] bg-[var(--c-card)] transition-colors cursor-pointer hover:border-[var(--c-teal)] shrink-0"
              title={`Logged in as ${displayName}. Click to view profile.`}
            >
              <Avatar
                name={displayName}
                avatarColor={displayAvatarColor}
                avatarUrl={displayAvatarUrl}
                size={22}
              />
              <span className="hidden sm:inline text-xs font-semibold max-w-[100px] truncate text-[var(--c-ink)]">
                {displayName}
              </span>
              <ChevronDown size={12} className="text-[var(--c-inkSoft)]" />
            </button>

            {trip && <NotificationBell onClick={() => setIsNotificationsOpen(true)} />}

            <button
              id="btn-open-trip-more-menu"
              type="button"
              onClick={() => setIsMoreMenuOpen(true)}
              className="w-9 h-9 rounded-xl flex items-center justify-center border border-[var(--c-line)] bg-[var(--c-card)] text-[var(--c-ink)] transition-colors cursor-pointer hover:border-[var(--c-teal)] shrink-0"
              title="More options & settings"
            >
              <MoreVertical size={15} />
            </button>
          </div>
        </div>

        {/* Desktop Navigation Tabs (only when inside a specific trip) */}
        {showTripDetail && trip && (
          <nav className="hidden md:flex items-center gap-1 border-t border-[var(--c-lineSoft)] px-6 py-1.5 text-xs font-semibold max-w-4xl mx-auto overflow-x-auto no-scrollbar">
            {[
              { id: "home", label: "Overview" },
              { id: "expenses", label: `Expenses (${activeExpenses.length})` },
              { id: "settlement", label: `Balance ${simplifiedDebts.length > 0 ? `(${simplifiedDebts.length})` : ""}` },
              { id: "people", label: `People (${trip.members.length})` },
              { id: "activity", label: "Activity" },
            ].map((tab) => {
              const isActive =
                activeTab === tab.id ||
                (tab.id === "settlement" &&
                  (activeTab === "balances" || activeTab === "settlements" || activeTab === "analytics")) ||
                (tab.id === "people" && activeTab === "members");
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id as NavTab)}
                  className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    isActive
                      ? "bg-[var(--c-paperDark)] text-[var(--c-ink)] font-bold"
                      : "text-[var(--c-inkSoft)] hover:text-[var(--c-ink)]"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>
        )}
      </header>

      {/* Main Content Area */}
      <main className="max-w-md md:max-w-3xl lg:max-w-4xl mx-auto px-3.5 sm:px-6 pt-4 flex flex-col gap-4">
        {!showTripDetail || !trip ? (
          <TripsHomeView
            authUser={authUser}
            trips={userTrips}
            onEnterTrip={handleEnterTrip}
            onCreateTrip={handleCreateTrip}
            onDeleteTrip={async (id) => {
              await handleDeleteTrip(id);
              if (activeTripId === id) {
                setIsInsideTrip(false);
              }
            }}
            onOpenJoinModal={() => setIsJoinTripModalOpen(true)}
          />
        ) : (
          <>
            {activeTab === "home" && (
              <HomeDashboardView
                trip={trip}
                currentUser={currentUser}
                currentUserId={currentUser.id}
                totalTripSpent={totalTripSpent}
                userStats={userStats}
                simplifiedDebts={simplifiedDebts}
                onOpenAddExpense={() => {
                  setEditingExpense(null);
                  setIsExpenseModalOpen(true);
                }}
                onOpenSettleModal={() => handleOpenSettleModalWithParams()}
                onNavigateToExpenses={() => setActiveTab("expenses")}
                onNavigateToSettlement={() => setActiveTab("settlement")}
              />
            )}

            {activeTab === "expenses" && (
              <ExpensesListView
                expenses={trip.expenses}
                members={trip.members}
                currentUserId={currentUser.id}
                currency={trip.currency}
                trip={trip}
                currentUser={currentUser}
                onOpenAddExpense={() => {
                  setEditingExpense(null);
                  setIsExpenseModalOpen(true);
                }}
                onEditExpense={(exp) => {
                  setEditingExpense(exp);
                  setIsExpenseModalOpen(true);
                }}
                onDeleteExpense={handleDeleteExpense}
              />
            )}

            {(activeTab === "settlement" ||
              activeTab === "balances" ||
              activeTab === "settlements" ||
              activeTab === "analytics") && (
              <BalanceView
                trip={trip}
                currentUser={currentUser}
                currentUserId={currentUser.id}
                userStats={userStats}
                netBalances={netBalances}
                simplifiedDebts={simplifiedDebts}
                paidShare={paidShare}
                initialTab={activeTab === "analytics" ? "insights" : "smart"}
                onOpenSettleModal={handleOpenSettleModalWithParams}
                onConfirmPayment={handleConfirmPayment}
                onRejectPayment={handleRejectPayment}
                onSendWhatsAppReminder={handleSendWhatsAppReminder}
              />
            )}

            <React.Suspense
              fallback={
                <div className="py-16 flex flex-col items-center justify-center text-[var(--c-inkSoft,#776C5C)]">
                  <div className="w-8 h-8 rounded-full border-2 border-[var(--c-teal,#1F6259)] border-t-transparent animate-spin mb-3" />
                  <span className="text-xs font-semibold">Loading section...</span>
                </div>
              }
            >
              {(activeTab === "people" || activeTab === "members") && (
                <PeopleView
                  trip={trip}
                  currentUser={currentUser}
                  currentUserId={currentUser.id}
                  memberStats={memberStatsObj}
                  onOpenInviteModal={() => setIsInviteModalOpen(true)}
                  onOpenEditMember={(m) => {
                    setEditingMember(m);
                    setIsMembersModalOpen(true);
                  }}
                  onSendWhatsAppStatement={handleSendWhatsAppStatement}
                />
              )}

              {activeTab === "activity" && (
                <ActivityLogView
                  activities={trip.activities || []}
                  members={trip.members || []}
                />
              )}
            </React.Suspense>
          </>
        )}
      </main>

      {/* Bottom Navigation Bar (only visible inside a trip) */}
      {showTripDetail && trip && (
        <BottomNavigation
          activeTab={activeTab}
          onTabChange={(t) => setActiveTab(t)}
          onOpenAddExpense={() => {
            setEditingExpense(null);
            setIsExpenseModalOpen(true);
          }}
          pendingSettlementsCount={simplifiedDebts.length}
          expensesCount={activeExpenses.length}
          canAddExpense={permissions.canAddExpense}
        />
      )}

      {/* Floating Action Button for Desktop/Tablet (only visible inside a trip) */}
      {showTripDetail && trip && permissions.canAddExpense && (
        <button
          id="btn-desktop-floating-add-expense"
          type="button"
          onClick={() => {
            setEditingExpense(null);
            setIsExpenseModalOpen(true);
          }}
          className="hidden md:flex fixed bottom-8 right-8 z-40 text-[var(--c-teal-contrast-text,#FFFDF8)] px-5 py-3.5 rounded-2xl shadow-xl items-center gap-2.5 font-extrabold text-sm hover:scale-105 active:scale-95 transition-all cursor-pointer border border-[var(--c-line)]"
          style={{
            background: "var(--c-teal, #1F6259)",
            boxShadow: "0 12px 28px -6px rgba(31, 98, 89, 0.35)",
          }}
          title="Add new expense"
        >
          <Plus size={24} strokeWidth={3} />
          <span>Add Expense</span>
        </button>
      )}

      {/* Modal Dialogs (Dynamically loaded on demand) */}
      <React.Suspense fallback={null}>
        {isExpenseModalOpen && trip && (
          <ExpenseFormModal
            members={trip.members}
            initialExpense={editingExpense}
            currentUserId={currentUser.id}
            onSave={async (exp) => {
              const success = await handleSaveExpense(exp);
              if (success) {
                setIsExpenseModalOpen(false);
                setEditingExpense(null);
              }
              return success;
            }}
            onClose={() => {
              setIsExpenseModalOpen(false);
              setEditingExpense(null);
            }}
          />
        )}

        {isSettleModalOpen && trip && (
          <SettleUpModal
            tripId={trip.id}
            members={trip.members}
            simplifiedDebts={simplifiedDebts}
            payments={trip.payments || []}
            tripTitle={trip.title}
            currentUserId={currentUser.id}
            preselect={settlePreselect}
            onRecordPayment={async (p) => {
              const success = await handleRecordPayment(p);
              if (success) {
                setIsSettleModalOpen(false);
                setSettlePreselect({});
              }
              return success;
            }}
            onUpdatePaymentStatus={(id, status) => {
              if (status === "confirmed" || status === "PAID") handleConfirmPayment(id);
              else handleRejectPayment(id);
            }}
            onDeletePayment={handleRejectPayment}
            onClose={() => {
              setIsSettleModalOpen(false);
              setSettlePreselect({});
            }}
          />
        )}

        {isInviteModalOpen && trip && (
          <InviteMembersModal
            trip={trip}
            currentUserName={currentUser.name}
            currentUser={currentUser}
            onUpdateTrip={updateActiveTrip}
            onOpenSelfRegister={() => {
              setIsInviteModalOpen(false);
              if (trip.inviteCode) setInitialJoinCode(trip.inviteCode);
              setIsJoinTripModalOpen(true);
            }}
            onClose={() => setIsInviteModalOpen(false)}
          />
        )}

        {isMembersModalOpen && trip && (
          <MemberManagementModal
            members={trip.members}
            currentUserId={currentUser.id}
            balances={paidShare}
            ownerId={trip.ownerId}
            initialMemberId={editingMember?.id}
            onAddMember={async (m) => {
              const success = await handleSaveMember(m);
              if (success) {
                setIsMembersModalOpen(false);
                setEditingMember(null);
              }
              return success;
            }}
            onUpdateMember={async (m) => {
              const success = await handleSaveMember(m);
              if (success) {
                setIsMembersModalOpen(false);
                setEditingMember(null);
              }
              return success;
            }}
            onRemoveMember={async (mId) => {
              const success = await handleDeleteMember(mId);
              if (success) {
                setIsMembersModalOpen(false);
                setEditingMember(null);
              }
              return success;
            }}
            onOpenInvite={() => {
              setIsMembersModalOpen(false);
              setIsInviteModalOpen(true);
            }}
            onClose={() => {
              setIsMembersModalOpen(false);
              setEditingMember(null);
            }}
          />
        )}

        {isResetModalOpen && (
          <ResetTripModal
            onConfirmReset={(mode) => {
              handleConfirmReset(mode);
              setIsResetModalOpen(false);
              setActiveTab("home");
            }}
            onClose={() => setIsResetModalOpen(false)}
          />
        )}

        {isTripsHubModalOpen && (
          <TripsHubModal
            trips={userTrips}
            activeTripId={activeTripId}
            onSelectTrip={(id) => {
              handleEnterTrip(id);
              setIsTripsHubModalOpen(false);
            }}
            onCreateTrip={async (newTrip) => {
              const ok = await handleCreateTrip(newTrip);
              if (!ok) return false;
              setIsInsideTrip(true);
              setActiveTab("home");
              setIsTripsHubModalOpen(false);
              return true;
            }}
            onDeleteTrip={handleDeleteTrip}
            onOpenJoinModal={() => {
              setIsTripsHubModalOpen(false);
              setIsJoinTripModalOpen(true);
            }}
            onClose={() => setIsTripsHubModalOpen(false)}
          />
        )}

        {isShareModalOpen && trip && (
          <ShareExportModal
            trip={trip}
            simplifiedDebts={simplifiedDebts}
            paidShare={paidShare}
            netBalances={netBalances}
            onClose={() => setIsShareModalOpen(false)}
          />
        )}

        {isMoreMenuOpen && (
          <TripMoreMenuModal
            isOpen={isMoreMenuOpen}
            onClose={() => setIsMoreMenuOpen(false)}
            trip={trip}
            authUser={authUser}
            onOpenAddExpense={() => {
              setIsMoreMenuOpen(false);
              if (trip) {
                setEditingExpense(null);
                setIsExpenseModalOpen(true);
              }
            }}
            onOpenProfile={() => {
              setIsMoreMenuOpen(false);
              setIsUserProfileOpen(true);
            }}
            onOpenWhatsAppAlerts={() => {
              setIsMoreMenuOpen(false);
              if (trip) handleSendWhatsAppStatement(currentUser);
            }}
            onOpenInviteModal={() => {
              setIsMoreMenuOpen(false);
              if (trip) setIsInviteModalOpen(true);
            }}
            onOpenMembersModal={() => {
              setIsMoreMenuOpen(false);
              if (trip) setIsMembersModalOpen(true);
            }}
            onOpenShareModal={() => {
              setIsMoreMenuOpen(false);
              if (trip) setIsShareModalOpen(true);
            }}
            onOpenNotificationsModal={() => {
              setIsMoreMenuOpen(false);
              if (trip) setIsNotificationsOpen(true);
            }}
            onOpenTripsHub={() => {
              setIsMoreMenuOpen(false);
              setIsInsideTrip(false);
            }}
            onOpenHealthModal={
              isAdmin
                ? () => {
                    setIsMoreMenuOpen(false);
                    setIsHealthModalOpen(true);
                  }
                : undefined
            }
            onNavigateToAnalytics={
              trip
                ? () => {
                    setIsMoreMenuOpen(false);
                    setIsInsideTrip(true);
                    setActiveTab("analytics");
                  }
                : undefined
            }
            onNavigateToActivity={
              trip
                ? () => {
                    setIsMoreMenuOpen(false);
                    setIsInsideTrip(true);
                    setActiveTab("activity");
                  }
                : undefined
            }
          />
        )}

        {isUserProfileOpen && (
          <UserProfileModal
            isOpen={isUserProfileOpen}
            onClose={() => setIsUserProfileOpen(false)}
            onOpenAuthPage={() => setIsUserProfileOpen(false)}
          />
        )}

        {isNotificationsOpen && trip && (
          <NotificationCenterModal
            isOpen={isNotificationsOpen}
            onClose={() => setIsNotificationsOpen(false)}
            trip={trip}
            currentUserId={currentUser.id}
            onNavigateTab={(t) => {
              if (
                t === "expenses" ||
                t === "settlement" ||
                t === "analytics" ||
                t === "people" ||
                t === "home"
              ) {
                setIsInsideTrip(true);
                setActiveTab(t);
              }
            }}
          />
        )}

        {isWhatsAppModalOpen && whatsAppPayload && trip && (
          <WhatsAppNotificationModal
            payload={whatsAppPayload}
            members={trip.members}
            onClose={() => {
              setIsWhatsAppModalOpen(false);
              setWhatsAppPayload(null);
            }}
          />
        )}

        {isJoinTripModalOpen && (
          <JoinTripModal
            currentTrip={null}
            initialCode={initialJoinCode}
            onClose={() => setIsJoinTripModalOpen(false)}
            onJoinTripSuccess={(joinedTrip) => {
              if (!trips.find((t) => t.id === joinedTrip.id)) {
                setTrips((prev) => [joinedTrip, ...prev]);
              } else {
                setTrips((prev) => prev.map((t) => (t.id === joinedTrip.id ? joinedTrip : t)));
              }
              handleEnterTrip(joinedTrip.id);
              setIsJoinTripModalOpen(false);
            }}
          />
        )}

        <ResetPasswordModal />

        <NotificationToastContainer
          onNavigateTab={(tab) => {
            setIsInsideTrip(true);
            setActiveTab(tab);
          }}
        />

        {isAdmin && isHealthModalOpen && (
          <SystemHealthModal
            isOpen={isHealthModalOpen}
            onClose={() => setIsHealthModalOpen(false)}
          />
        )}
      </React.Suspense>
    </div>
  );
}
