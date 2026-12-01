import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { PublicHeader, PublicFooter } from "@/components/PublicChrome";
import { BLOG_POSTS } from "@/lib/content";
import { POWERED_BY_NAME, SITE_URL } from "@/lib/brand";

export function generateStaticParams() {
  return BLOG_POSTS.map((post) => ({ slug: post.slug }));
}

export function generateMetadata({ params }: { params: { slug: string } }): Metadata {
  const post = BLOG_POSTS.find((p) => p.slug === params.slug);
  if (!post) return {};
  return {
    title: post.title,
    description: post.description,
    openGraph: {
      title: post.title,
      description: post.description,
      type: "article",
      url: `${SITE_URL}/blog/${post.slug}`,
      publishedTime: post.publishedAt,
    },
  };
}

export default function BlogPostPage({ params }: { params: { slug: string } }) {
  const post = BLOG_POSTS.find((p) => p.slug === params.slug);
  if (!post) notFound();

  const articleJsonLd = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: post.title,
    description: post.description,
    datePublished: post.publishedAt,
    author: { "@type": "Organization", name: POWERED_BY_NAME },
    publisher: { "@type": "Organization", name: POWERED_BY_NAME },
    mainEntityOfPage: `${SITE_URL}/blog/${post.slug}`,
  };

  return (
    <main className="min-h-screen flex flex-col" style={{ background: "var(--bg)", color: "var(--text)" }}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(articleJsonLd) }}
      />
      <PublicHeader />

      <article className="px-6 py-14 max-w-3xl mx-auto flex-1 w-full">
        <a href="/blog" className="inline-flex items-center gap-1.5 text-sm font-medium mb-6 hover:underline" style={{ color: "var(--text-muted)" }}>
          <ArrowLeft size={15} /> All guides
        </a>

        <div className="flex flex-wrap items-center gap-3 text-xs mb-3" style={{ color: "var(--text-muted)" }}>
          <span className="font-semibold" style={{ color: "var(--primary)" }}>{post.category}</span>
          <span>·</span>
          <span>{post.publishedAt}</span>
          <span>·</span>
          <span>{post.readTime}</span>
        </div>

        <h1 className="text-3xl md:text-4xl font-extrabold leading-tight mb-4">{post.title}</h1>
        <p className="text-lg mb-10" style={{ color: "var(--text-muted)" }}>{post.description}</p>

        <div className="space-y-8">
          {post.sections.map((sec) => (
            <section key={sec.heading}>
              <h2 className="text-xl font-bold mb-3">{sec.heading}</h2>
              <div className="space-y-3 text-base leading-relaxed" style={{ color: "var(--text-muted)" }}>
                {sec.paragraphs.map((p, i) => (
                  <p key={i}>{p}</p>
                ))}
              </div>
            </section>
          ))}
        </div>

        <div
          className="mt-12 rounded-xl p-6 flex flex-wrap items-center justify-between gap-4"
          style={{ background: "var(--surface)", border: "1px solid var(--border)" }}
        >
          <div>
            <h3 className="font-bold text-base">Ready to try it on your own resume?</h3>
            <p className="text-sm" style={{ color: "var(--text-muted)" }}>
              Upload once, get matched jobs daily, and edit with live match %.
            </p>
          </div>
          <a
            href="/signup"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold text-white transition hover:opacity-90"
            style={{ background: "var(--primary)" }}
          >
            Get started free <ArrowRight size={16} />
          </a>
        </div>
      </article>

      <PublicFooter />
    </main>
  );
}
