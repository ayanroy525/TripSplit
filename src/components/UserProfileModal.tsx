import React, { useEffect, useRef, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { PRESET_AVATAR_PALETTE } from "../utils/constants";
import { ThemeToggle } from "./ThemeToggle";
import { Avatar } from "./Atoms";
import {
  LogOut,
  X,
  Check,
  Edit3,
  Camera,
  Trash2,
} from "lucide-react";

interface UserProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenAuthPage: () => void;
}

const MAX_AVATAR_PX = 200;

function compressAvatarImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read image file."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Unsupported image format."));
      img.onload = () => {
        const size = Math.min(img.width, img.height);
        const sx = (img.width - size) / 2;
        const sy = (img.height - size) / 2;

        const canvas = document.createElement("canvas");
        canvas.width = MAX_AVATAR_PX;
        canvas.height = MAX_AVATAR_PX;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("Canvas unavailable."));
          return;
        }
        ctx.drawImage(img, sx, sy, size, size, 0, 0, MAX_AVATAR_PX, MAX_AVATAR_PX);
        resolve(canvas.toDataURL("image/jpeg", 0.82));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function UserProfileModal({
  isOpen,
  onClose,
  onOpenAuthPage,
}: UserProfileModalProps) {
  const { currentUser, updateProfile, logout } = useAuth();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [isEditing, setIsEditing] = useState(false);
  const [name, setName] = useState(currentUser?.name || "");
  const [email, setEmail] = useState(currentUser?.email || "");
  const [phone, setPhone] = useState(currentUser?.phone || "");
  const [avatarColor, setAvatarColor] = useState(
    currentUser?.avatarColor || "#1F6259"
  );
  const [avatarUrl, setAvatarUrl] = useState<string | undefined>(
    currentUser?.avatarUrl
  );
  const [bio, setBio] = useState(currentUser?.bio || "");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [isProcessingPhoto, setIsProcessingPhoto] = useState(false);

  useEffect(() => {
    if (isOpen && currentUser) {
      setName(currentUser.name);
      setEmail(currentUser.email);
      setPhone(currentUser.phone || "");
      setAvatarColor(currentUser.avatarColor || "#1F6259");
      setAvatarUrl(currentUser.avatarUrl);
      setBio(currentUser.bio || "");
      setPhotoError(null);
    }
  }, [isOpen, currentUser]);

  if (!isOpen || !currentUser) return null;

  const flashStatus = (msg: string) => {
    setStatusMsg(msg);
    setTimeout(() => setStatusMsg(null), 2600);
  };

  const handlePhotoSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      setPhotoError("Please select an image file.");
      return;
    }

    setPhotoError(null);
    setIsProcessingPhoto(true);
    const previousAvatarUrl = avatarUrl;
    try {
      const dataUrl = await compressAvatarImage(file);
      setAvatarUrl(dataUrl);
      if (!isEditing) {
        const result = await updateProfile({ avatarUrl: dataUrl });
        if (result.success) {
          flashStatus("Profile photo updated.");
        } else {
          setAvatarUrl(previousAvatarUrl);
          setPhotoError(result.error || "Could not save your photo. Try again.");
        }
      }
    } catch {
      setAvatarUrl(previousAvatarUrl);
      setPhotoError("Could not process this image. Try another photo.");
    } finally {
      setIsProcessingPhoto(false);
    }
  };

  const handleRemovePhoto = async () => {
    const previousAvatarUrl = avatarUrl;
    setAvatarUrl(undefined);
    setPhotoError(null);
    if (!isEditing) {
      const result = await updateProfile({ avatarUrl: undefined });
      if (result.success) {
        flashStatus("Profile photo removed.");
      } else {
        setAvatarUrl(previousAvatarUrl);
        setPhotoError(result.error || "Could not remove your photo. Try again.");
      }
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    setPhotoError(null);
    const result = await updateProfile({
      name: name.trim(),
      email: email.trim(),
      phone: phone.trim() || undefined,
      avatarColor,
      avatarUrl,
      bio: bio.trim() || undefined,
    });

    if (!result.success) {
      setPhotoError(result.error || "Could not save profile. Try again.");
      return;
    }

    setIsEditing(false);
    flashStatus("Profile updated.");
  };

  const handleLogout = () => {
    logout();
    onClose();
    onOpenAuthPage();
  };

  const previewAvatarUrl = isEditing ? avatarUrl : currentUser.avatarUrl;
  const previewAvatarColor = isEditing ? avatarColor : currentUser.avatarColor;

  return (
    <div
      id="modal-user-profile"
      className="fixed inset-0 bg-[var(--c-modal-overlay)] backdrop-blur-xs z-50 flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <input
        ref={fileInputRef}
        id="input-profile-photo"
        type="file"
        accept="image/*"
        onChange={handlePhotoSelected}
        className="hidden"
      />

      <div className="bg-[var(--c-card)] border border-[var(--c-line)] rounded-2xl w-full max-w-md max-h-[88vh] flex flex-col overflow-hidden shadow-xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[var(--c-line)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3.5 min-w-0">
            <button
              id="btn-change-profile-photo"
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isProcessingPhoto}
              title="Change profile picture"
              className="relative group shrink-0 rounded-full cursor-pointer focus:outline-none"
            >
              <Avatar
                name={currentUser.name}
                avatarColor={previewAvatarColor}
                avatarUrl={previewAvatarUrl}
                size={48}
              />
              <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-[var(--c-ink)] text-[var(--c-paper)] border border-[var(--c-card)] flex items-center justify-center transition-transform group-hover:scale-105">
                <Camera size={11} />
              </span>
            </button>

            <div className="min-w-0">
              <h2 className="text-base font-bold text-[var(--c-ink)] leading-tight truncate">
                {currentUser.name}
              </h2>
              <p className="text-xs text-[var(--c-inkSoft)] truncate mt-0.5">
                {currentUser.email}
              </p>
            </div>
          </div>

          <button
            id="btn-close-profile-modal"
            type="button"
            onClick={onClose}
            aria-label="Close profile"
            className="w-8 h-8 rounded-full border border-[var(--c-line)] text-[var(--c-inkSoft)] hover:text-[var(--c-ink)] flex items-center justify-center cursor-pointer transition-colors shrink-0"
          >
            <X size={15} />
          </button>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {statusMsg && (
            <div className="bg-[var(--c-positiveSoft)] border border-[var(--c-positive)]/25 rounded-xl px-3 py-2 flex items-center gap-2 text-[var(--c-positive)] text-xs font-semibold">
              <Check size={14} />
              <span>{statusMsg}</span>
            </div>
          )}

          {photoError && (
            <div className="bg-[var(--c-rustSoft)] border border-[var(--c-rust)]/25 rounded-xl px-3 py-2 text-[var(--c-rust)] text-xs font-semibold">
              {photoError}
            </div>
          )}

          {!isEditing ? (
            <div className="flex flex-col gap-4">
              {/* Photo Quick Action Row */}
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--c-lineSoft)]">
                <div>
                  <div className="text-xs font-semibold text-[var(--c-ink)]">
                    Profile Picture
                  </div>
                  <div className="text-[11px] text-[var(--c-inkSoft)] mt-0.5">
                    {currentUser.avatarUrl ? "Shown across your trips" : "Add a photo to personalize your profile"}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isProcessingPhoto}
                    className="px-3 py-1.5 text-xs font-semibold text-[var(--c-ink)] bg-[var(--c-paperDark)] hover:opacity-85 rounded-lg transition-opacity cursor-pointer"
                  >
                    {isProcessingPhoto ? "Saving..." : currentUser.avatarUrl ? "Change" : "Upload"}
                  </button>
                  {currentUser.avatarUrl && (
                    <button
                      id="btn-remove-profile-photo"
                      type="button"
                      onClick={handleRemovePhoto}
                      aria-label="Remove profile picture"
                      title="Remove photo"
                      className="p-1.5 text-[var(--c-inkSoft)] hover:text-[var(--c-rust)] rounded-lg transition-colors cursor-pointer"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </div>

              {/* Account Details */}
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--c-inkSoft)]">
                    Account
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsEditing(true)}
                    className="text-xs font-semibold text-[var(--c-teal)] hover:opacity-80 flex items-center gap-1 cursor-pointer"
                  >
                    <Edit3 size={12} />
                    <span>Edit</span>
                  </button>
                </div>

                <div className="rounded-xl border border-[var(--c-line)] divide-y divide-[var(--c-lineSoft)] bg-[var(--c-paper)]/50">
                  <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                    <span className="text-xs text-[var(--c-inkSoft)]">Phone</span>
                    <span className="text-xs font-semibold text-[var(--c-ink)]">
                      {currentUser.phone || "Not set"}
                    </span>
                  </div>
                  {currentUser.bio && (
                    <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                      <span className="text-xs text-[var(--c-inkSoft)]">Bio</span>
                      <span className="text-xs font-medium text-[var(--c-ink)] text-right truncate max-w-[220px]">
                        {currentUser.bio}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Theme Toggle */}
              <div className="rounded-xl border border-[var(--c-line)] px-3.5 py-3 flex items-center justify-between">
                <div>
                  <div className="text-xs font-semibold text-[var(--c-ink)]">
                    Appearance
                  </div>
                  <div className="text-[11px] text-[var(--c-inkSoft)] mt-0.5">
                    Light or dark theme
                  </div>
                </div>
                <ThemeToggle />
              </div>

              {/* Footer Actions */}
              <div className="flex items-center justify-between pt-2 border-t border-[var(--c-lineSoft)]">
                <button
                  id="btn-logout"
                  type="button"
                  onClick={handleLogout}
                  className="px-3.5 py-2 text-xs font-semibold text-[var(--c-rust)] hover:bg-[var(--c-rustSoft)] rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <LogOut size={14} />
                  <span>Log Out</span>
                </button>

                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-semibold text-[var(--c-ink)] bg-[var(--c-paperDark)] hover:opacity-85 rounded-lg transition-opacity cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSaveProfile} className="flex flex-col gap-3.5">
              {/* Photo Picker in Edit Mode */}
              <div className="flex items-center justify-between gap-3 pb-3 border-b border-[var(--c-lineSoft)]">
                <div className="flex items-center gap-3">
                  <Avatar
                    name={name || currentUser.name}
                    avatarColor={avatarColor}
                    avatarUrl={avatarUrl}
                    size={44}
                  />
                  <div>
                    <div className="text-xs font-semibold text-[var(--c-ink)]">Photo</div>
                    <div className="text-[11px] text-[var(--c-inkSoft)]">
                      JPG or PNG, auto-cropped
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isProcessingPhoto}
                    className="px-3 py-1.5 text-xs font-semibold text-[var(--c-ink)] bg-[var(--c-paperDark)] hover:opacity-85 rounded-lg cursor-pointer"
                  >
                    {avatarUrl ? "Change" : "Upload"}
                  </button>
                  {avatarUrl && (
                    <button
                      type="button"
                      onClick={handleRemovePhoto}
                      className="px-2.5 py-1.5 text-xs font-semibold text-[var(--c-rust)] hover:bg-[var(--c-rustSoft)] rounded-lg cursor-pointer"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--c-inkSoft)] mb-1">
                  Full Name
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-[var(--c-paper)] border border-[var(--c-line)] rounded-lg focus:outline-none"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--c-inkSoft)] mb-1">
                  Email Address
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-[var(--c-paper)] border border-[var(--c-line)] rounded-lg focus:outline-none"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--c-inkSoft)] mb-1">
                  Mobile Number
                </label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98765 43210"
                  className="w-full px-3 py-2 text-sm bg-[var(--c-paper)] border border-[var(--c-line)] rounded-lg focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--c-inkSoft)] mb-1">
                  Bio
                </label>
                <input
                  type="text"
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Optional short note"
                  className="w-full px-3 py-2 text-sm bg-[var(--c-paper)] border border-[var(--c-line)] rounded-lg focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--c-inkSoft)] mb-1.5">
                  Fallback Color
                </label>
                <div className="flex gap-2 flex-wrap">
                  {PRESET_AVATAR_PALETTE.map((color) => (
                    <button
                      key={color}
                      type="button"
                      onClick={() => setAvatarColor(color)}
                      className={`w-6 h-6 rounded-full transition-transform cursor-pointer flex items-center justify-center ${
                        avatarColor === color
                          ? "scale-110 ring-2 ring-[var(--c-ink)] ring-offset-2 ring-offset-[var(--c-card)]"
                          : "hover:scale-105"
                      }`}
                      style={{ background: color }}
                    >
                      {avatarColor === color && <Check size={11} className="text-white" />}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-[var(--c-lineSoft)]">
                <button
                  type="button"
                  onClick={() => {
                    setAvatarUrl(currentUser.avatarUrl);
                    setIsEditing(false);
                  }}
                  className="px-3.5 py-2 text-xs font-semibold text-[var(--c-inkSoft)] hover:text-[var(--c-ink)] rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-[var(--c-teal-contrast-text)] bg-[var(--c-teal)] hover:opacity-90 rounded-lg cursor-pointer"
                >
                  Save
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
