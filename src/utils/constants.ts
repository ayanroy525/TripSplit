import {
  Hotel,
  UtensilsCrossed,
  Car,
  Ticket,
  ShoppingBag,
  ShoppingCart,
  Drama,
  Briefcase,
  Tag,
  LucideIcon,
} from "lucide-react";

export const C = {
  ink: "var(--c-ink, #0F172A)",
  inkSoft: "var(--c-inkSoft, #64748B)",
  paper: "var(--c-paper, #F8F9FA)",
  paperDark: "var(--c-paperDark, #F1F3F5)",
  card: "var(--c-card, #FFFFFF)",
  marigold: "var(--c-marigold, #D97706)",
  marigoldDark: "var(--c-marigoldDark, #B45309)",
  teal: "var(--c-teal, #0F6B65)",
  tealSoft: "var(--c-tealSoft, #E6F4F2)",
  tealDark: "var(--c-tealDark, #0B4F4B)",
  rust: "var(--c-rust, #DC2626)",
  rustSoft: "var(--c-rustSoft, #FEE2E2)",
  positive: "var(--c-positive, #16A34A)",
  positiveSoft: "var(--c-positiveSoft, #DCFCE7)",
  line: "var(--c-line, #E2E8F0)",
  lineSoft: "var(--c-lineSoft, #F1F5F9)",
  badgeYellowBg: "var(--c-badge-yellow-bg, #FEF3C7)",
  badgeYellowText: "var(--c-badge-yellow-text, #92400E)",
  modalOverlay: "var(--c-modal-overlay, rgba(15, 23, 42, 0.6))",
  inputBg: "var(--c-input-bg, #FFFFFF)",
  btnSettleBg: "var(--c-btn-settle-bg, #0F6B65)",
  btnSettleText: "var(--c-btn-settle-text, #FFFFFF)",
  badgeBrandBg: "var(--c-badge-brand-bg, #0F6B65)",
  badgeBrandText: "var(--c-badge-brand-text, #FFFFFF)",
  tealContrastText: "var(--c-teal-contrast-text, #FFFFFF)",
  waBg: "#25D36615",
  waBorder: "#25D36640",
  waText: "#128C7E",
  saffron: "#E39A2D",
  purple: "#7B5EA7",
};

export const AVATAR_COLORS: Record<string, string> = {
  m1: "#E39A2D",
  m2: "#0F6B65",
  m3: "#C2543A",
  m4: "#7B5EA7",
  m5: "#2A7FA6",
  m6: "#D97706",
  m7: "#059669",
  m8: "#DC2626",
};

export const PRESET_AVATAR_PALETTE = [
  "#E39A2D", "#0F6B65", "#C2543A", "#7B5EA7", "#2A7FA6",
  "#D97706", "#059669", "#DC2626", "#4B5563", "#0284C7"
];

export interface CategoryInfo {
  icon: LucideIcon;
  color: string;
  label: string;
  bg?: string;
  text?: string;
}

const TRANSPORTATION_META: CategoryInfo = {
  icon: Car,
  color: "#2A7FA6",
  label: "Transportation",
  bg: "#DBEAFE",
  text: "#1E40AF",
};

const ACCOMMODATION_META: CategoryInfo = {
  icon: Hotel,
  color: "#7B5EA7",
  label: "Accommodation",
  bg: "#E0E7FF",
  text: "#3730A3",
};

const ACTIVITIES_META: CategoryInfo = {
  icon: Ticket,
  color: "#9D174D",
  label: "Activities",
  bg: "#FCE7F3",
  text: "#9D174D",
};

const OTHER_META: CategoryInfo = {
  icon: Tag,
  color: "#5B6478",
  label: "Other",
  bg: "#F1F5F9",
  text: "#334155",
};

export const CATEGORY_META: Record<string, CategoryInfo> = {
  // 8 Major Trip Categories + Other
  Food: { icon: UtensilsCrossed, color: "#C2543A", label: "Food", bg: "#FEF3C7", text: "#92400E" },
  Accommodation: ACCOMMODATION_META,
  Transportation: TRANSPORTATION_META,
  Activities: ACTIVITIES_META,
  Shopping: { icon: ShoppingBag, color: "#C77F1C", label: "Shopping", bg: "#F3E8FF", text: "#6B21A8" },
  Groceries: { icon: ShoppingCart, color: "#166534", label: "Groceries", bg: "#DCFCE7", text: "#166534" },
  Entertainment: { icon: Drama, color: "#9333EA", label: "Entertainment", bg: "#F3E8FF", text: "#6B21A8" },
  Essentials: { icon: Briefcase, color: "#0F6B65", label: "Essentials", bg: "#E6F4F2", text: "#0B4F4B" },
  Other: OTHER_META,

  // Legacy category aliases kept for backwards compatibility
  Transport: TRANSPORTATION_META,
  Travel: TRANSPORTATION_META,
  Train: TRANSPORTATION_META,
  "Train ticket": TRANSPORTATION_META,
  Flight: TRANSPORTATION_META,
  Airfare: TRANSPORTATION_META,
  Bus: TRANSPORTATION_META,
  Taxi: TRANSPORTATION_META,
  Fuel: TRANSPORTATION_META,
  Tickets: ACTIVITIES_META,
  Hotel: ACCOMMODATION_META,
  Others: OTHER_META,
};

