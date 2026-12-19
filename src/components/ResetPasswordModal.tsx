import React, { useState } from "react";
import { KeyRound, Eye, EyeOff, CheckCircle2, AlertCircle, Lock } from "lucide-react";
import { ModalShell } from "./Atoms";
import { C } from "../utils/constants";
import { useAuth } from "../context/AuthContext";

export function ResetPasswordModal() {
  const { isPasswordRecovery, setIsPasswordRecovery, updatePassword } = useAuth();
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  if (!isPasswordRecovery) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (newPassword.length < 8) {
      setError("Password must be at least 8 characters long.");
      return;
    }

    if (newPassword !== confirmPassword) {
      setError("Passwords do not match. Please re-enter.");
      return;
    }

    setIsLoading(true);
    try {
      const res = await updatePassword(newPassword);
      if (res.success) {
        setSuccess(true);
        setTimeout(() => {
          setIsPasswordRecovery(false);
        }, 2000);
      } else {
        setError(res.error || "Failed to update password. The reset link may have expired.");
      }
    } catch (err: any) {
      setError(err?.message || "An unexpected error occurred while updating password.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <ModalShell
      title="Create New Password"
      subtitle="Enter a secure new password for your account"
      onClose={() => setIsPasswordRecovery(false)}
      width={480}
    >
      {success ? (
        <div id="reset-password-success" className="py-6 text-center space-y-3">
          <div className="w-14 h-14 mx-auto rounded-full bg-[var(--c-positiveSoft)] text-[var(--c-positive)] flex items-center justify-center">
            <CheckCircle2 size={32} />
          </div>
          <h3 className="text-lg font-bold text-[var(--c-ink)]">Password Reset Complete!</h3>
          <p className="text-sm text-[var(--c-inkSoft)] max-w-xs mx-auto">
            Your password has been successfully updated. You can now continue using the app securely.
          </p>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4 pt-2">
          {error && (
            <div className="p-3 bg-[var(--c-rustSoft)] border border-[var(--c-rust)] rounded-xl flex items-start gap-2.5 text-[var(--c-rust)] text-xs">
              <AlertCircle size={16} className="shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-[var(--c-ink)] uppercase tracking-wider mb-1.5">
              New Password
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-[var(--c-inkSoft)]">
                <Lock size={16} />
              </div>
              <input
                id="input-new-password"
                type={showPassword ? "text" : "password"}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="At least 8 characters"
                required
                className="w-full pl-10 pr-10 py-2.5 bg-[var(--c-input-bg)] border border-[var(--c-line)] rounded-xl text-sm text-[var(--c-ink)] placeholder:text-[var(--c-inkSoft)] focus:outline-none focus:ring-2 focus:ring-[var(--c-teal)] focus:border-transparent transition-all"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-[var(--c-inkSoft)] hover:text-[var(--c-ink)] transition-colors"
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-[var(--c-ink)] uppercase tracking-wider mb-1.5">
              Confirm New Password
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-[var(--c-inkSoft)]">
                <Lock size={16} />
              </div>
              <input
                id="input-confirm-password"
                type={showPassword ? "text" : "password"}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter new password"
                required
                className="w-full pl-10 pr-10 py-2.5 bg-[var(--c-input-bg)] border border-[var(--c-line)] rounded-xl text-sm text-[var(--c-ink)] placeholder:text-[var(--c-inkSoft)] focus:outline-none focus:ring-2 focus:ring-[var(--c-teal)] focus:border-transparent transition-all"
              />
            </div>
          </div>

          <div className="pt-2">
            <button
              id="btn-submit-new-password"
              type="submit"
              disabled={isLoading || !newPassword || !confirmPassword}
              className="w-full py-3 px-4 bg-[var(--c-teal)] hover:opacity-90 disabled:opacity-50 text-[var(--c-teal-contrast-text)] font-semibold rounded-xl text-sm shadow-md hover:shadow-lg transition-all flex items-center justify-center gap-2"
            >
              {isLoading ? (
                <>
                  <div className="w-4 h-4 border-2 border-current border-t-transparent opacity-60 rounded-full animate-spin" />
                  <span>Updating Password...</span>
                </>
              ) : (
                <>
                  <KeyRound size={16} />
                  <span>Update Password</span>
                </>
              )}
            </button>
          </div>
        </form>
      )}
    </ModalShell>
  );
}
