import type { Metadata } from "next";
import { PublicHeader, PublicFooter } from "@/components/PublicChrome";
import { BRAND_NAME, CONTACT_EMAIL, POWERED_BY_NAME, POWERED_BY_URL } from "@/lib/brand";

export const metadata: Metadata = {
  title: "About — Built by dctwu.com",
  description:
    "Learn about AI Career Copilot, powered by dctwu.com — our mission to make job hunting honest, fast, and accessible for everyone.",
};

export default function AboutPage() {
  return (
    <main className="min-h-screen flex flex-col" style={{ background: "var(--bg)", color: "var(--text)" }}>
      <PublicHeader />

      <section className="px-6 py-16 max-w-3xl mx-auto flex-1 w-full space-y-6">
        <h1 className="text-4xl font-extrabold">About {BRAND_NAME}</h1>
        <p className="text-lg leading-relaxed" style={{ color: "var(--text-muted)" }}>
          {BRAND_NAME} is a{" "}
          <a href={POWERED_BY_URL} target="_blank" rel="noopener noreferrer" className="underline font-semibold" style={{ color: "var(--text)" }}>
            {POWERED_BY_NAME}
          </a>{" "}
          product built to take the daily grind out of job searching.
        </p>

        <div className="rounded-xl p-6 space-y-3" style={{ background: "var(--surface)", border: "1px solid var(--border)" }}>
          <h2 className="text-xl font-bold">Our Principles</h2>
          <ul className="list-disc pl-5 space-y-2 text-sm leading-relaxed" style={{ color: "var(--text-muted)" }}>
            <li><strong>Honesty over hype:</strong> We never invent fake experience or promise guaranteed interviews.</li>
            <li><strong>User control:</strong> Every AI-tailored resume can be edited in your browser with live keyword match feedback before you download the PDF.</li>
            <li><strong>Free & accessible:</strong> Designed to run lean on serverless infrastructure so job seekers can use it without paywalls.</li>
          </ul>
        </div>

        <p className="text-sm" style={{ color: "var(--text-muted)" }}>
          Questions, partnerships, or feedback? Reach us at{" "}
          <a href={`mailto:${CONTACT_EMAIL}`} className="underline font-semibold" style={{ color: "var(--primary)" }}>
            {CONTACT_EMAIL}
          </a>.
        </p>
      </section>

      <PublicFooter />
    </main>
  );
}
