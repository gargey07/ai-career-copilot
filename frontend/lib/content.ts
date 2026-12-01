export interface FaqItem {
  q: string;
  a: string;
  category: "Product" | "Privacy & AI" | "Pricing & Emails";
}

export interface BlogPost {
  slug: string;
  title: string;
  description: string;
  publishedAt: string;
  readTime: string;
  category: string;
  sections: { heading: string; paragraphs: string[] }[];
}

export const FAQS: FaqItem[] = [
  {
    category: "Pricing & Emails",
    q: "Is AI Career Copilot really free?",
    a: "Yes — it is 100% free during the beta, with no credit card and no trial countdown. Powered by dctwu.com, the platform runs on serverless infrastructure so job seekers can use it at zero cost.",
  },
  {
    category: "Privacy & AI",
    q: "Does the AI make things up on my resume?",
    a: "No. The AI only rearranges, rephrases, and highlights experience and skills that are already in your resume to match each job description. It never invents jobs, degrees, or fake skills.",
  },
  {
    category: "Product",
    q: "Can I edit my tailored resume before downloading the PDF?",
    a: "Yes. On your dashboard, click Edit Resume on any matched job. You will see a live job-profile match percentage update as you type, along with matched and missing keywords, and you can click Save & Download PDF anytime.",
  },
  {
    category: "Privacy & AI",
    q: "What do you do with my resume and personal data?",
    a: "Your resume is stored privately and used only to match jobs and tailor your applications. We never sell your data or share it with third-party recruiters. Deleting your account removes your data.",
  },
  {
    category: "Product",
    q: "Are the job listings verified?",
    a: "Jobs are collected from public job boards (such as Adzuna, Remotive, Greenhouse, and Jobicy). Always double-check listing details and company legitimacy on the source board before applying.",
  },
  {
    category: "Pricing & Emails",
    q: "Can I stop or pause the morning digest emails?",
    a: "Yes. Every email includes a one-click unsubscribe link. Unsubscribing stops emails only — your matched jobs and tailored resumes keep updating on your dashboard.",
  },
];

export const BLOG_POSTS: BlogPost[] = [
  {
    slug: "how-to-beat-ats-filters-without-keyword-stuffing",
    title: "How to Beat ATS Filters Without Keyword Stuffing",
    description:
      "Learn how Applicant Tracking Systems (ATS) parse your resume PDF, why clean formatting matters, and how to mirror job keywords naturally.",
    publishedAt: "2026-11-27",
    readTime: "4 min read",
    category: "ATS & Resumes",
    sections: [
      {
        heading: "Why clean structure beats fancy graphics",
        paragraphs: [
          "Most Applicant Tracking Systems convert your PDF into plain text before a recruiter ever sees it. Multi-column tables, text inside images, and tiny squished fonts often break reading order.",
          "Using clear section headings—SUMMARY, PROFESSIONAL EXPERIENCE, PROJECTS, SKILLS, and EDUCATION—with generous spacing ensures both ATS parsers and human reviewers read your achievements effortlessly.",
        ],
      },
      {
        heading: "Mirror the job description honestly",
        paragraphs: [
          "If a job posting asks for 'REST APIs' and 'PostgreSQL', make sure those exact terms appear in your experience bullets or skills section when you actually have that experience.",
          "With AI Career Copilot's live Resume Editor, you can check your job-profile match percentage in real time and spot missing keywords before downloading your PDF.",
        ],
      },
    ],
  },
  {
    slug: "why-tailoring-your-resume-for-every-job-matters",
    title: "Why Tailoring Your Resume for Every Job Increases Callbacks",
    description:
      "Sending the exact same generic resume to 50 companies rarely works. Here is how to tailor in under 2 minutes per role.",
    publishedAt: "2026-11-27",
    readTime: "3 min read",
    category: "Job Search Strategy",
    sections: [
      {
        heading: "Recruiters scan for relevance in 6 seconds",
        paragraphs: [
          "When a hiring manager opens your resume, they immediately look for proof that you have solved problems similar to their open role. Putting your most relevant skills and project outcomes first makes that match obvious.",
        ],
      },
      {
        heading: "Automate the busywork, keep human control",
        paragraphs: [
          "AI Career Copilot collects fresh roles daily, ranks them by profile fit, and drafts a tailored resume for your top matches. You can review, tweak any bullet in the live editor, and download a clean PDF ready to submit.",
        ],
      },
    ],
  },
  {
    slug: "how-ai-career-copilot-matches-jobs-without-hallucinations",
    title: "How AI Career Copilot Matches You to Jobs Without Making Things Up",
    description:
      "A transparent look at how dctwu.com's AI Career Copilot combines vector embeddings, experience gates, and grounded resume tailoring.",
    publishedAt: "2026-11-27",
    readTime: "4 min read",
    category: "Inside the Product",
    sections: [
      {
        heading: "Semantic matching + strict experience gates",
        paragraphs: [
          "Instead of matching only exact job titles, AI Career Copilot uses vector similarity to understand your skills, tools, and domain—while filtering out roles that require far more years of experience than your profile.",
        ],
      },
      {
        heading: "Zero-invention guarantee",
        paragraphs: [
          "Every tailored resume is grounded strictly in the facts from your uploaded profile. You always have the final say with our live Resume Editor and instant PDF regeneration.",
        ],
      },
    ],
  },
];
