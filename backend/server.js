require("dotenv").config();
const express    = require("express");
const cors       = require("cors");
const nodemailer = require("nodemailer");

const app  = express();
const PORT = process.env.PORT || 3001;
const startTime = Date.now();

// ── Email configuration ──
const MAIL_USER = (process.env.MAIL_USER || "").trim();
const MAIL_PASS = (process.env.MAIL_PASS || "").replace(/\s+/g, "");

const isMailConfigured =
  MAIL_USER.length > 0 &&
  MAIL_USER !== "your_gmail@gmail.com" &&
  MAIL_PASS.length >= 16;

if (!isMailConfigured) {
  console.warn("⚠️  [EMAIL] MAIL_USER / MAIL_PASS not configured in .env");
  console.warn("   → See backend/.env.example for setup instructions");
}

// ── Rate Limiting (simple in-memory) ──
const RATE_LIMIT_WINDOW = 60_000;
const RATE_LIMIT_MAX    = 10;
const rateLimitStore    = new Map();

setInterval(() => {
  const now = Date.now();
  for (const [ip, data] of rateLimitStore) {
    if (now - data.windowStart > RATE_LIMIT_WINDOW * 2) {
      rateLimitStore.delete(ip);
    }
  }
}, 5 * 60_000);

function checkRateLimit(ip) {
  const now = Date.now();
  const data = rateLimitStore.get(ip);

  if (!data || now - data.windowStart > RATE_LIMIT_WINDOW) {
    rateLimitStore.set(ip, { windowStart: now, count: 1 });
    return { allowed: true, remaining: RATE_LIMIT_MAX - 1 };
  }

  data.count++;
  if (data.count > RATE_LIMIT_MAX) {
    const retryAfter = Math.ceil((data.windowStart + RATE_LIMIT_WINDOW - now) / 1000);
    return { allowed: false, remaining: 0, retryAfter };
  }

  return { allowed: true, remaining: RATE_LIMIT_MAX - data.count };
}

// ── Middleware ──
const allowedOrigins = [
  "http://localhost:5173",
  "http://localhost:5174",
  "http://localhost:3000",
  ...(process.env.FRONTEND_URL ? [process.env.FRONTEND_URL] : []),
];

app.use(cors({
  origin: (origin, cb) => {
    if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
    cb(new Error("Not allowed by CORS: " + origin));
  },
}));
app.use(express.json({ limit: "10mb" }));

// ── Request logging middleware ──
app.use((req, _res, next) => {
  const ts = new Date().toLocaleTimeString("en-US", { timeZone: "Asia/Ho_Chi_Minh" });
  const ip = req.ip || req.connection?.remoteAddress || "unknown";
  console.log(`[${ts}] ${req.method} ${req.path} — IP: ${ip}`);
  next();
});

// ── Nodemailer transporter (Gmail) ──
const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: MAIL_USER,
    pass: MAIL_PASS,
  },
  connectionTimeout: 15_000,
  greetingTimeout:   10_000,
  socketTimeout:     20_000,
});

// Verify connection on startup
if (isMailConfigured) {
  transporter.verify((err) => {
    if (err) {
      console.error("❌ [EMAIL] Gmail connection failed:", err.message);
      if (err.message.includes("535") || err.message.includes("Username and Password")) {
        console.error("   → Check MAIL_USER and MAIL_PASS (App Password).");
        console.error("   → Ensure Gmail 2-Step Verification is enabled.");
      }
    } else {
      console.log(`✅ [EMAIL] Gmail connected — sending from <${MAIL_USER}>`);
    }
  });
}

