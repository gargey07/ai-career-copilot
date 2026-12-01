import type { LucideIcon } from "lucide-react";
import {
  Briefcase,
  Target,
  Sparkles,
  Mail,
  FileText,
  Sliders,
  Users,
  Gauge,
  Send,
  MousePointerClick,
  Play,
  KeyRound,
  Sun,
  Clock,
  AlertTriangle,
  ShieldCheck,
  Pencil,
  Download,
  ExternalLink,
  RefreshCw,
  Home,
  LayoutDashboard,
  Search,
  LogOut,
} from "lucide-react";

export type GlassTone = "amber" | "blue" | "emerald" | "violet" | "rose" | "slate";

const TONE_COLORS: Record<GlassTone, { primary: string; secondary: string }> = {
  amber: { primary: "#D97706", secondary: "#FBBF24" },
  blue: { primary: "#2563EB", secondary: "#60A5FA" },
  emerald: { primary: "#059669", secondary: "#34D399" },
  violet: { primary: "#7C3AED", secondary: "#A78BFA" },
  rose: { primary: "#DC2626", secondary: "#F87171" },
  slate: { primary: "#0F2F3A", secondary: "#64748B" },
};

const ICON_SIZES = {
  sm: 24,
  md: 28,
  lg: 40,
};

/**
 * Clean, boxless dual-tone filled SVG icons with balanced 24x24 geometry.
 */
