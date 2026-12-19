import React, { useState, useEffect } from "react";
import {
  ArrowRight,
  MapPin,
  Calendar,
  Users,
  CheckCircle2,
  AlertCircle,
  KeyRound,
  Loader2,
} from "lucide-react";
import { Trip, Member } from "../types";
import { C } from "../utils/constants";
import { ModalShell } from "./Atoms";
import { formatDate } from "../utils/calculations";
import { useAuth } from "../context/AuthContext";
import { getTripByInviteCode, joinTripByInviteCode } from "../utils/storage";

interface JoinTripModalProps {
  currentTrip?: Trip | null;
  initialCode?: string;
  onJoinTripSuccess: (joinedTrip: Trip) => void;
  onClose: () => void;
}

export function JoinTripModal({ currentTrip, initialCode = "", onJoinTripSuccess, onClose }: JoinTripModalProps) {
  const { currentUser: authUser } = useAuth();
  const [inviteCode, setInviteCode] = useState(initialCode);
  const [isValidating, setIsValidating] = useState(false);
  const [isJoining, setIsJoining] = useState(false);
  const [validatedTrip, setValidatedTrip] = useState<Partial<Trip> | null>(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  // Optional: Auto-validate if initialCode is provided
  useEffect(() => {
    if (initialCode) {
      handleValidateCode(initialCode);
    }
  }, [initialCode]);

  const extractCode = (raw: string): string => {
    let s = (raw || "").trim();
    if (s.includes("code=")) {
      const match = s.match(/code=([^&?#]+)/);
      if (match && match[1]) s = decodeURIComponent(match[1]);
    } else if (s.includes("tripId=")) {
      const match = s.match(/tripId=([^&?#]+)/);
      if (match && match[1]) s = decodeURIComponent(match[1]);
    } else if (s.startsWith("#join?")) {
      s = s.replace("#join?", "");
    }
    return s.trim().toUpperCase();
  };

  const handleValidateCode = async (codeToVerify?: string) => {
    const raw = codeToVerify || inviteCode;
    const code = extractCode(raw);
    if (code && code !== inviteCode) {
      setInviteCode(code);
    }
    setErrorMsg("");
    setValidatedTrip(null);

    if (!code) {
      setErrorMsg("Please enter your friend's invite code.");
      return;
    }

    setIsValidating(true);

    try {
      const res = await getTripByInviteCode(code);

      if (!res.success || !res.trip) {
        setErrorMsg(res.error || `Invite code '${code}' is invalid or expired. Check with the trip organizer.`);
        return;
      }

      const trip = res.trip;
      const currentUserId = authUser?.id;

      const isAlreadyMember =
        currentUserId &&
        (trip.members || []).some(
          (m) => m.id === currentUserId || m.userId === currentUserId
        );

      if (isAlreadyMember) {
        setErrorMsg(`You are already a member of "${trip.title}".`);
        return;
      }

      setValidatedTrip(trip);
    } catch (err: any) {
      console.error("Direct invite validation failed:", err);
      setErrorMsg(`Invite code '${code}' is invalid or could not be reached. Please check your network.`);
    } finally {
      setIsValidating(false);
    }
  };

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = extractCode(inviteCode);

    if (!validatedTrip || (!validatedTrip.title && !(validatedTrip as any).name)) {
      await handleValidateCode(code);
      return;
    }

    const currentUserId = authUser?.id;
    if (!currentUserId || !authUser) {
      setErrorMsg("Please log in or sign up before joining a trip.");
      return;
    }

    setIsJoining(true);
    setErrorMsg("");

    try {
      const result = await joinTripByInviteCode(code, authUser);

      if (!result.success || !result.trip) {
        setErrorMsg(result.error || "Failed to join trip. Please try again.");
        return;
      }

      setSuccessMsg(`Welcome aboard! You have joined "${result.trip.title}".`);
      setTimeout(() => {
        onJoinTripSuccess(result.trip!);
        onClose();
      }, 600);
    } catch (err: any) {
      console.error("Failed to join trip:", err);
      setErrorMsg(err.message || "Failed to join trip. Please try again.");
    } finally {
      setIsJoining(false);
    }
  };

  return (
    <ModalShell
      title="Join a Trip"
      subtitle="Enter your friend's invite code to join their travel group"
      onClose={onClose}
      width={480}
    >
      <form onSubmit={handleJoinSubmit} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        {/* User Badge */}
        {authUser && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              background: C.paperDark,
              border: `1px solid ${C.line}`,
              borderRadius: 10,
              padding: "8px 12px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <div
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: "50%",
                  backgroundColor: authUser.avatarColor || "#1F6259",
                  color: C.tealContrastText,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: 12,
                  fontWeight: 800,
                }}
              >
                {authUser.name.slice(0, 1).toUpperCase()}
              </div>
              <div>
                <div style={{ fontSize: 13, fontWeight: 700, color: C.ink }}>{authUser.name}</div>
                <div style={{ fontSize: 11, color: C.inkSoft }}>Joining as authenticated traveler</div>
              </div>
            </div>
            <span
              style={{
                fontSize: 10.5,
                fontWeight: 800,
                color: C.teal,
                background: C.tealSoft,
                padding: "2px 8px",
                borderRadius: 6,
              }}
            >
              Active
            </span>
          </div>
        )}

        {/* Invite Code Input Field */}
        <div>
          <label
            htmlFor="input-trip-invite-code"
            style={{
              display: "block",
              fontSize: 12.5,
              fontWeight: 800,
              color: C.ink,
              marginBottom: 6,
            }}
          >
            Friend's Invite Code
          </label>
          <div style={{ display: "flex", gap: 8 }}>
            <div style={{ position: "relative", flex: 1 }}>
              <KeyRound
                size={16}
                color={C.inkSoft}
                style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)" }}
              />
              <input
                id="input-trip-invite-code"
                type="text"
                value={inviteCode}
                onChange={(e) => {
                  setInviteCode(e.target.value.toUpperCase());
                  setErrorMsg("");
                  setValidatedTrip(null);
                }}
                placeholder="e.g. 6 to 10-character code"
                autoFocus
                style={{
                  width: "100%",
                  padding: "10px 12px 10px 38px",
                  borderRadius: 10,
                  border: `1.5px solid ${errorMsg ? C.rust : C.line}`,
                  background: C.card,
                  color: C.ink,
                  fontSize: 14,
                  fontWeight: 700,
                  letterSpacing: "0.05em",
                  textTransform: "uppercase",
                  outline: "none",
                  boxSizing: "border-box",
                }}
              />
            </div>
            <button
              id="btn-verify-invite-code"
              type="button"
              onClick={() => handleValidateCode()}
              disabled={isValidating || !inviteCode.trim()}
              style={{
                padding: "10px 16px",
                borderRadius: 10,
                border: "none",
                background: C.paperDark,
                color: C.ink,
                fontSize: 13,
                fontWeight: 700,
                cursor: isValidating || !inviteCode.trim() ? "not-allowed" : "pointer",
                display: "flex",
                alignItems: "center",
                gap: 6,
                borderWidth: 1,
                borderStyle: "solid",
                borderColor: C.line,
              }}
            >
              {isValidating ? <Loader2 size={15} className="animate-spin" /> : "Verify"}
            </button>
          </div>
        </div>

        {/* Error Alert */}
        {errorMsg && (
          <div
            style={{
              background: C.rustSoft,
              border: `1px solid ${C.rust}`,
              color: C.rust,
              borderRadius: 10,
              padding: "10px 12px",
              fontSize: 12.5,
              display: "flex",
              alignItems: "flex-start",
              gap: 8,
            }}
          >
            <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Success Alert */}
        {successMsg && (
          <div
            style={{
              background: C.tealSoft,
              border: `1px solid ${C.teal}`,
              color: C.teal,
              borderRadius: 10,
              padding: "10px 12px",
              fontSize: 12.5,
              display: "flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            <CheckCircle2 size={16} style={{ flexShrink: 0 }} />
            <span>{successMsg}</span>
          </div>
        )}

        {/* Validated Trip Preview Card */}
        {validatedTrip && (
          <div
            style={{
              background: C.tealSoft,
              border: `1.5px solid ${C.teal}`,
              borderRadius: 12,
              padding: "12px 14px",
              display: "flex",
              flexDirection: "column",
              gap: 6,
              animation: "fadeIn 0.2s ease-out",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <CheckCircle2 size={16} color={C.teal} />
                <h4
                  style={{
                    margin: 0,
                    fontFamily: "'Fraunces', serif",
                    fontSize: 16,
                    color: C.ink,
                  }}
                >
                  {validatedTrip.title}
                </h4>
              </div>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 800,
                  background: C.teal,
                  color: C.tealContrastText,
                  padding: "2px 8px",
                  borderRadius: 6,
                }}
              >
                {validatedTrip.currency || "INR"}
              </span>
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                fontSize: 12,
                color: C.inkSoft,
                marginTop: 2,
              }}
            >
              {validatedTrip.location && (
                <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <MapPin size={12} color={C.rust} />
                  {validatedTrip.location}
                </span>
              )}
              {validatedTrip.startDate && validatedTrip.endDate && (
                <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <Calendar size={12} color={C.teal} />
                  {formatDate(validatedTrip.startDate)} - {formatDate(validatedTrip.endDate)}
                </span>
              )}
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: 11.5,
                color: C.inkSoft,
                borderTop: `1px dashed ${C.line}`,
                paddingTop: 6,
                marginTop: 4,
              }}
            >
              <Users size={12} />
              <span>
                {(validatedTrip as any).memberCount ?? (validatedTrip.members ? validatedTrip.members.length : 1)} members
                currently on this trip
              </span>
            </div>
          </div>
        )}

        {/* Actions */}
        <div style={{ display: "flex", gap: 10, marginTop: 4 }}>
          <button
            id="btn-cancel-join"
            type="button"
            onClick={onClose}
            style={{
              flex: 1,
              padding: "12px",
              borderRadius: 10,
              border: `1px solid ${C.line}`,
              background: C.card,
              color: C.ink,
              fontSize: 13.5,
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            Cancel
          </button>
          <button
            id="btn-confirm-join-trip"
            type="submit"
            disabled={isJoining || isValidating}
            style={{
              flex: 2,
              padding: "12px",
              borderRadius: 10,
              border: "none",
              background: C.teal,
              color: C.tealContrastText,
              fontSize: 13.5,
              fontWeight: 800,
              cursor: isJoining || isValidating ? "not-allowed" : "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              boxShadow: "0 1px 2px rgba(42, 36, 29, 0.14)",
            }}
          >
            {isJoining ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                Joining Trip...
              </>
            ) : validatedTrip ? (
              <>
                <CheckCircle2 size={16} />
                Continue / Join Trip
              </>
            ) : (
              <>
                <ArrowRight size={16} />
                Verify & Join Trip
              </>
            )}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}