/**
 * Resolves category info into one of the 8 major trip categories or "Other",
 * with smart title auto-detection and legacy category consolidation.
 */
export function getCategoryMeta(
  category?: string,
  title?: string
): CategoryInfo & { bg: string; text: string; resolvedCategory: string } {
  const t = (title || "").trim().toLowerCase();
  const c = (category || "").trim();
  const cLower = c.toLowerCase();

  // 1. Transportation (consolidates train, flight, airfare, cab, taxi, bus, fuel, travel, transport)
  if (
    t.includes("train") ||
    t.includes("railway") ||
    t.includes("irctc") ||
    t.includes("rail") ||
    t.includes("metro") ||
    t.includes("flight") ||
    t.includes("airfare") ||
    t.includes("airplane") ||
    t.includes("airline") ||
    t.includes("boarding pass") ||
    t.includes("travel") ||
    t.includes("transport") ||
    t.includes("cab") ||
    t.includes("taxi") ||
    t.includes("uber") ||
    t.includes("ola") ||
    t.includes("bus") ||
    t.includes("petrol") ||
    t.includes("diesel") ||
    t.includes("fuel") ||
    t.includes("toll") ||
    cLower === "transportation" ||
    cLower === "transport" ||
    cLower === "travel" ||
    cLower === "train" ||
    cLower === "train ticket" ||
    cLower === "flight" ||
    cLower === "airfare" ||
    cLower === "taxi" ||
    cLower === "bus" ||
    cLower === "fuel"
  ) {
    return {
      ...TRANSPORTATION_META,
      bg: TRANSPORTATION_META.bg || "#DBEAFE",
      text: TRANSPORTATION_META.text || "#1E40AF",
      resolvedCategory: "Transportation",
    };
  }

  // 2. Accommodation (hotel, stay, resort, airbnb, hostel, villa)
  if (
    t.includes("hotel") ||
    t.includes("resort") ||
    t.includes("stay") ||
    t.includes("airbnb") ||
    t.includes("hostel") ||
    t.includes("room") ||
    t.includes("villa") ||
    t.includes("lodge") ||
    cLower === "accommodation" ||
    cLower === "hotel"
  ) {
    return {
      ...ACCOMMODATION_META,
      bg: ACCOMMODATION_META.bg || "#E0E7FF",
      text: ACCOMMODATION_META.text || "#3730A3",
      resolvedCategory: "Accommodation",
    };
  }

  // 3. Activities (tickets, entry, museum, monument, safari, tours)
  if (
    t.includes("ticket") ||
    t.includes("entry") ||
    t.includes("museum") ||
    t.includes("monument") ||
    t.includes("safari") ||
    t.includes("tour") ||
    cLower === "tickets" ||
    cLower === "activities"
  ) {
    return {
      ...ACTIVITIES_META,
      bg: ACTIVITIES_META.bg || "#FCE7F3",
      text: ACTIVITIES_META.text || "#9D174D",
      resolvedCategory: "Activities",
    };
  }

  // 4. Normalize legacy "Others" -> "Other"
  if (cLower === "others" || cLower === "other") {
    return {
      ...OTHER_META,
      bg: OTHER_META.bg || "#F1F5F9",
      text: OTHER_META.text || "#334155",
      resolvedCategory: "Other",
    };
  }

  // 5. Direct match by category key
  if (c && CATEGORY_META[c]) {
    const meta = CATEGORY_META[c];
    return {
      ...meta,
      bg: meta.bg || `${meta.color}15`,
      text: meta.text || meta.color,
      resolvedCategory: meta.label,
    };
  }

  // Fallback to Other
  return {
    ...OTHER_META,
    bg: "#F1F5F9",
    text: "#334155",
    resolvedCategory: c || "Other",
  };
}

export const PRIMARY_CATEGORIES = [
  "Food",
  "Accommodation",
  "Transportation",
  "Activities",
  "Shopping",
  "Groceries",
  "Entertainment",
  "Essentials",
  "Other",
];

export const CATEGORIES = PRIMARY_CATEGORIES;