export function GlassIcon({
  icon,
  tone = "amber",
  size = "md",
  className = "",
}: {
  icon: LucideIcon;
  tone?: GlassTone;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const { primary, secondary } = TONE_COLORS[tone];
  const px = ICON_SIZES[size];
  const svgProps = {
    width: px,
    height: px,
    viewBox: "0 0 24 24",
    fill: "none",
    className: "block shrink-0",
  };

  const renderSvg = () => {
    if (icon === Briefcase) {
      return (
        <svg {...svgProps}>
          <path d="M8.5 5a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v1.5h3.5A2.5 2.5 0 0 1 21.5 9v3h-19V9A2.5 2.5 0 0 1 5 6.5h3.5V5Zm2 0v1.5h3V5h-3Z" fill={primary} />
          <path d="M2.5 12h19v6.5A2.5 2.5 0 0 1 19 21H5a2.5 2.5 0 0 1-2.5-2.5V12Z" fill={secondary} fillOpacity={0.85} />
          <rect x="10" y="10.5" width="4" height="3" rx="1" fill={primary} />
        </svg>
      );
    }
    if (icon === Sparkles) {
      return (
        <svg {...svgProps}>
          <path d="M10 3l1.9 5.1L17 10l-5.1 1.9L10 17l-1.9-5.1L3 10l5.1-1.9L10 3Z" fill={primary} />
          <path d="M18 13.5l1 2.5 2.5 1-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1 1-2.5Z" fill={secondary} />
        </svg>
      );
    }
    if (icon === Mail) {
      return (
        <svg {...svgProps}>
          <rect x="2.5" y="4.5" width="19" height="15" rx="3" fill={secondary} fillOpacity={0.85} />
          <path d="M3.2 5.6A2.8 2.8 0 0 1 5.5 4.5h13a2.8 2.8 0 0 1 2.3 1.1L12 12.6 3.2 5.6Z" fill={primary} />
        </svg>
      );
    }
    if (icon === Target) {
      return (
        <svg {...svgProps}>
          <circle cx="12" cy="12" r="9.5" fill={secondary} fillOpacity={0.45} />
          <circle cx="12" cy="12" r="6" fill={secondary} fillOpacity={0.85} />
          <circle cx="12" cy="12" r="2.8" fill={primary} />
        </svg>
      );
    }
    if (icon === FileText) {
      return (
        <svg {...svgProps}>
          <path d="M6 2.5h7.5L18.5 7.5V19a2.5 2.5 0 0 1-2.5 2.5H6A2.5 2.5 0 0 1 3.5 19V5A2.5 2.5 0 0 1 6 2.5Z" fill={secondary} fillOpacity={0.82} />
          <path d="M13.5 2.5V6a1.5 1.5 0 0 0 1.5 1.5h3.5l-5-5Z" fill={primary} />
          <rect x="7" y="10.5" width="8.5" height="2" rx="1" fill={primary} />
          <rect x="7" y="14.5" width="6" height="2" rx="1" fill={primary} />
        </svg>
      );
    }
    if (icon === Sliders) {
      return (
        <svg {...svgProps}>
          <rect x="3" y="5" width="18" height="2.4" rx="1.2" fill={secondary} fillOpacity={0.75} />
          <circle cx="9" cy="6.2" r="2.6" fill={primary} />
          <rect x="3" y="10.8" width="18" height="2.4" rx="1.2" fill={secondary} fillOpacity={0.75} />
          <circle cx="15.5" cy="12" r="2.6" fill={primary} />
          <rect x="3" y="16.6" width="18" height="2.4" rx="1.2" fill={secondary} fillOpacity={0.75} />
          <circle cx="10" cy="17.8" r="2.6" fill={primary} />
        </svg>
      );
    }
    if (icon === Users) {
      return (
        <svg {...svgProps}>
          <circle cx="16.5" cy="8.5" r="2.8" fill={secondary} />
          <path d="M14.5 19.5c0-2.5 1.6-4.2 3.9-4.2 1.9 0 3.1 1.2 3.1 3.1v1.1h-7Z" fill={secondary} />
          <circle cx="9.2" cy="8" r="3.4" fill={primary} />
          <path d="M2.8 19.5c0-3.2 2.7-5.2 6.4-5.2s6.4 2 6.4 5.2H2.8Z" fill={primary} />
        </svg>
      );
    }
    if (icon === Gauge) {
      return (
        <svg {...svgProps}>
          <path d="M12 4.5a8.5 8.5 0 0 0-8.5 8.5c0 2.1.7 4 2 5.5h13c1.3-1.5 2-3.4 2-5.5A8.5 8.5 0 0 0 12 4.5Z" fill={secondary} fillOpacity={0.75} />
          <path d="M11 14.8a1.9 1.9 0 1 0 2.7-2.7l3.3-4.1a.8.8 0 0 0-1.1-1.1l-4.1 3.3a1.9 1.9 0 0 0-.8 4.6Z" fill={primary} />
        </svg>
      );
    }
    if (icon === Send) {
      return (
        <svg {...svgProps}>
          <path d="M20.8 3.6a1 1 0 0 0-1.1-.2L3.4 10.3a1 1 0 0 0 .1 1.8l6.3 2.2 2.2 6.3a1 1 0 0 0 1.8.1l7.1-16a1 1 0 0 0-.1-1.1Z" fill={primary} />
          <path d="M9.8 14.3L20.4 4l-6.6 16.4-2-5.9-2-.2Z" fill={secondary} fillOpacity={0.75} />
        </svg>
      );
    }
    if (icon === MousePointerClick) {
      return (
        <svg {...svgProps}>
          <circle cx="7.5" cy="7.5" r="4" fill={secondary} fillOpacity={0.78} />
          <path d="M9 9l10.8 4.1-4.7 1.9-1.9 4.7L9 9Z" fill={primary} />
        </svg>
      );
    }
    if (icon === Play) {
      return (
        <svg {...svgProps}>
          <circle cx="12" cy="12" r="9.5" fill={secondary} fillOpacity={0.78} />
          <path d="M10 8.2a.8.8 0 0 1 1.2-.7l6 3.8a.8.8 0 0 1 0 1.4l-6 3.8a.8.8 0 0 1-1.2-.7V8.2Z" fill={primary} />
        </svg>
      );
    }
    if (icon === Sun) {
      return (
        <svg {...svgProps}>
          <circle cx="12" cy="12" r="9" fill={secondary} fillOpacity={0.55} />
          <circle cx="12" cy="12" r="5" fill={primary} />
        </svg>
      );
    }
    if (icon === Clock) {
      return (
        <svg {...svgProps}>
          <circle cx="12" cy="12" r="9.5" fill={secondary} fillOpacity={0.78} />
          <path d="M12 7a1 1 0 0 1 1 1v3.6l2.5 1.4a1 1 0 1 1-1 1.7l-3-1.7a1 1 0 0 1-.5-.9V8a1 1 0 0 1 1-1Z" fill={primary} />
        </svg>
      );
    }
    if (icon === ShieldCheck || icon === KeyRound || icon === AlertTriangle) {
      return (
        <svg {...svgProps}>
          <path d="M12 2.8l7.2 2.9v5.5c0 4.6-3 8.8-7.2 10.2-4.2-1.4-7.2-5.6-7.2-10.2V5.7L12 2.8Z" fill={secondary} fillOpacity={0.8} />
          <path d="M10.8 14.5l-2.4-2.4a1 1 0 1 1 1.4-1.4l1.7 1.7 3.4-3.4a1 1 0 1 1 1.4 1.4l-4.1 4.1a1 1 0 0 1-1.4 0Z" fill={primary} />
        </svg>
      );
    }
    if (icon === Pencil) {
      return (
        <svg {...svgProps}>
          <path d="M15 4.5l4.5 4.5-10 10H5v-4.5l10-10Z" fill={secondary} fillOpacity={0.8} />
          <path d="M17.2 2.3a1.7 1.7 0 0 1 2.4 0l2.1 2.1a1.7 1.7 0 0 1 0 2.4l-1.8 1.8-4.5-4.5 1.8-1.8Z" fill={primary} />
        </svg>
      );
    }
    if (icon === Download) {
      return (
        <svg {...svgProps}>
          <rect x="4" y="16" width="16" height="4" rx="2" fill={secondary} fillOpacity={0.82} />
          <path d="M12 3a1.2 1.2 0 0 1 1.2 1.2v6.6l2.3-2.3a1.2 1.2 0 1 1 1.7 1.7l-4.4 4.4a1.2 1.2 0 0 1-1.7 0L6.7 10.2a1.2 1.2 0 1 1 1.7-1.7l2.4 2.3V4.2A1.2 1.2 0 0 1 12 3Z" fill={primary} />
        </svg>
      );
    }
    if (icon === ExternalLink) {
      return (
        <svg {...svgProps}>
          <rect x="4" y="6" width="14" height="14" rx="3" fill={secondary} fillOpacity={0.75} />
          <path d="M13 4h7v7l-2.5-2.5-5.3 5.3-1.7-1.7 5.3-5.3L13 4Z" fill={primary} />
        </svg>
      );
    }
    if (icon === RefreshCw) {
      return (
        <svg {...svgProps}>
          <circle cx="12" cy="12" r="9" fill={secondary} fillOpacity={0.55} />
          <path d="M17.5 8A6.5 6.5 0 0 0 6.4 9.5L4.5 8v5h5l-1.9-1.9A4.5 4.5 0 0 1 16 9.5L17.5 8Z" fill={primary} />
        </svg>
      );
    }
    if (icon === Home || icon === LayoutDashboard || icon === Search || icon === LogOut) {
      const IconComp = icon;
      return <IconComp size={px} strokeWidth={2.1} style={{ color: primary, fill: secondary, fillOpacity: 0.35 }} />;
    }

    const Fallback = icon;
    return <Fallback size={px} strokeWidth={2} style={{ color: primary, fill: secondary, fillOpacity: 0.35 }} />;
  };

  return (
    <span
      className={`inline-flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-110 ${className}`}
      style={{ width: px, height: px }}
      aria-hidden="true"
    >
      {renderSvg()}
    </span>
  );
}
