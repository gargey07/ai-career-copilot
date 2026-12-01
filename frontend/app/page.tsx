import { Briefcase, Sparkles, Mail, Target, ArrowRight, CheckCircle2 } from "lucide-react";
import { PublicHeader, PublicFooter } from "@/components/PublicChrome";
import { HeroCtas } from "@/components/HeroCtas";
import { WarmBackend } from "@/components/WarmBackend";
import { RefCapture } from "@/components/RefCapture";
import { GlassIcon, type GlassTone } from "@/components/ui/GlassIcon";
import { Reveal } from "@/components/ui/Motion";
import { HeroInteractivePreview, LiveMatchShowcase } from "@/components/HeroInteractivePreview";
import { BRAND_NAME, POWERED_BY_NAME } from "@/lib/brand";
import { FAQS, BLOG_POSTS } from "@/lib/content";
import type { LucideIcon } from "lucide-react";

const features: { icon: LucideIcon; tone: GlassTone; title: string; desc: string }[] = [
  { icon: Briefcase, tone: "blue", title: "Fresh Jobs Daily", desc: "New openings collected from multiple job boards every day — automatically." },
  { icon: Sparkles, tone: "violet", title: "AI Resume Tailoring", desc: "Your resume, rewritten for each job with ATS keywords. Edit anytime with live match %." },
  { icon: Mail, tone: "amber", title: "Morning Briefing", desc: "Start each day with your top matches, ranked and ready on your dashboard." },
  { icon: Target, tone: "emerald", title: "Smart Matching", desc: "AI ranks every job by how well it fits your profile — no wasted time." },
];

const steps = [
  { num: "01", title: "Set Up Your Profile", desc: "Bring your resume or start from scratch. Takes 3 minutes." },
  { num: "02", title: "We Collect Jobs", desc: "We scan multiple job boards every day so you don't have to." },
  { num: "03", title: "AI Matches & Tailors", desc: "Your top matches are ranked, each with a resume tailored to the role." },
  { num: "04", title: "Edit, Check Match % & Apply", desc: "Tweak your resume with live match %, download a clean ATS PDF, and apply in minutes." },
];

const HOME_FAQ_JSON_LD = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: FAQS.slice(0, 5).map((f) => ({
    "@type": "Question",
    name: f.q,
    acceptedAnswer: { "@type": "Answer", text: f.a },
  })),
};

