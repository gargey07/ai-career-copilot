import type { Metadata } from "next";
import { Briefcase, Sparkles, Sliders, FileText, Target, Mail, ArrowRight } from "lucide-react";
import { PublicHeader, PublicFooter } from "@/components/PublicChrome";
import { GlassIcon, type GlassTone } from "@/components/ui/GlassIcon";
import { Reveal } from "@/components/ui/Motion";
import { LiveMatchShowcase } from "@/components/HeroInteractivePreview";
import type { LucideIcon } from "lucide-react";

export const metadata: Metadata = {
  title: "Features — Automated Job Matching & ATS Resume Editor",
  description:
    "Explore how AI Career Copilot (powered by dctwu.com) discovers daily jobs, tailors your resume without inventing facts, scores live match %, and exports clean ATS PDFs.",
};

const CAPABILITIES: { icon: LucideIcon; tone: GlassTone; title: string; desc: string }[] = [
  {
    icon: Briefcase,
    tone: "blue",
    title: "Multi-Board Job Discovery",
    desc: "We scan Adzuna, Remotive, Greenhouse, and Jobicy daily and filter out roles that don't match your experience band.",
  },
  {
    icon: Target,
    tone: "amber",
    title: "Smart Vector Matching",
    desc: "Your profile and target roles are ranked semantically so the most relevant opportunities appear at the top of your dashboard.",
  },
  {
    icon: Sparkles,
    tone: "violet",
    title: "Grounded AI Resume Tailoring",
    desc: "Our AI highlights and reorders your real experience and skills for each posting—never fabricating degrees, employers, or skills.",
  },
  {
    icon: Sliders,
    tone: "emerald",
    title: "Interactive Editor & Live Match %",
    desc: "Edit any tailored resume directly in your browser, watch your job-profile match percentage update live, and spot missing keywords.",
  },
  {
    icon: FileText,
    tone: "rose",
    title: "Clean, ATS-Safe PDF Export",
    desc: "Choose from Professional, Modern, Classic, or Minimal templates rendered with crisp typography and generous spacing.",
  },
  {
    icon: Mail,
    tone: "slate",
    title: "Morning Briefing Digest",
    desc: "Wake up to your top daily matches with direct links to review, edit, and apply in minutes.",
  },
];

export default function FeaturesPage() {
  return (
    <main className="min-h-screen flex flex-col" style={{ background: "var(--bg)", color: "var(--text)" }}>
      <PublicHeader />

      <section className="px-6 pt-16 pb-12 max-w-4xl mx-auto text-center">
        <h1 className="text-4xl md:text-5xl font-extrabold mb-4">
          Everything you need to apply faster—with <span className="text-gradient">zero guesswork</span>.
        </h1>
        <p className="text-lg max-w-2xl mx-auto" style={{ color: "var(--text-muted)" }}>
          Built for job seekers who want honest AI assistance: real job matching, grounded resume tailoring, live keyword feedback, and clean PDFs.
        </p>
      </section>

      <section className="px-6 py-8 max-w-6xl mx-auto flex-1 w-full">
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {CAPABILITIES.map((cap, idx) => (
            <Reveal key={cap.title} delayMs={idx * 60}>
              <article
                className="group card-lift rounded-2xl p-6 h-full"
                style={{ background: "var(--surface)", border: "1px solid var(--border)", boxShadow: "var(--shadow-e1)" }}
              >
                <div className="mb-4">
                  <GlassIcon icon={cap.icon} tone={cap.tone} size="lg" />
                </div>
                <h2 className="text-lg font-bold mb-2">{cap.title}</h2>
                <p className="text-sm leading-relaxed" style={{ color: "var(--text-muted)" }}>
                  {cap.desc}
                </p>
              </article>
            </Reveal>
          ))}
        </div>

        <Reveal delayMs={150}>
          <div
            className="mt-12 rounded-2xl p-6 sm:p-10 grid md:grid-cols-2 gap-8 items-center"
            style={{ background: "var(--surface)", border: "1px solid var(--border)", boxShadow: "var(--shadow-e2)" }}
          >
            <LiveMatchShowcase />
            <div className="space-y-4">
              <h2 className="text-2xl font-bold">See your live match score before you apply</h2>
              <p className="text-sm leading-relaxed" style={{ color: "var(--text-muted)" }}>
                Edit any section, compare against extracted job keywords in real time, and export an ATS-clean PDF without squished fonts or broken layouts.
              </p>
              <a
                href="/signup"
                className="inline-flex items-center gap-2 px-6 py-3 rounded-lg font-semibold text-white transition hover:opacity-90"
                style={{ background: "var(--primary)" }}
              >
                Create your free profile <ArrowRight size={17} />
              </a>
            </div>
          </div>
        </Reveal>
      </section>

      <PublicFooter />
    </main>
  );
}