// ── PDB Analysis ──
function analyzePDB(pdbText, chain, mode) {
  const lines = pdbText.split("\n");
  const targetChain = (chain || "A").toUpperCase();

  const allAtomLines = lines.filter(l => /^ATOM\s/.test(l));
  if (allAtomLines.length === 0) {
    return { ok: false, message: "No ATOM records found in the PDB file." };
  }

  const atomLines  = allAtomLines.filter(l => l.slice(21, 22).trim() === targetChain);
  const activeLines = atomLines.length > 0 ? atomLines : allAtomLines;
  const usedChain   = atomLines.length > 0 ? targetChain : allAtomLines[0].slice(21, 22).trim();

  // Extract residues
  const residueMap = new Map();
  for (const l of activeLines) {
    const resName  = l.slice(17, 20).trim();
    const resSeq   = l.slice(22, 26).trim();
    const atomName = l.slice(12, 16).trim();
    const key = `${resSeq}_${resName}`;
    if (!residueMap.has(key)) residueMap.set(key, { resName, resSeq, atoms: [] });
    residueMap.get(key).atoms.push(atomName);
  }

  const residues = [...residueMap.values()];
  const chains   = [...new Set(allAtomLines.map(l => l.slice(21, 22).trim()))];

  // HETATM — ligands
  const hetatmLines = lines.filter(l => /^HETATM\s/.test(l));
  const ligands = [...new Set(hetatmLines.map(l => l.slice(17, 20).trim()).filter(n => n !== "HOH"))];

  // Header / Title
  const header = (lines.find(l => /^HEADER/.test(l)) || "").slice(10, 60).trim() || "N/A";
  const title  = (lines.find(l => /^TITLE/.test(l))  || "").slice(10, 70).trim() || "N/A";

  // Estimate binding residues — for small molecule ligands
  const targetAAs   = ["HIS", "CYS", "TRP", "PHE", "TYR", "MET", "ASP", "GLU", "LYS", "ARG"];
  const candidates  = residues.filter(r => targetAAs.includes(r.resName));
  const preview     = candidates.slice(0, 20).map(r => `${r.resName}${r.resSeq}`).join(", ");
  const moreCount   = candidates.length > 20 ? ` ... (+${candidates.length - 20} residues)` : "";
  const bindingText = candidates.length > 0
    ? `${candidates.length} candidate residues:\n${preview}${moreCount}`
    : "No candidate binding residues identified.";

  return {
    ok: true,
    header,
    title,
    chains:         chains.join(", "),
    usedChain,
    totalAtoms:     activeLines.length,
    totalResidues:  residues.length,
    ligands:        ligands.length > 0 ? ligands.join(", ") : "None",
    bindingText,
    candidateCount: candidates.length,
  };
}

// ── FASTA Analysis ──
function analyzeFASTA(text) {
  if (!text || !text.trim()) return null;
  const lines  = text.split("\n");
  const header = lines[0] || "";
  const seq    = lines.filter(l => !l.startsWith(">") && l.trim()).join("").toUpperCase();
  const len    = seq.length;
  if (len === 0) return null;

  const counts = {};
  for (const aa of seq) counts[aa] = (counts[aa] || 0) + 1;
  const topAAs = Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([aa, n]) => `${aa}: ${((n / len) * 100).toFixed(1)}%`)
    .join(", ");

  return { header, length: len, topAAs };
}

// ── Parse SMILES text ──
function parseSMILES(text) {
  if (!text || !text.trim()) return [];
  return text
    .split("\n")
    .map(line => line.trim())
    .filter(line => line.length > 0 && !line.startsWith("#"))
    .map(line => {
      const parts = line.split(/\s+/);
      if (parts.length >= 2) {
        return { id: parts[0], smiles: parts.slice(1).join(" ") };
      }
      return { id: "-", smiles: parts[0] };
    });
}

// ── Escape HTML ──
function escHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ── Generate Job ID ──
function genJobId() {
  return "KD-" + Date.now().toString(36).toUpperCase() + "-" + Math.random().toString(36).slice(2, 5).toUpperCase();
}

// ── Safe number formatting ──
function safeLocale(val) {
  return typeof val === "number" ? val.toLocaleString() : String(val ?? "N/A");
}

