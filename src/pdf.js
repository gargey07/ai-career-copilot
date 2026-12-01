import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

function safeAscii(text) {
  return (text || "")
    .replace(/\u2014|\u2013|\u2212/g, "-")
    .replace(/\u2022/g, "-")
    .replace(/\u25b8/g, ">")
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201c|\u201d/g, '"')
    .replace(/\u2026/g, "...")
    .replace(/\u00a0/g, " ")
    .replace(/\u20b9/g, "Rs. ")
    .replace(/[^\x20-\x7E\n]/g, "");
}

function shortLink(url) {
  return (url || "").trim().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "");
}

export function parseResumeSections(resumeText) {
  const headers = {
    SUMMARY: "summary",
    "PROFESSIONAL SUMMARY": "summary",
    PROFILE: "summary",
    "PROFESSIONAL EXPERIENCE": "experience",
    EXPERIENCE: "experience",
    "WORK EXPERIENCE": "experience",
    PROJECTS: "projects",
    "KEY PROJECTS": "projects",
    "SELECTED PROJECTS": "projects",
    SKILLS: "skills",
    "TECHNICAL SKILLS": "skills",
    "CORE SKILLS": "skills",
    EDUCATION: "education",
    CERTIFICATIONS: "certifications",
    CERTIFICATES: "certifications",
    ACHIEVEMENTS: "certifications",
  };

  const sections = {
    summary: [],
    experience: [],
    projects: [],
    skills: [],
    education: [],
    certifications: [],
  };
  let current = "summary";
  for (const raw of (resumeText || "").split("\n")) {
    const upper = raw.trim().toUpperCase().replace(/:$/, "");
    if (headers[upper]) {
      current = headers[upper];
    } else if (raw.trim()) {
      sections[current].push(raw.trim());
    }
  }
  return sections;
}

