import { BrandMark } from "./BrandMark";
import { NavCta } from "./NavCta";
import { AiDisclosure } from "./AiDisclosure";
import { BRAND_NAME, CONTACT_EMAIL, POWERED_BY_NAME, POWERED_BY_URL } from "@/lib/brand";

const NAV_LINKS = [
  { href: "/features", label: "Features" },
  { href: "/faq", label: "FAQ" },
  { href: "/blog", label: "Blog" },
  { href: "/about", label: "About" },
];

export function PublicHeader() {
  return (
    <header
      className="sticky top-0 z-30 backdrop-blur-xl"
      style={{
        background: "rgba(248, 250, 252, 0.85)",
        borderBottom: "1px solid rgba(229, 231, 235, 0.85)",
      }}
    >
      <nav className="flex flex-wrap items-center justify-between gap-4 px-6 py-3.5 max-w-6xl mx-auto">
        <BrandMark />

        <div
          className="hidden md:flex items-center gap-1 p-1 rounded-full"
          style={{ background: "var(--surface)", border: "1px solid var(--border)" }}
        >
          {NAV_LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="px-4 py-1.5 rounded-full text-xs font-semibold transition-all hover:bg-[var(--surface-muted)]"
              style={{ color: "var(--text-muted)" }}
            >
              {link.label}
            </a>
          ))}
        </div>

        <div className="flex md:hidden items-center gap-4 text-xs font-semibold">
          {NAV_LINKS.map((link) => (
            <a key={link.href} href={link.href} style={{ color: "var(--text-muted)" }}>
              {link.label}
            </a>
          ))}
        </div>

        <NavCta />
      </nav>
    </header>
  );
}

export function PublicFooter() {
  return (
    <footer
      className="mt-12 px-6 pt-14 pb-10"
      style={{
        background: "var(--surface)",
        borderTop: "1px solid var(--border)",
        color: "var(--text-muted)",
      }}
    >
      <div className="max-w-6xl mx-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8 pb-10" style={{ borderBottom: "1px solid var(--border)" }}>
        <div className="space-y-3">
          <BrandMark />
          <p className="text-xs leading-relaxed">
            Automated daily job discovery, grounded AI resume tailoring, and live match % editing.
          </p>
          <p className="text-xs font-semibold" style={{ color: "var(--text)" }}>
            Powered by{" "}
            <a href={POWERED_BY_URL} target="_blank" rel="noopener noreferrer" className="underline hover:opacity-80">
              {POWERED_BY_NAME}
            </a>
          </p>
        </div>

        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider mb-3" style={{ color: "var(--text)" }}>
            Product
          </h3>
          <ul className="space-y-2 text-xs font-medium">
            <li><a href="/features" className="hover:underline">Features</a></li>
            <li><a href="/signup" className="hover:underline">Get Started Free</a></li>
            <li><a href="/login" className="hover:underline">Sign In</a></li>
            <li><a href="/dashboard" className="hover:underline">Dashboard</a></li>
          </ul>
        </div>

        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider mb-3" style={{ color: "var(--text)" }}>
            Resources
          </h3>
          <ul className="space-y-2 text-xs font-medium">
            <li><a href="/blog" className="hover:underline">ATS &amp; Job Guides</a></li>
            <li><a href="/faq" className="hover:underline">FAQ</a></li>
            <li><a href="/about" className="hover:underline">About {BRAND_NAME}</a></li>
            <li><a href="/llms.txt" className="hover:underline">AI Summary (llms.txt)</a></li>
          </ul>
        </div>

        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider mb-3" style={{ color: "var(--text)" }}>
            Contact &amp; Support
          </h3>
          <ul className="space-y-2 text-xs font-medium">
            <li>
              <a href={`mailto:${CONTACT_EMAIL}`} className="hover:underline" style={{ color: "var(--primary)" }}>
                {CONTACT_EMAIL}
              </a>
            </li>
            <li>
              <a href={POWERED_BY_URL} target="_blank" rel="noopener noreferrer" className="hover:underline">
                dctwu.com
              </a>
            </li>
            <li className="text-[11px] opacity-80">Free during Beta · No credit card</li>
          </ul>
        </div>
      </div>

      <div className="max-w-6xl mx-auto pt-6 flex flex-col md:flex-row items-center justify-between gap-4 text-xs">
        <span>© {new Date().getFullYear()} {BRAND_NAME} · Powered by {POWERED_BY_NAME}</span>
        <AiDisclosure />
      </div>
    </footer>
  );
}
