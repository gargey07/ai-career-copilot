import type { Metadata } from "next";
import { PublicHeader, PublicFooter } from "@/components/PublicChrome";
import { FAQS } from "@/lib/content";

export const metadata: Metadata = {
  title: "FAQ — Frequently Asked Questions",
  description:
    "Clear answers about AI Career Copilot (powered by dctwu.com): pricing, resume privacy, live match % editing, and how AI tailoring works.",
};

const FAQ_JSON_LD = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: FAQS.map((item) => ({
    "@type": "Question",
    name: item.q,
    acceptedAnswer: {
      "@type": "Answer",
      text: item.a,
    },
  })),
};

export default function FaqPage() {
  return (
    <main className="min-h-screen flex flex-col" style={{ background: "var(--bg)", color: "var(--text)" }}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(FAQ_JSON_LD) }}
      />
      <PublicHeader />

      <section className="px-6 pt-16 pb-10 max-w-3xl mx-auto text-center">
        <h1 className="text-4xl font-extrabold mb-3">Frequently Asked Questions</h1>
        <p className="text-base" style={{ color: "var(--text-muted)" }}>
          Straightforward answers about how AI Career Copilot works, how your data is protected, and why it is free.
        </p>
      </section>

      <section className="px-6 pb-16 max-w-3xl mx-auto flex-1 w-full space-y-4">
        {FAQS.map((item) => (
          <article
            key={item.q}
            className="rounded-xl p-6"
            style={{ background: "var(--surface)", border: "1px solid var(--border)", boxShadow: "var(--shadow-e1)" }}
          >
            <span className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--primary)" }}>
              {item.category}
            </span>
            <h2 className="text-lg font-bold mt-1 mb-2">{item.q}</h2>
            <p className="text-sm leading-relaxed" style={{ color: "var(--text-muted)" }}>
              {item.a}
            </p>
          </article>
        ))}
      </section>

      <PublicFooter />
    </main>
  );
}