function wrapText(text, font, size, maxWidth) {
  const words = safeAscii(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      line = candidate;
    } else {
      if (line) lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

function hexToRgb(hex, fallback) {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(String(hex || "").trim());
  if (!m) return fallback;
  return rgb(parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255);
}

export async function renderResumePdfBytes({
  userName = "Applicant",
  userEmail = "",
  jobTitle = "",
  resumeText = "",
  templateName = "professional",
  customStyle = null,
  targetRole = "",
  userLocation = "",
  linkedinUrl = "",
  portfolioUrl = "",
  githubUrl = "",
}) {
  const style = ["professional", "modern", "classic", "minimal", "custom"].includes(templateName)
    ? templateName
    : "professional";

  const pdfDoc = await PDFDocument.create();
  const isCustom = style === "custom" && customStyle && typeof customStyle === "object";
  const isSerif = isCustom
    ? customStyle.font_style === "serif"
    : style === "professional" || style === "classic";
  const fontRegular = await pdfDoc.embedFont(isSerif ? StandardFonts.TimesRoman : StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(isSerif ? StandardFonts.TimesRomanBold : StandardFonts.HelveticaBold);
  const fontItalic = await pdfDoc.embedFont(isSerif ? StandardFonts.TimesRomanItalic : StandardFonts.HelveticaOblique);

  const A4_W = 595.28;
  const A4_H = 841.89;
  const marginX = 46;
  const marginY = 42;
  const contentW = A4_W - marginX * 2;

  const accent = isCustom
    ? hexToRgb(customStyle.accent_color, rgb(0.12, 0.25, 0.54))
    : style === "modern"
    ? rgb(0.19, 0.17, 0.39)
    : style === "minimal"
    ? rgb(0.71, 0.33, 0.04)
    : rgb(0.07, 0.07, 0.07);
  const bodyColor = rgb(0.1, 0.12, 0.16);
  const mutedColor = rgb(0.38, 0.42, 0.48);

  let page = pdfDoc.addPage([A4_W, A4_H]);
  let y = A4_H - marginY;

  const ensureSpace = (needed) => {
    if (y - needed < marginY) {
      page = pdfDoc.addPage([A4_W, A4_H]);
      y = A4_H - marginY;
    }
  };

  const contacts = [userEmail, userLocation, shortLink(linkedinUrl), shortLink(portfolioUrl), shortLink(githubUrl)]
    .map(safeAscii)
    .filter(Boolean);
  const safeName = safeAscii(userName || "Applicant");
  const safeRole = safeAscii(targetRole || jobTitle || "");

  const headerMode = isCustom
    ? customStyle.header_style || "clean"
    : style === "modern"
    ? "banner"
    : style === "classic"
    ? "centered"
    : "clean";

  // Header
  if (headerMode === "banner") {
    const bannerBg = isCustom ? hexToRgb(customStyle.header_bg, rgb(0.12, 0.11, 0.29)) : rgb(0.12, 0.11, 0.29);
    const bannerFg = isCustom ? hexToRgb(customStyle.header_text, rgb(1, 1, 1)) : rgb(1, 1, 1);
    const contactLine = contacts.join("  |  ");
    const contactLines = contactLine ? wrapText(contactLine, fontRegular, 9, contentW) : [];
    const bannerH = 44 + (safeRole ? 16 : 0) + contactLines.length * 13;
    page.drawRectangle({ x: 0, y: A4_H - bannerH, width: A4_W, height: bannerH, color: bannerBg });
    let hy = A4_H - 30;
    page.drawText(safeName, { x: marginX, y: hy, size: 20, font: fontBold, color: bannerFg });
    hy -= 16;
    if (safeRole) {
      page.drawText(safeRole.toUpperCase(), { x: marginX, y: hy, size: 10, font: fontRegular, color: bannerFg });
      hy -= 14;
    }
    for (const cl of contactLines) {
      page.drawText(cl, { x: marginX, y: hy, size: 9, font: fontRegular, color: bannerFg });
      hy -= 12;
    }
    y = A4_H - bannerH - 18;
  } else if (headerMode === "centered") {
    const drawCentered = (txt, size, font, color) => {
      const w = font.widthOfTextAtSize(txt, size);
      page.drawText(txt, { x: Math.max(marginX, (A4_W - w) / 2), y, size, font, color });
    };
    drawCentered(safeName, 19, fontBold, bodyColor);
    y -= 16;
    if (safeRole) {
      drawCentered(safeRole, 10.5, fontItalic, mutedColor);
      y -= 14;
    }
    if (contacts.length) {
      for (const cl of wrapText(contacts.join("  |  "), fontRegular, 9, contentW)) {
        drawCentered(cl, 9, fontRegular, mutedColor);
        y -= 12;
      }
    }
    y -= 4;
    page.drawLine({ start: { x: marginX, y }, end: { x: A4_W - marginX, y }, thickness: 1, color: accent });
    y -= 14;
  } else {
    page.drawText(safeName, { x: marginX, y, size: 19, font: fontBold, color: bodyColor });
    y -= 16;
    if (safeRole) {
      page.drawText(safeRole, { x: marginX, y, size: 10.5, font: fontItalic, color: mutedColor });
      y -= 14;
    }
    if (contacts.length) {
      for (const cl of wrapText(contacts.join("  |  "), fontRegular, 9, contentW)) {
        page.drawText(cl, { x: marginX, y, size: 9, font: fontRegular, color: mutedColor });
        y -= 12;
      }
    }
    y -= 4;
    page.drawLine({ start: { x: marginX, y }, end: { x: A4_W - marginX, y }, thickness: 0.75, color: accent });
    y -= 14;
  }

  const drawHeading = (title) => {
    ensureSpace(28);
    y -= 8;
    page.drawText(safeAscii(title.toUpperCase()), { x: marginX, y, size: 10.5, font: fontBold, color: accent });
    y -= 5;
    page.drawLine({ start: { x: marginX, y }, end: { x: A4_W - marginX, y }, thickness: 0.5, color: accent });
    y -= 13;
  };

  const drawParagraph = (text, { size = 10, font = fontRegular, color = bodyColor, indent = 0, lineGap = 14 } = {}) => {
    const lines = wrapText(text, font, size, contentW - indent);
    for (const l of lines) {
      ensureSpace(lineGap + 4);
      page.drawText(l, { x: marginX + indent, y, size, font, color });
      y -= lineGap;
    }
  };

  const sections = parseResumeSections(resumeText);

  if (sections.summary.length) {
    drawHeading("Professional Summary");
    drawParagraph(sections.summary.join(" "));
    y -= 4;
  }

  if (sections.experience.length) {
    drawHeading("Professional Experience");
    for (const line of sections.experience) {
      if (line.includes("|") && !/^[-•▸*]/.test(line)) {
        const [title = "", company = "", dates = ""] = line.split("|").map((s) => s.trim());
        y -= 3;
        ensureSpace(28);
        drawParagraph(title, { size: 10.5, font: fontBold, lineGap: 14 });
        const meta = [company, dates].filter(Boolean).join("  ·  ");
        if (meta) drawParagraph(meta, { size: 9.5, font: fontItalic, color: mutedColor, lineGap: 13 });
      } else {
        const clean = line.replace(/^[-•▸*]\s*/, "");
        drawParagraph(`- ${clean}`, { size: 9.8, indent: 10, lineGap: 13.5 });
      }
    }
    y -= 4;
  }

  if (sections.projects.length) {
    drawHeading("Projects");
    for (const line of sections.projects) {
      if (line.includes("|") && !/^[-•▸*]/.test(line)) {
        const [name = "", tech = "", meta = ""] = line.split("|").map((s) => s.trim());
        y -= 2;
        ensureSpace(24);
        drawParagraph([name, meta].filter(Boolean).join("  ·  "), { size: 10.2, font: fontBold, lineGap: 14 });
        if (tech) drawParagraph(tech, { size: 9.4, font: fontItalic, color: mutedColor, lineGap: 13 });
      } else {
        const clean = line.replace(/^[-•▸*]\s*/, "");
        drawParagraph(`- ${clean}`, { size: 9.8, indent: 10, lineGap: 13.5 });
      }
    }
    y -= 4;
  }

  if (sections.skills.length) {
    drawHeading("Skills");
    for (const line of sections.skills) {
      if (line.includes(":")) {
        const idx = line.indexOf(":");
        const label = safeAscii(line.slice(0, idx + 1));
        const val = safeAscii(line.slice(idx + 1).trim());
        ensureSpace(16);
        const labelW = fontBold.widthOfTextAtSize(`${label} `, 9.8);
        page.drawText(`${label} `, { x: marginX, y, size: 9.8, font: fontBold, color: bodyColor });
        const valLines = wrapText(val, fontRegular, 9.8, contentW - labelW);
        page.drawText(valLines[0] || "", { x: marginX + labelW, y, size: 9.8, font: fontRegular, color: bodyColor });
        y -= 14;
        for (const extra of valLines.slice(1)) {
          ensureSpace(14);
          page.drawText(extra, { x: marginX, y, size: 9.8, font: fontRegular, color: bodyColor });
          y -= 14;
        }
      } else {
        drawParagraph(line, { size: 9.8, lineGap: 14 });
      }
    }
    y -= 4;
  }

  if (sections.education.length) {
    drawHeading("Education");
    for (const line of sections.education) {
      if (line.includes("|")) {
        const [degree = "", school = "", year = ""] = line.split("|").map((s) => s.trim());
        ensureSpace(24);
        drawParagraph([degree, year].filter(Boolean).join("  ·  "), { size: 10.2, font: fontBold, lineGap: 14 });
        if (school) drawParagraph(school, { size: 9.5, font: fontItalic, color: mutedColor, lineGap: 13 });
      } else {
        drawParagraph(line, { size: 9.8, lineGap: 14 });
      }
    }
  }

  if (sections.certifications.length) {
    drawHeading("Certifications");
    for (const line of sections.certifications) {
      drawParagraph(`- ${line.replace(/^[-•▸*]\s*/, "")}`, { size: 9.8, indent: 10, lineGap: 13.5 });
    }
  }

  return await pdfDoc.save();
}

export function renderResumeHtml({
  userName = "Applicant",
  userEmail = "",
  jobTitle = "",
  resumeText = "",
  templateName = "modern",
  userLocation = "",
}) {
  const esc = (s) =>
    String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  const sections = parseResumeSections(resumeText);
  const accent = templateName === "modern" ? "#302B63" : templateName === "minimal" ? "#D97706" : "#111827";

  return `<!doctype html><html><head><meta charset="utf-8"><style>
    body{font-family:system-ui,-apple-system,sans-serif;margin:0;padding:28px;color:#0F2F3A;line-height:1.5;font-size:13px;}
    h1{margin:0;font-size:22px;color:${accent};}
    .sub{color:#64748B;font-size:12px;margin:4px 0 16px;}
    h2{font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:${accent};border-bottom:1px solid #E5E7EB;padding-bottom:4px;margin:16px 0 8px;}
    p,li{margin:4px 0;} ul{padding-left:18px;margin:4px 0;}
  </style></head><body>
    <h1>${esc(userName)}</h1>
    <div class="sub">${esc([jobTitle, userEmail, userLocation].filter(Boolean).join(" · "))}</div>
    ${sections.summary.length ? `<h2>Summary</h2><p>${esc(sections.summary.join(" "))}</p>` : ""}
    ${sections.experience.length ? `<h2>Experience</h2>${sections.experience.map((l) => `<p>${esc(l)}</p>`).join("")}` : ""}
    ${sections.projects.length ? `<h2>Projects</h2>${sections.projects.map((l) => `<p>${esc(l)}</p>`).join("")}` : ""}
    ${sections.skills.length ? `<h2>Skills</h2>${sections.skills.map((l) => `<p>${esc(l)}</p>`).join("")}` : ""}
    ${sections.education.length ? `<h2>Education</h2>${sections.education.map((l) => `<p>${esc(l)}</p>`).join("")}` : ""}
  </body></html>`;
}
