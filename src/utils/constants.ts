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

function catToken(key: string, kind: "bg" | "text" | "color", fallback: string) {
  return `var(--c-cat-${key}-${kind}, ${fallback})`;
}

export const C = {
  ink: "var(--c-ink, #2A241D)",
  inkSoft: "var(--c-inkSoft, #776C5C)",
  paper: "var(--c-paper, #F6F1E6)",
  paperDark: "var(--c-paperDark, #EFE8DA)",
  card: "var(--c-card, #FFFDF8)",
  marigold: "var(--c-marigold, #C07A1E)",
  marigoldDark: "var(--c-marigoldDark, #96560E)",
  teal: "var(--c-teal, #1F6259)",
  tealSoft: "var(--c-tealSoft, rgba(31, 98, 89, 0.10))",
  tealDark: "var(--c-tealDark, #174B44)",
  rust: "var(--c-rust, #B4432F)",
  rustSoft: "var(--c-rustSoft, rgba(180, 67, 47, 0.10))",
  positive: "var(--c-positive, #2E7D52)",
  positiveSoft: "var(--c-positiveSoft, rgba(46, 125, 82, 0.10))",
  info: "var(--c-info, #3F6C8A)",
  infoSoft: "var(--c-infoSoft, rgba(63, 108, 138, 0.12))",
  plum: "var(--c-plum, #8A4F63)",
  plumSoft: "var(--c-plumSoft, rgba(138, 79, 99, 0.12))",
  line: "var(--c-line, #E3D9C8)",
  lineSoft: "var(--c-lineSoft, #EFE8DC)",
  badgeYellowBg: "var(--c-badge-yellow-bg, rgba(192, 122, 30, 0.14))",
  badgeYellowText: "var(--c-badge-yellow-text, #855414)",
  modalOverlay: "var(--c-modal-overlay, rgba(35, 28, 20, 0.55))",
  inputBg: "var(--c-input-bg, #FFFDF8)",
  btnSettleBg: "var(--c-btn-settle-bg, #1F6259)",
  btnSettleText: "var(--c-btn-settle-text, #FFFDF8)",
  badgeBrandBg: "var(--c-badge-brand-bg, #1F6259)",
  badgeBrandText: "var(--c-badge-brand-text, #FFFDF8)",
  tealContrastText: "var(--c-teal-contrast-text, #FFFDF8)",
  waBg: "var(--c-wa-bg, #E8F3EB)",
  waBorder: "var(--c-wa-border, #3D8B5D)",
  waText: "var(--c-wa-text, #1E5B36)",
  waSolid: "var(--c-wa-solid, #2E7D52)",
  waSolidText: "var(--c-wa-solid-text, #FFFDF8)",
  saffron: "var(--c-marigoldDark, #96560E)",
  purple: "var(--c-plum, #8A4F63)",
  // Hero surface tokens (deep pine cover with cream type)
  heroSurface: "var(--c-hero-surface, linear-gradient(140deg, #243A34 0%, #1B2C28 100%))",
  heroBorder: "var(--c-hero-border, rgba(246, 241, 230, 0.14))",
  heroText: "var(--c-hero-text, #F7F1E5)",
  heroMuted: "var(--c-hero-muted, #C7BEAD)",
  heroAccent: "var(--c-hero-accent, #EAB467)",
  heroSuccess: "var(--c-hero-success, #9FD3B0)",
  heroDanger: "var(--c-hero-danger, #F0B0A0)",
  heroPanel: "var(--c-hero-panel, rgba(247, 241, 229, 0.06))",
  heroPanelBorder: "var(--c-hero-panel-border, rgba(247, 241, 229, 0.12))",
  heroCtaBg: "var(--c-hero-cta-bg, #EAB467)",
  heroCtaText: "var(--c-hero-cta-text, #1B2A25)",
};

export const AVATAR_COLORS: Record<string, string> = {
  m1: "#A94F2C",
  m2: "#1F6259",
  m3: "#96402F",
  m4: "#7D465A",
  m5: "#395F7C",
  m6: "#9C6B1C",
  m7: "#477057",
  m8: "#96402F",
};

