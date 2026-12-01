import type { Metadata } from "next";
import { ArrowRight } from "lucide-react";
import { PublicHeader, PublicFooter } from "@/components/PublicChrome";
import { BLOG_POSTS } from "@/lib/content";

export const metadata: Metadata = {
  title: "Blog & Job Search Guides",
  description:
    "Practical guides on ATS resume optimization, tailoring your resume for each job, and automated job matching by AI Career Copilot (dctwu.com).",
};

export default function BlogIndexPage() {
  return (
    <main className="min-h-screen flex flex-col" style={{ background: "var(--bg)", color: "var(--text)" }}>
      <PublicHeader />

      <section className="px-6 pt-16 pb-10 max-w-4xl mx-auto text-center">
        <h1 className="text-4xl font-extrabold mb-3">Job Search & ATS Guides</h1>
        <p className="text-base max-w-2xl mx-auto" style={{ color: "var(--text-muted)" }}>
          Clear, practical advice on beating Applicant Tracking Systems, writing stronger bullets, and applying smarter.
        </p>
      </section>

      <section className="px-6 pb-16 max-w-4xl mx-auto flex-1 w-full space-y-5">
        {BLOG_POSTS.map((post) => (
          <article
            key={post.slug}
            className="rounded-xl p-6 transition hover:shadow-md"
            style={{ background: "var(--surface)", border: "1px solid var(--border)", boxShadow: "var(--shadow-e1)" }}
          >
            <div className="flex flex-wrap items-center gap-3 text-xs mb-2" style={{ color: "var(--text-muted)" }}>
              <span className="font-semibold" style={{ color: "var(--primary)" }}>{post.category}</span>
              <span>·</span>
              <span>{post.publishedAt}</span>
              <span>·</span>
              <span>{post.readTime}</span>
            </div>
            <h2 className="text-xl font-bold mb-2">
              <a href={`/blog/${post.slug}`} className="hover:underline">
                {post.title}
              </a>
            </h2>
            <p className="text-sm leading-relaxed mb-4" style={{ color: "var(--text-muted)" }}>
              {post.description}
            </p>
            <a
              href={`/blog/${post.slug}`}
              className="inline-flex items-center gap-1.5 text-sm font-semibold hover:underline"
              style={{ color: "var(--primary)" }}
            >
              Read guide <ArrowRight size={15} />
            </a>
          </article>
        ))}
      </section>

      <PublicFooter />
    </main>
  );
}
