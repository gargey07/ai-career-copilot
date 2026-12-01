"use client";

import { HTMLAttributes, ReactNode } from "react";
import { LucideIcon } from "lucide-react";
import { GlassIcon, GlassTone } from "./GlassIcon";

// White surface, hairline border, soft shadow. See docs/design-system.md §11.
export function Card({ className = "", ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...props}
      className={`group bg-[var(--surface)] border border-[var(--border)] rounded-xl shadow-e1 transition-all duration-200 hover:shadow-e2 ${className}`}
    />
  );
}

export function SectionCard({
  icon: Icon,
  iconTone = "amber",
  title,
  action,
  children,
  className = "",
}: {
  icon?: LucideIcon;
  iconTone?: GlassTone;
  title?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Card className={`p-6 sm:p-8 ${className}`}>
      {(title || Icon) && (
        <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
          <div className="flex items-center gap-3">
            {Icon && <GlassIcon icon={Icon} tone={iconTone} size="md" />}
            {title && (
              <h2 className="text-lg font-semibold" style={{ color: "var(--text)" }}>
                {title}
              </h2>
            )}
          </div>
          {action}
        </div>
      )}
      {children}
    </Card>
  );
}
