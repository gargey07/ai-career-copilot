import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { BRAND_NAME, CONTACT_EMAIL, POWERED_BY_NAME, POWERED_BY_URL, SITE_URL } from "@/lib/brand";

const inter = Inter({ subsets: ["latin"] });

const TITLE = `${BRAND_NAME} — Wake up to tailored jobs every morning | Powered by ${POWERED_BY_NAME}`;
const DESCRIPTION =
  "AI Career Copilot (powered by dctwu.com) automatically discovers relevant jobs, tailors your resume with AI, lets you edit with live match %, and exports clean ATS PDFs — 100% free.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: TITLE,
    template: `%s | ${BRAND_NAME}`,
  },
  description: DESCRIPTION,
  keywords: [
    "AI resume builder",
    "ATS resume optimizer",
    "job search automation",
    "AI job matching",
    "tailored resume PDF",
    "live resume match score",
    "dctwu",
  ],
  authors: [{ name: POWERED_BY_NAME, url: POWERED_BY_URL }],
  creator: POWERED_BY_NAME,
  publisher: POWERED_BY_NAME,
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-snippet": -1,
      "max-image-preview": "large",
    },
  },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: SITE_URL,
    siteName: BRAND_NAME,
    type: "website",
    locale: "en_IN",
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
  },
};

const JSON_LD = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      name: POWERED_BY_NAME,
      url: POWERED_BY_URL,
      email: CONTACT_EMAIL,
    },
    {
      "@type": "SoftwareApplication",
      name: BRAND_NAME,
      applicationCategory: "BusinessApplication",
      operatingSystem: "Web",
      url: SITE_URL,
      description: DESCRIPTION,
      offers: {
        "@type": "Offer",
        price: "0",
        priceCurrency: "USD",
      },
      publisher: {
        "@type": "Organization",
        name: POWERED_BY_NAME,
        url: POWERED_BY_URL,
      },
    },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="scroll-smooth">
      <head>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(JSON_LD) }}
        />
      </head>
      <body className={`${inter.className} antialiased`} style={{ background: "#F8FAFC", color: "#0F2F3A" }}>
        {children}
      </body>
    </html>
  );
}