export default function Home() {
  return (
    <main className="min-h-screen overflow-x-hidden relative" style={{ background: "var(--bg)", color: "var(--text)" }}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(HOME_FAQ_JSON_LD) }}
      />
      <WarmBackend />
      <RefCapture />
      <PublicHeader />

      {/* ── Hero (Responsive 2-Column with Moving Ambient Blobs & Floating Preview) ── */}
      <section className="relative px-6 pt-14 pb-20 max-w-6xl mx-auto">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-12 -left-16 w-72 h-72 rounded-full blur-3xl opacity-30 animate-blob"
          style={{ background: "radial-gradient(circle, #FDE68A, transparent 70%)" }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-16 -right-12 w-80 h-80 rounded-full blur-3xl opacity-25 animate-blob"
          style={{ background: "radial-gradient(circle, #BAE6FD, transparent 70%)", animationDelay: "3s" }}
        />

        <div className="relative grid lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-7 text-center lg:text-left animate-fade-in">
            <div
              className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs sm:text-sm font-medium mb-6"
              style={{ background: "#FEF3C7", border: "1px solid #FDE68A", color: "#B45309" }}
            >
              <span className="w-2 h-2 rounded-full inline-block animate-pulse" style={{ background: "var(--primary)" }} />
              Free Beta · Powered by {POWERED_BY_NAME}
            </div>

            <h1 className="text-4xl sm:text-5xl lg:text-6xl font-extrabold leading-[1.08] tracking-tight mb-6" style={{ color: "var(--text)" }}>
              Wake up to{" "}
              <span className="text-gradient animate-gradient">perfect job matches</span>{" "}
              every morning.
            </h1>

            <p className="text-base sm:text-lg lg:text-xl mb-8 mx-auto lg:mx-0" style={{ color: "var(--text-muted)", maxWidth: 580 }}>
              {BRAND_NAME} finds the best jobs for you, tailors your resume with AI, lets you check your
              live match % as you edit, and exports clean ATS PDFs.
            </p>

            <div className="flex flex-wrap justify-center lg:justify-start">
              <HeroCtas />
            </div>

            <div className="mt-7 flex flex-wrap items-center justify-center lg:justify-start gap-4 text-xs font-medium" style={{ color: "var(--text-muted)" }}>
              <span className="inline-flex items-center gap-1.5"><CheckCircle2 size={14} style={{ color: "#0F9D8C" }} /> 100% Free Beta</span>
              <span className="inline-flex items-center gap-1.5"><CheckCircle2 size={14} style={{ color: "#0F9D8C" }} /> Live Match % Editor</span>
              <span className="inline-flex items-center gap-1.5"><CheckCircle2 size={14} style={{ color: "#0F9D8C" }} /> Zero Fake Claims</span>
            </div>
          </div>

          <div className="lg:col-span-5">
            <HeroInteractivePreview />
          </div>
        </div>
      </section>

      {/* ── Features ── */}
      <section className="px-6 py-16 max-w-6xl mx-auto">
        <Reveal>
          <div className="flex flex-wrap items-end justify-between gap-4 mb-10">
            <h2 className="text-3xl font-bold" style={{ color: "var(--text)" }}>
              Everything automated. Nothing manual.
            </h2>
            <a href="/features" className="text-sm font-semibold hover:underline" style={{ color: "var(--primary)" }}>
              Explore all features →
            </a>
          </div>
        </Reveal>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-6">
          {features.map((f, idx) => (
            <Reveal key={f.title} delayMs={idx * 70}>
              <div
                className="group card-lift rounded-2xl p-6 h-full"
                style={{ background: "var(--surface)", border: "1px solid var(--border)", boxShadow: "var(--shadow-e1)" }}
              >
                <div className="mb-4">
                  <GlassIcon icon={f.icon} tone={f.tone} size="lg" />
                </div>
                <h3 className="font-semibold mb-2" style={{ color: "var(--text)" }}>{f.title}</h3>
                <p className="text-sm leading-relaxed" style={{ color: "var(--text-muted)" }}>{f.desc}</p>
              </div>
            </Reveal>
          ))}
        </div>
      </section>

      {/* ── Visual Product Walkthrough: Edit & Live Match % ── */}
      <section className="px-6 py-16 max-w-6xl mx-auto">
        <Reveal>
          <div
            className="rounded-2xl p-6 sm:p-10 grid lg:grid-cols-12 gap-8 items-center"
            style={{ background: "var(--surface)", border: "1px solid var(--border)", boxShadow: "var(--shadow-e2)" }}
          >
            <div className="lg:col-span-6">
              <LiveMatchShowcase />
            </div>
            <div className="lg:col-span-6 space-y-4">
              <span className="inline-block px-3 py-1 rounded-full text-xs font-semibold" style={{ background: "#DCFCE7", color: "#15803D" }}>
                New · Live Resume Editor
              </span>
              <h2 className="text-2xl sm:text-3xl font-bold leading-snug">
                Edit your resume and watch your match % climb in real time.
              </h2>
              <p className="text-sm sm:text-base leading-relaxed" style={{ color: "var(--text-muted)" }}>
                Never guess what an ATS or recruiter is looking for. Open any matched job on your dashboard, tweak your bullets, see matched and missing keywords update as you type, and download a crisp PDF in one click.
              </p>
              <div className="pt-2">
                <a
                  href="/signup"
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold text-white transition hover:opacity-90"
                  style={{ background: "var(--primary)" }}
                >
                  Try it free <ArrowRight size={16} />
                </a>
              </div>
            </div>
          </div>
        </Reveal>
      </section>

      {/* ── How It Works ── */}
      <section className="px-6 py-20 max-w-4xl mx-auto">
        <h2 className="text-center text-3xl font-bold mb-12" style={{ color: "var(--text)" }}>How it works</h2>
        <div className="space-y-6">
          {steps.map((step) => (
            <div key={step.num} className="flex gap-6 items-start">
              <div
                className="flex-shrink-0 w-12 h-12 rounded-md flex items-center justify-center text-sm font-bold"
                style={{ background: "#FEF3C7", color: "#B45309" }}
              >
                {step.num}
              </div>
              <div className="pt-1">
                <h3 className="font-semibold mb-1" style={{ color: "var(--text)" }}>{step.title}</h3>
                <p className="text-sm" style={{ color: "var(--text-muted)" }}>{step.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* ── Latest Guides (SEO / GEO / AEO) ── */}
      <section className="px-6 py-16 max-w-6xl mx-auto">
        <div className="flex flex-wrap items-end justify-between gap-4 mb-8">
          <h2 className="text-3xl font-bold" style={{ color: "var(--text)" }}>Job search &amp; ATS guides</h2>
          <a href="/blog" className="text-sm font-semibold hover:underline" style={{ color: "var(--primary)" }}>
            Read all guides →
          </a>
        </div>
        <div className="grid md:grid-cols-3 gap-6">
          {BLOG_POSTS.map((post) => (
            <a
              key={post.slug}
              href={`/blog/${post.slug}`}
              className="rounded-xl p-6 transition hover:shadow-md block"
              style={{ background: "var(--surface)", border: "1px solid var(--border)", boxShadow: "var(--shadow-e1)" }}
            >
              <span className="text-xs font-semibold" style={{ color: "var(--primary)" }}>{post.category}</span>
              <h3 className="font-bold text-base mt-1.5 mb-2" style={{ color: "var(--text)" }}>{post.title}</h3>
              <p className="text-sm line-clamp-3" style={{ color: "var(--text-muted)" }}>{post.description}</p>
            </a>
          ))}
        </div>
      </section>

      {/* ── FAQ — the honest answers people check before trusting a job tool ── */}
      <section className="px-6 py-16 max-w-3xl mx-auto">
        <div className="flex items-end justify-between gap-4 mb-10">
          <h2 className="text-3xl font-bold" style={{ color: "var(--text)" }}>Common questions</h2>
          <a href="/faq" className="text-sm font-semibold hover:underline" style={{ color: "var(--primary)" }}>
            All FAQs →
          </a>
        </div>
        <div className="space-y-4">
          {FAQS.slice(0, 5).map((f) => (
            <details
              key={f.q}
              className="group rounded-lg px-5 py-4"
              style={{ background: "var(--surface)", border: "1px solid var(--border)" }}
            >
              <summary className="cursor-pointer font-semibold text-sm list-none flex items-center justify-between" style={{ color: "var(--text)" }}>
                {f.q}
                <span className="transition group-open:rotate-45 text-lg leading-none" style={{ color: "var(--text-muted)" }}>+</span>
              </summary>
              <p className="mt-3 text-sm leading-relaxed" style={{ color: "var(--text-muted)" }}>{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      {/* ── Footer CTA ── */}
      <section className="text-center px-6 py-20">
        <h2 className="text-3xl md:text-4xl font-bold mb-4" style={{ color: "var(--text)" }}>
          Stop scrolling job boards.<br />
          <span className="text-gradient">Start getting hired.</span>
        </h2>
        <p className="mb-8" style={{ color: "var(--text-muted)" }}>Free during beta. No credit card required.</p>
        <a
          href="/signup"
          className="inline-flex items-center justify-center gap-2 px-8 py-4 rounded-md font-semibold text-white text-lg transition hover:opacity-90"
          style={{ background: "var(--primary)", boxShadow: "var(--shadow-e1)" }}
        >
          Get Early Access
          <ArrowRight size={18} strokeWidth={2} />
        </a>
      </section>

      <PublicFooter />
    </main>
  );
}