// ── Build email HTML ──
function buildEmailHTML({ toName, toEmail, jobId, chain, submittedAt, pdb, fasta, smiles }) {
  const fastaSection = fasta ? `
    <tr><td colspan="2" style="padding:12px 0 4px;font-weight:600;color:#374151;border-top:1px solid #e5e7eb;">📄 FASTA Sequence Analysis</td></tr>
    <tr><td style="color:#6b7280;padding:4px 0;">Header</td><td style="font-family:monospace;font-size:12px;">${escHtml(fasta.header)}</td></tr>
    <tr><td style="color:#6b7280;padding:4px 0;">Length</td><td>${fasta.length} amino acids</td></tr>
    <tr><td style="color:#6b7280;padding:4px 0;">Top AA</td><td style="font-size:13px;">${escHtml(fasta.topAAs)}</td></tr>
  ` : "";

  const smilesSection = smiles && smiles.length > 0 ? `
    <tr><td colspan="2" style="padding:16px 0 4px;font-weight:600;color:#374151;border-top:1px solid #e5e7eb;">🧪 Uploaded Ligands (SMILES)</td></tr>
    <tr><td colspan="2" style="padding:4px 0;">
      <table style="width:100%;border-collapse:collapse;font-size:12px;background:#fefce8;border:1px solid #fde68a;border-radius:6px;">
        <tr style="border-bottom:1px solid #fde68a;">
          <th style="text-align:left;padding:6px 10px;color:#92400e;font-weight:600;">#</th>
          <th style="text-align:left;padding:6px 10px;color:#92400e;font-weight:600;">Ligand ID</th>
          <th style="text-align:left;padding:6px 10px;color:#92400e;font-weight:600;">SMILES</th>
        </tr>
        ${smiles.slice(0, 30).map((lig, i) => `
        <tr style="border-bottom:1px solid rgba(253,230,138,0.5);">
          <td style="padding:4px 10px;font-family:monospace;color:#78716c;">${i + 1}</td>
          <td style="padding:4px 10px;font-family:monospace;color:#92400e;font-weight:500;">${escHtml(lig.id)}</td>
          <td style="padding:4px 10px;font-family:monospace;color:#78716c;max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escHtml(lig.smiles)}</td>
        </tr>`).join("")}
        ${smiles.length > 30 ? `<tr><td colspan="3" style="padding:6px 10px;color:#92400e;font-size:11px;">... and ${smiles.length - 30} more ligand(s)</td></tr>` : ""}
      </table>
    </td></tr>
  ` : "";

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f9fafb;font-family:system-ui,-apple-system,sans-serif;color:#111827;">
  <div style="max-width:600px;margin:32px auto;background:#fff;border-radius:12px;border:1px solid #e5e7eb;overflow:hidden;">

    <!-- Header -->
    <div style="background:linear-gradient(135deg,#059669,#0d9488);padding:28px 32px;">
      <p style="margin:0;color:rgba(255,255,255,0.8);font-size:12px;letter-spacing:1px;text-transform:uppercase;">KDBind · Binding Residue Predictor</p>
      <h1 style="margin:8px 0 0;color:#fff;font-size:22px;font-weight:600;">Analysis Results</h1>
    </div>

    <!-- Body -->
    <div style="padding:28px 32px;">
      <p style="margin:0 0 20px;color:#374151;">Hello <strong>${escHtml(toName)}</strong>,<br>
      Your binding residue analysis results are ready.</p>

      <!-- Job info -->
      <div style="background:#f3f4f6;border-radius:8px;padding:14px 18px;margin-bottom:24px;">
        <table style="width:100%;border-collapse:collapse;font-size:13px;">
          <tr><td style="color:#6b7280;padding:3px 0;width:130px;">Job ID</td><td style="font-family:monospace;font-weight:600;color:#059669;">${escHtml(jobId)}</td></tr>
          <tr><td style="color:#6b7280;padding:3px 0;">Ligand Type</td><td style="font-weight:500;">Small Molecule Ligands</td></tr>
          <tr><td style="color:#6b7280;padding:3px 0;">Chain</td><td style="font-family:monospace;">${escHtml(chain)}</td></tr>
          <tr><td style="color:#6b7280;padding:3px 0;">Submitted At</td><td>${escHtml(submittedAt)}</td></tr>
        </table>
      </div>

      <!-- PDB results -->
      <h2 style="margin:0 0 12px;font-size:15px;color:#111827;">🧬 PDB Structure Analysis</h2>
      <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:20px;">
        <tr><td style="color:#6b7280;padding:4px 0;width:130px;">Header</td><td>${escHtml(pdb.header)}</td></tr>
        <tr><td style="color:#6b7280;padding:4px 0;">Title</td><td>${escHtml(pdb.title)}</td></tr>
        <tr><td style="color:#6b7280;padding:4px 0;">Chains</td><td style="font-family:monospace;">${escHtml(pdb.chains)}</td></tr>
        <tr><td style="color:#6b7280;padding:4px 0;">Chain Analyzed</td><td style="font-family:monospace;font-weight:600;">${escHtml(pdb.usedChain)}</td></tr>
        <tr><td style="color:#6b7280;padding:4px 0;">Total Atoms</td><td>${safeLocale(pdb.totalAtoms)}</td></tr>
        <tr><td style="color:#6b7280;padding:4px 0;">Total Residues</td><td>${safeLocale(pdb.totalResidues)}</td></tr>
        <tr><td style="color:#6b7280;padding:4px 0;">Ligands (HETATM)</td><td>${escHtml(pdb.ligands)}</td></tr>
        ${fastaSection}
        ${smilesSection}
      </table>

      <!-- Binding results -->
      <div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:8px;padding:16px 18px;margin-bottom:24px;">
        <p style="margin:0 0 8px;font-weight:600;color:#1d4ed8;font-size:14px;">🎯 Candidate Binding Residues (Small Molecule Ligands)</p>
        <p style="margin:0;font-family:monospace;font-size:12px;color:#1e40af;white-space:pre-wrap;line-height:1.6;">${escHtml(pdb.bindingText)}</p>
      </div>

      <p style="margin:0;font-size:12px;color:#9ca3af;line-height:1.6;">
        ⚠️ This is a preliminary analysis based on amino acid composition heuristics.<br>
        For more accurate results, please refer to the full KDBind model.
      </p>

      <!-- Attached Files Note -->
      <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:14px 18px;margin-top:20px;">
        <p style="margin:0 0 6px;font-weight:600;color:#166534;font-size:13px;">📎 Attached Input Files</p>
        <p style="margin:0;font-size:12px;color:#15803d;line-height:1.6;">Your original input files are attached to this email for your records:<br>
          • <strong>PDB Structure</strong> — ${escHtml(jobId)}_structure.pdb${fasta ? '<br>• <strong>FASTA Sequence</strong> — ' + escHtml(jobId) + '_sequence.fasta' : ''}${smiles && smiles.length > 0 ? '<br>• <strong>Ligand SMILES</strong> — ' + escHtml(jobId) + '_ligands.txt' : ''}
        </p>
      </div>
    </div>

    <!-- Footer -->
    <div style="background:#f9fafb;border-top:1px solid #e5e7eb;padding:16px 32px;text-align:center;">
      <p style="margin:0;font-size:11px;color:#9ca3af;">
        KDBind · Binding Residue Predictor<br>
        Email sent to: ${escHtml(toEmail)}
      </p>
    </div>
  </div>
</body>
</html>`;
}

// ─────────────────────────────────────────────────────────
// GET /api/status
// ─────────────────────────────────────────────────────────
app.get("/api/status", (_, res) => {
  res.json({
    status: "ok",
    mailConfigured: isMailConfigured,
    mailUser: isMailConfigured ? MAIL_USER : null,
  });
});

// ─────────────────────────────────────────────────────────
// POST /api/analyze
// ─────────────────────────────────────────────────────────
app.post("/api/analyze", async (req, res) => {
  // ── Rate limiting ──
  const clientIp = req.ip || req.connection?.remoteAddress || "unknown";
  const rateCheck = checkRateLimit(clientIp);

  if (!rateCheck.allowed) {
    console.warn(`🚫 [RATE LIMIT] IP ${clientIp} blocked — retry after ${rateCheck.retryAfter}s`);
    res.set("Retry-After", String(rateCheck.retryAfter));
    return res.status(429).json({
      error: `Too many requests. Please try again after ${rateCheck.retryAfter} seconds.`,
    });
  }

  if (!isMailConfigured) {
    return res.status(503).json({
      error: "Server email is not configured. Please contact your administrator to set MAIL_USER and MAIL_PASS in the .env file.",
    });
  }

  const { pdbText, fastaText, smilesText, mode, chain, name, email } = req.body;

  // ── Input size guard ──
  if (pdbText && pdbText.length > 2 * 1024 * 1024) {
    return res.status(413).json({ error: "PDB content is too large (max 2MB)." });
  }
  if (pdbText && pdbText.split("\n").length > 200_000) {
    return res.status(413).json({ error: "PDB file is too large (max 200,000 lines)." });
  }

  // Validate
  if (!pdbText || !pdbText.trim())
    return res.status(400).json({ error: "PDB content is required." });
  if (!email || !email.trim())
    return res.status(400).json({ error: "Email address is required." });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return res.status(400).json({ error: "Invalid email address." });

  // Analyze PDB
  const pdb = analyzePDB(pdbText, chain, mode);
  if (!pdb.ok) return res.status(422).json({ error: pdb.message });

  const fasta     = analyzeFASTA(fastaText);
  const smiles    = parseSMILES(smilesText);
  const jobId     = genJobId();
  const now       = new Date().toLocaleString("en-US", { timeZone: "Asia/Ho_Chi_Minh" });
  const toName    = name?.trim() || email.split("@")[0];

  const html = buildEmailHTML({
    toName, toEmail: email, jobId,
    chain: pdb.usedChain, submittedAt: now, pdb, fasta, smiles,
  });

  // ── Build attachments from input files ──
  const attachments = [];

  if (pdbText && pdbText.trim()) {
    attachments.push({
      filename: `${jobId}_structure.pdb`,
      content:  pdbText,
      contentType: "chemical/x-pdb",
    });
  }

  if (fastaText && fastaText.trim()) {
    attachments.push({
      filename: `${jobId}_sequence.fasta`,
      content:  fastaText,
      contentType: "application/octet-stream",
    });
  }

  if (smilesText && smilesText.trim()) {
    attachments.push({
      filename: `${jobId}_ligands.txt`,
      content:  smilesText,
      contentType: "text/plain",
    });
  }

  // Send email
  try {
    await transporter.sendMail({
      from:    `"KDBind" <${MAIL_USER}>`,
      to:      email,
      subject: `[KDBind] Analysis Results - ${jobId}`,
      html,
      attachments,
    });

    console.log(`✅ Email sent → ${email} | Job: ${jobId} | Ligands: ${smiles.length} | Attachments: ${attachments.length}`);
    res.json({
      ok:      true,
      jobId,
      message: "Analysis complete! Results have been sent to your email.",
      summary: {
        header:         pdb.header,
        title:          pdb.title,
        totalAtoms:     pdb.totalAtoms,
        totalResidues:  pdb.totalResidues,
        candidateCount: pdb.candidateCount,
        chains:         pdb.chains,
        usedChain:      pdb.usedChain,
        ligands:        pdb.ligands,
        bindingText:    pdb.bindingText,
        submittedAt:    now,
        fasta:          fasta,
        smilesCount:    smiles.length,
      },
    });
  } catch (err) {
    console.error("❌ Email error:", err.message);

    let userMessage = "Failed to send email.";
    if (err.message.includes("535") || err.message.includes("Username and Password") || err.responseCode === 535) {
      userMessage = "Gmail authentication failed. Check the App Password in your .env file.";
    } else if (err.message.includes("ENOTFOUND") || err.message.includes("ECONNREFUSED") || err.message.includes("ETIMEDOUT")) {
      userMessage = "Cannot connect to Gmail servers. Check the server's internet connection.";
    } else if (err.message.includes("550") || err.message.includes("mailbox")) {
      userMessage = `Email address "${email}" is invalid or does not exist.`;
    } else {
      userMessage = `Failed to send email: ${err.message}`;
    }

    res.status(500).json({ error: userMessage });
  }
});

// ─────────────────────────────────────────────────────────
// Health check
// ─────────────────────────────────────────────────────────
app.get("/health", (_, res) => {
  const uptimeMs = Date.now() - startTime;
  const uptimeSec = Math.floor(uptimeMs / 1000);
  const hours = Math.floor(uptimeSec / 3600);
  const mins  = Math.floor((uptimeSec % 3600) / 60);
  const secs  = uptimeSec % 60;

  res.json({
    status: "ok",
    mailConfigured: isMailConfigured,
    uptime: `${hours}h ${mins}m ${secs}s`,
    uptimeMs,
  });
});

// ─────────────────────────────────────────────────────────
// Graceful shutdown
// ─────────────────────────────────────────────────────────
let server;

function gracefulShutdown(signal) {
  console.log(`\n🛑 Received ${signal}. Shutting down server…`);
  if (server) {
    server.close(() => {
      console.log("✅ Server shut down cleanly.");
      process.exit(0);
    });
    setTimeout(() => {
      console.error("⚠️  Force exit after 10s timeout.");
      process.exit(1);
    }, 10_000);
  } else {
    process.exit(0);
  }
}

process.on("SIGINT",  () => gracefulShutdown("SIGINT"));
process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));

server = app.listen(PORT, () => {
  console.log(`🚀 KDBind backend running at http://localhost:${PORT}`);
  console.log(`   Mail user : ${MAIL_USER || "(not configured)"}`);
  console.log(`   Mail pass : ${MAIL_PASS ? `${"*".repeat(Math.min(MAIL_PASS.length, 6))}... (${MAIL_PASS.length} chars)` : "(not configured)"}`);
  console.log(`   Mail ready: ${isMailConfigured ? "✅ YES" : "❌ NO — configure .env first"}`);
});