export const PRESET_AVATAR_PALETTE = [
  "#A94F2C", "#1F6259", "#9C6B1C", "#7D465A", "#395F7C",
  "#66733A", "#96402F", "#7F5F44", "#477057", "#8E6A1F",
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
  color: catToken("transportation", "color", "#3F6C8A"),
  label: "Transportation",
  bg: catToken("transportation", "bg", "#E6EEF4"),
  text: catToken("transportation", "text", "#2C536D"),
};

const ACCOMMODATION_META: CategoryInfo = {
  icon: Hotel,
  color: catToken("accommodation", "color", "#8A4F63"),
  label: "Accommodation",
  bg: catToken("accommodation", "bg", "#F3E6EA"),
  text: catToken("accommodation", "text", "#6E3A4E"),
};

const ACTIVITIES_META: CategoryInfo = {
  icon: Ticket,
  color: catToken("activities", "color", "#B77A22"),
  label: "Activities",
  bg: catToken("activities", "bg", "#F7EEDB"),
  text: catToken("activities", "text", "#7C5212"),
};

const OTHER_META: CategoryInfo = {
  icon: Tag,
  color: catToken("other", "color", "#6F6658"),
  label: "Other",
  bg: catToken("other", "bg", "#EFEAE0"),
  text: catToken("other", "text", "#544D41"),
};

export const CATEGORY_META: Record<string, CategoryInfo> = {
  // 8 Major Trip Categories + Other
  Food: {
    icon: UtensilsCrossed,
    color: catToken("food", "color", "#B5562F"),
    label: "Food",
    bg: catToken("food", "bg", "#F7E7DC"),
    text: catToken("food", "text", "#874122"),
  },
  Accommodation: ACCOMMODATION_META,
  Transportation: TRANSPORTATION_META,
  Activities: ACTIVITIES_META,
  Shopping: {
    icon: ShoppingBag,
    color: catToken("shopping", "color", "#6A7A3B"),
    label: "Shopping",
    bg: catToken("shopping", "bg", "#EEF0DF"),
    text: catToken("shopping", "text", "#4D5B27"),
  },
  Groceries: {
    icon: ShoppingCart,
    color: catToken("groceries", "color", "#2E7D52"),
    label: "Groceries",
    bg: catToken("groceries", "bg", "#E4F0E8"),
    text: catToken("groceries", "text", "#1F5B3D"),
  },
  Entertainment: {
    icon: Drama,
    color: catToken("entertainment", "color", "#9A4A56"),
    label: "Entertainment",
    bg: catToken("entertainment", "bg", "#F5E5E6"),
    text: catToken("entertainment", "text", "#75333D"),
  },
  Essentials: {
    icon: Briefcase,
    color: catToken("essentials", "color", "#1F6B62"),
    label: "Essentials",
    bg: catToken("essentials", "bg", "#E3F0ED"),
    text: catToken("essentials", "text", "#174F49"),
  },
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
      bg: TRANSPORTATION_META.bg || catToken("transportation", "bg", "#E6EEF4"),
      text: TRANSPORTATION_META.text || catToken("transportation", "text", "#2C536D"),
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
      bg: ACCOMMODATION_META.bg || catToken("accommodation", "bg", "#F3E6EA"),
      text: ACCOMMODATION_META.text || catToken("accommodation", "text", "#6E3A4E"),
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
      bg: ACTIVITIES_META.bg || catToken("activities", "bg", "#F7EEDB"),
      text: ACTIVITIES_META.text || catToken("activities", "text", "#7C5212"),
      resolvedCategory: "Activities",
    };
  }

  // 4. Normalize legacy "Others" -> "Other"
  if (cLower === "others" || cLower === "other") {
    return {
      ...OTHER_META,
      bg: OTHER_META.bg || catToken("other", "bg", "#EFEAE0"),
      text: OTHER_META.text || catToken("other", "text", "#544D41"),
      resolvedCategory: "Other",
    };
  }

  // 5. Direct match by category key
  if (c && CATEGORY_META[c]) {
    const meta = CATEGORY_META[c];
    return {
      ...meta,
      bg: meta.bg || catToken("other", "bg", "#EFEAE0"),
      text: meta.text || meta.color,
      resolvedCategory: meta.label,
    };
  }

  // Fallback to Other
  return {
    ...OTHER_META,
    bg: OTHER_META.bg || catToken("other", "bg", "#EFEAE0"),
    text: OTHER_META.text || catToken("other", "text", "#544D41"),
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
