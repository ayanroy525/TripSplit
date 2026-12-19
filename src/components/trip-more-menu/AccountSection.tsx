import React from "react";
import { ChevronRight, LogOut } from "lucide-react";
import { UserAccount } from "../../types";
import { Avatar } from "../Atoms";

interface AccountSectionProps {
  authUser: UserAccount | null;
  onOpenProfile: () => void;
  onLogout: () => void;
  onClose: () => void;
}

export function AccountSection({
  authUser,
  onOpenProfile,
  onLogout,
  onClose,
}: AccountSectionProps) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <span
        style={{
          fontSize: 11,
          fontWeight: 800,
          textTransform: "uppercase",
          letterSpacing: "0.06em",
          color: "var(--c-inkSoft, #776C5C)",
          paddingLeft: 4,
        }}
      >
        Your Account
      </span>

      <div
        style={{
          background: "var(--c-card, #FFFDF8)",
          border: "1px solid var(--c-line, #E3D9C8)",
          borderRadius: 16,
          overflow: "hidden",
        }}
      >
        <button
          id="btn-menu-open-profile"
          type="button"
          onClick={() => {
            onClose();
            onOpenProfile();
          }}
          style={{
            width: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "14px 16px",
            background: "transparent",
            border: "none",
            cursor: "pointer",
            textAlign: "left",
            transition: "background 0.15s ease",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <Avatar
              name={authUser?.name || "User"}
              avatarColor={authUser?.avatarColor || "var(--c-teal, #0F766E)"}
              avatarUrl={authUser?.avatarUrl}
              size={40}
            />
            <div>
              <div style={{ fontSize: 14.5, fontWeight: 700, color: "var(--c-ink, #2A241D)" }}>
                {authUser?.name || "Logged In User"}
              </div>
              <div style={{ fontSize: 12, color: "var(--c-inkSoft, #776C5C)", marginTop: 1 }}>
                {authUser?.email || "Manage profile & settings"}
              </div>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: "var(--c-teal, #1F6259)" }}>
              Edit
            </span>
            <ChevronRight size={16} color="var(--c-inkSoft, #776C5C)" />
          </div>
        </button>

        <button
          id="btn-menu-account-logout"
          type="button"
          onClick={onLogout}
          style={{
            width: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "11px 16px",
            background: "var(--c-rustSoft, rgba(180, 67, 47, 0.10))",
            border: "none",
            borderTop: "1px solid var(--c-line, #E3D9C8)",
            cursor: "pointer",
            color: "var(--c-rust, #B4432F)",
            fontSize: 13,
            fontWeight: 700,
            transition: "background 0.15s ease",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <LogOut size={15} />
            <span>Log Out ({authUser?.name || "User"})</span>
          </div>
          <ChevronRight size={15} color="var(--c-rust, #B4432F)" />
        </button>
      </div>
    </div>
  );
}
