"use client";

import { useState } from "react";
import { Sparkles, Check, FileText, ArrowUpRight } from "lucide-react";

const ROLE_PRESETS = [
  {
    id: "fullstack",
    label: "Full Stack Engineer",
    company: "Linear · Remote",
    score: 94,
    skills: ["TypeScript", "Next.js", "Python", "PostgreSQL"],
    bullet: "Architected FastAPI + PostgreSQL services cutting dashboard latency by 45%.",
  },
  {
    id: "designer",
    label: "Product Designer",
    company: "Vercel · Hybrid",
    score: 91,
    skills: ["Figma", "Design Systems", "Prototyping", "User Research"],
    bullet: "Redesigned onboarding flow increasing profile completion by 32%.",
  },
  {
    id: "backend",
    label: "Backend Engineer",
    company: "Stripe · Bengaluru",
    score: 96,
    skills: ["Python", "REST APIs", "Distributed Systems", "SQL"],
    bullet: "Scaled async job-matching pipeline to process 500+ postings daily.",
  },
];

export function HeroInteractivePreview() {
  const [activeId, setActiveId] = useState("fullstack");
  const current = ROLE_PRESETS.find((r) => r.id === activeId) ?? ROLE_PRESETS[0];

  return (
    <div
      className="relative rounded-2xl p-5 sm:p-6 animate-float-slow card-lift"
      style={{
        background: "linear-gradient(155deg, rgba(255,255,255,0.96), rgba(248,250,252,0.92))",
        border: "1px solid var(--border)",
        boxShadow: "0 20px 50px -12px rgba(15, 47, 58, 0.16)",
      }}
    >
      {/* Window traffic lights + status */}
      <div className="flex items-center justify-between mb-4 pb-3" style={{ borderBottom: "1px solid var(--border)" }}>
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-rose-400" />
          <span className="w-2.5 h-2.5 rounded-full bg-amber-400" />
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" />
          <span className="ml-2 text-xs font-medium" style={{ color: "var(--text-muted)" }}>
            Morning Briefing · Live Preview
          </span>
        </div>
        <span
          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold"
          style={{ background: "#DCFCE7", color: "#15803D" }}
        >
          <Sparkles size={11} /> ATS Ready
        </span>
      </div>

      {/* Interactive role tabs */}
      <div className="flex flex-wrap gap-1.5 mb-4">
        {ROLE_PRESETS.map((preset) => {
          const active = preset.id === activeId;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => setActiveId(preset.id)}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold transition-all"
              style={{
                background: active ? "var(--text)" : "var(--surface-muted)",
                color: active ? "#FFFFFF" : "var(--text-muted)",
              }}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      {/* Match card */}
      <div className="rounded-xl p-4 space-y-3" style={{ background: "var(--bg)", border: "1px solid var(--border)" }}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-sm font-bold" style={{ color: "var(--text)" }}>{current.label}</div>
            <div className="text-xs" style={{ color: "var(--text-muted)" }}>{current.company}</div>
          </div>
          <div className="text-right">
            <div className="text-lg font-extrabold tabular-nums" style={{ color: "#15803D" }}>
              {current.score}%
            </div>
            <div className="text-[10px] font-semibold uppercase tracking-wide" style={{ color: "var(--text-muted)" }}>
              Match Score
            </div>
          </div>
        </div>

        {/* Animated progress bar */}
        <div className="h-2 rounded-full overflow-hidden" style={{ background: "var(--border)" }}>
          <div
            className="h-full rounded-full transition-all duration-500"
            style={{
              width: `${current.score}%`,
              background: "linear-gradient(90deg, #F59E0B, #10B981)",
            }}
          />
        </div>

        {/* Tailored bullet */}
        <div className="rounded-lg p-3 text-xs leading-relaxed" style={{ background: "var(--surface)", border: "1px solid var(--border)" }}>
          <div className="flex items-center gap-1.5 font-semibold mb-1" style={{ color: "var(--primary)" }}>
            <FileText size={12} /> Tailored Resume Bullet
          </div>
          <p style={{ color: "var(--text)" }}>{current.bullet}</p>
        </div>

        {/* Matched skills */}
        <div className="flex flex-wrap gap-1.5">
          {current.skills.map((s) => (
            <span
              key={s}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium"
              style={{ background: "#DCFCE7", color: "#15803D" }}
            >
              <Check size={10} /> {s}
            </span>
          ))}
        </div>
      </div>

      <div className="mt-4 flex items-center justify-between text-xs" style={{ color: "var(--text-muted)" }}>
        <span>Click any role above to preview</span>
        <a href="/signup" className="inline-flex items-center gap-1 font-semibold hover:underline" style={{ color: "var(--primary)" }}>
          Try with your resume <ArrowUpRight size={13} />
        </a>
      </div>
    </div>
  );
}

const DEMO_KEYWORDS = [
  { id: "react", label: "React & Next.js", boost: 6 },
  { id: "python", label: "Python FastAPI", boost: 6 },
  { id: "sql", label: "PostgreSQL", boost: 5 },
  { id: "docker", label: "CI/CD Pipelines", boost: 5 },
];

export function LiveMatchShowcase() {
  const [selected, setSelected] = useState<string[]>(["react", "python"]);
  const baseScore = 72;
  const totalScore = Math.min(
    99,
    baseScore + DEMO_KEYWORDS.filter((k) => selected.includes(k.id)).reduce((acc, k) => acc + k.boost, 0)
  );

  const toggle = (id: string) => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  return (
    <div
      className="rounded-xl p-5 space-y-4"
      style={{ background: "var(--bg)", border: "1px solid var(--border)" }}
    >
      <div className="flex items-center justify-between">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--text-muted)" }}>
            Interactive Match Simulator
          </div>
          <div className="text-sm font-bold mt-0.5" style={{ color: "var(--text)" }}>
            Toggle skills in your resume
          </div>
        </div>
        <div className="text-right">
          <span className="text-2xl font-extrabold tabular-nums transition-all" style={{ color: totalScore >= 85 ? "#15803D" : "#B45309" }}>
            {totalScore}%
          </span>
          <div className="text-[11px]" style={{ color: "var(--text-muted)" }}>Live Fit</div>
        </div>
      </div>

      <div className="h-2.5 rounded-full overflow-hidden" style={{ background: "var(--border)" }}>
        <div
          className="h-full rounded-full transition-all duration-300"
          style={{
            width: `${totalScore}%`,
            background: totalScore >= 85 ? "linear-gradient(90deg, #10B981, #059669)" : "linear-gradient(90deg, #F59E0B, #10B981)",
          }}
        />
      </div>

      <div className="flex flex-wrap gap-2">
        {DEMO_KEYWORDS.map((kw) => {
          const active = selected.includes(kw.id);
          return (
            <button
              key={kw.id}
              type="button"
              onClick={() => toggle(kw.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-all"
              style={{
                background: active ? "#DCFCE7" : "#FEF3C7",
                color: active ? "#15803D" : "#B45309",
                border: `1px solid ${active ? "#86EFAC" : "#FDE68A"}`,
              }}
            >
              {active ? <Check size={12} /> : "+"} {kw.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
