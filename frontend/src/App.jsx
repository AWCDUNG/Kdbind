import { useState, useEffect } from "react";

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || "http://localhost:3001";

export default function App() {
  const [pdbText,    setPdbText]    = useState("");
  const [fastaText,  setFastaText]  = useState("");
  const [smilesText, setSmilesText] = useState("");
  const [smilesFile, setSmilesFile] = useState(null); // { name, content }
  const [chain,      setChain]      = useState("");
  const [name,       setName]       = useState("");
  const [email,      setEmail]      = useState("");

  const [pdbError,      setPdbError]      = useState("");
  const [emailError,    setEmailError]    = useState("");
  const [smilesError,   setSmilesError]   = useState("");
  const [loading,       setLoading]       = useState(false);
  const [serverError,   setServerError]   = useState("");
  const [result,        setResult]        = useState(null);
  const [mailWarning,   setMailWarning]   = useState("");

  // Check email config on load
  useEffect(() => {
    fetch(`${BACKEND_URL}/api/status`)
      .then(r => r.json())
      .then(d => {
        if (!d.mailConfigured) {
          setMailWarning("Server email is not configured (MAIL_USER / MAIL_PASS). Contact your administrator.");
        }
      })
      .catch(() => {});
  }, []);

  // ── Parse SMILES text into array of { id, smiles } ──
  function parseSmilesText(text) {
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

  // ── Validation ──
  function validatePDB(val) {
    if (!val.trim()) { setPdbError("Please enter PDB content."); return false; }
    const ok = val.split("\n").some(l => /^(ATOM|HETATM|MODEL|REMARK|HEADER)\s/.test(l));
    if (!ok) { setPdbError("Invalid PDB file — must contain ATOM / HETATM lines."); return false; }
    setPdbError(""); return true;
  }

  function validateEmail(val) {
    if (!val.trim()) { setEmailError("Please enter your email."); return false; }
    const ok = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val);
    if (!ok) { setEmailError("Invalid email address."); return false; }
    setEmailError(""); return true;
  }

  // ── File loaders ──
  function loadFile(e, setter, allowedExts, errSetter) {
    const file = e.target.files[0]; if (!file) return;
    const ext = file.name.split(".").pop().toLowerCase();
    if (!allowedExts.includes(ext)) {
      errSetter && errSetter(`Only .${allowedExts.join(" / .")} files are accepted.`);
      return;
    }
    const r = new FileReader();
    r.onload = ev => { setter(ev.target.result); errSetter && errSetter(""); };
    r.readAsText(file);
    e.target.value = "";
  }

  function loadSmilesFile(e) {
    const file = e.target.files[0]; if (!file) return;
    const ext = file.name.split(".").pop().toLowerCase();
    if (ext !== "txt") {
      setSmilesError("Only .txt files are accepted for ligand SMILES.");
      return;
    }
    const r = new FileReader();
    r.onload = ev => {
      const content = ev.target.result;
      setSmilesText(content);
      setSmilesFile({ name: file.name, content });
      setSmilesError("");
    };
    r.readAsText(file);
    e.target.value = "";
  }

  // ── Submit ──
  async function handleSubmit(e) {
    e.preventDefault();
    const pdbOk   = validatePDB(pdbText);
    const emailOk = validateEmail(email);
    if (!pdbOk || !emailOk) return;

    setLoading(true);
    setServerError("");
    setResult(null);

    try {
      const res = await fetch(`${BACKEND_URL}/api/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pdbText,
          fastaText,
          smilesText,
          mode: "ligand",
          chain,
          name,
          email,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        setServerError(data.error || "An error occurred. Please try again.");
      } else {
        setResult(data);
      }
    } catch (err) {
      setServerError("Cannot connect to server. Make sure the backend is running at " + BACKEND_URL);
    } finally {
      setLoading(false);
    }
  }

  const parsedSmiles = parseSmilesText(smilesText);

  // ── Success screen ──
  if (result) {
    const parsedSmilesResult = parseSmilesText(smilesText);
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="bg-white border border-gray-200 rounded-2xl shadow-lg max-w-2xl w-full fade-in overflow-hidden">

          {/* Success Header */}
          <div style={{
            background: "linear-gradient(135deg, #059669, #0d9488)",
            padding: "24px 32px",
            textAlign: "center",
          }}>
            <div style={{ fontSize: "40px", marginBottom: "8px" }}>✅</div>
            <h2 style={{ color: "#fff", fontSize: "20px", fontWeight: 600, margin: 0 }}>
              Analysis Complete!
            </h2>
            <p style={{ color: "rgba(255,255,255,0.85)", fontSize: "14px", marginTop: "6px" }}>
              Results have been sent to <strong style={{ color: "#fff" }}>{email}</strong>
            </p>
          </div>

          <div style={{ padding: "24px 32px" }}>

            {/* Job Info */}
            <div className="bg-gray-50 rounded-xl px-4 py-3 text-xs text-gray-500 mb-4 flex justify-between items-center">
              <span>Job ID</span>
              <span className="font-mono font-semibold text-gray-700">{result.jobId}</span>
            </div>

            {/* Submission Details */}
            <h3 style={{ fontSize: "14px", fontWeight: 600, color: "#374151", marginBottom: "12px" }}>
              📋 Submission Details
            </h3>
            <div className="border border-gray-100 rounded-xl divide-y divide-gray-100 text-sm mb-5">
              {[
                ["Ligand Type",     "Small Molecule Ligands"],
                ["Chain Analyzed",  result.summary?.usedChain || chain || "A"],
                ["Submitted By",    name || email.split("@")[0]],
                ["Email",           email],
                ["Submitted At",    result.summary?.submittedAt || new Date().toLocaleString()],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between px-4 py-2.5">
                  <span className="text-gray-400">{k}</span>
                  <span className="text-gray-700 font-medium">{v}</span>
                </div>
              ))}
            </div>

            {/* PDB Analysis Summary */}
            {result.summary && (
              <>
                <h3 style={{ fontSize: "14px", fontWeight: 600, color: "#374151", marginBottom: "12px" }}>
                  🧬 PDB Structure Analysis
                </h3>
                <div className="border border-gray-100 rounded-xl divide-y divide-gray-100 text-sm mb-5">
                  {[
                    ["Header",          result.summary.header || "N/A"],
                    ["Title",           result.summary.title || "N/A"],
                    ["Available Chains", result.summary.chains],
                    ["Chain Analyzed",  result.summary.usedChain || chain || "A"],
                    ["Total Atoms",     result.summary.totalAtoms?.toLocaleString()],
                    ["Total Residues",  result.summary.totalResidues?.toLocaleString()],
                    ["Candidate Binding Residues", (result.summary.candidateCount || 0) + " residues"],
                    ["Ligands (HETATM)", result.summary.ligands],
                  ].map(([k, v]) => (
                    <div key={k} className="flex justify-between px-4 py-2.5">
                      <span className="text-gray-400">{k}</span>
                      <span className="text-gray-700 font-medium text-right max-w-xs truncate" title={String(v)}>{v}</span>
                    </div>
                  ))}
                </div>

                {/* Binding Residues Detail */}
                {result.summary.bindingText && (
                  <div style={{
                    background: "#eff6ff",
                    border: "1px solid #bfdbfe",
                    borderRadius: "12px",
                    padding: "16px 20px",
                    marginBottom: "20px",
                  }}>
                    <p style={{ margin: "0 0 8px", fontWeight: 600, color: "#1d4ed8", fontSize: "13px" }}>
                      🎯 Candidate Binding Residues
                    </p>
                    <p style={{
                      margin: 0,
                      fontFamily: "monospace",
                      fontSize: "12px",
                      color: "#1e40af",
                      whiteSpace: "pre-wrap",
                      lineHeight: "1.6",
                    }}>
                      {result.summary.bindingText}
                    </p>
                  </div>
                )}
              </>
            )}

            {/* FASTA Summary */}
            {result.summary?.fasta && (
              <>
                <h3 style={{ fontSize: "14px", fontWeight: 600, color: "#374151", marginBottom: "12px" }}>
                  📄 FASTA Sequence Analysis
                </h3>
                <div className="border border-gray-100 rounded-xl divide-y divide-gray-100 text-sm mb-5">
                  {[
                    ["Header",          result.summary.fasta.header],
                    ["Sequence Length",  result.summary.fasta.length + " amino acids"],
                    ["Top Amino Acids",  result.summary.fasta.topAAs],
                  ].map(([k, v]) => (
                    <div key={k} className="flex justify-between px-4 py-2.5">
                      <span className="text-gray-400">{k}</span>
                      <span className="text-gray-700 font-medium">{v}</span>
                    </div>
                  ))}
                </div>
              </>
            )}

            {/* SMILES Ligands */}
            {parsedSmilesResult.length > 0 && (
              <>
                <h3 style={{ fontSize: "14px", fontWeight: 600, color: "#374151", marginBottom: "12px" }}>
                  🧪 Uploaded Ligands (SMILES)
                </h3>
                <div style={{
                  background: "#fefce8",
                  border: "1px solid #fde68a",
                  borderRadius: "12px",
                  padding: "12px 16px",
                  marginBottom: "20px",
                  maxHeight: "200px",
                  overflowY: "auto",
                }}>
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12px" }}>
                    <thead>
                      <tr style={{ borderBottom: "1px solid #fde68a" }}>
                        <th style={{ textAlign: "left", padding: "4px 8px", color: "#92400e", fontWeight: 600 }}>#</th>
                        <th style={{ textAlign: "left", padding: "4px 8px", color: "#92400e", fontWeight: 600 }}>Ligand ID</th>
                        <th style={{ textAlign: "left", padding: "4px 8px", color: "#92400e", fontWeight: 600 }}>SMILES</th>
                      </tr>
                    </thead>
                    <tbody>
                      {parsedSmilesResult.map((lig, i) => (
                        <tr key={i} style={{ borderBottom: "1px solid rgba(253,230,138,0.5)" }}>
                          <td style={{ padding: "4px 8px", color: "#78716c", fontFamily: "monospace" }}>{i + 1}</td>
                          <td style={{ padding: "4px 8px", color: "#92400e", fontWeight: 500, fontFamily: "monospace" }}>{lig.id}</td>
                          <td style={{
                            padding: "4px 8px",
                            color: "#78716c",
                            fontFamily: "monospace",
                            maxWidth: "300px",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }} title={lig.smiles}>{lig.smiles}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {/* Input Data Summary */}
            <h3 style={{ fontSize: "14px", fontWeight: 600, color: "#374151", marginBottom: "12px" }}>
              📊 Input Data Summary
            </h3>
            <div className="border border-gray-100 rounded-xl divide-y divide-gray-100 text-sm mb-5">
              {[
                ["PDB Content",     pdbText ? `${pdbText.split("\n").length} lines / ${(pdbText.length / 1024).toFixed(1)} KB` : "Not provided"],
                ["FASTA Sequence",  fastaText?.trim() ? `${fastaText.split("\n").length} lines` : "Not provided"],
                ["SMILES Ligands",  parsedSmilesResult.length > 0 ? `${parsedSmilesResult.length} ligand(s)` : "Not provided"],
                ["Ligand File",     smilesFile ? smilesFile.name : "None"],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between px-4 py-2.5">
                  <span className="text-gray-400">{k}</span>
                  <span className="text-gray-700 font-medium">{v}</span>
                </div>
              ))}
            </div>

            <p className="text-xs text-center text-gray-400 mb-4">
              📬 Check your Spam folder if you don't see the email within a few minutes.
            </p>

            <button
              onClick={() => { setResult(null); setServerError(""); }}
              className="w-full py-2.5 text-sm text-blue-600 border border-blue-200 rounded-xl hover:bg-blue-50 transition-colors font-medium"
            >
              ← Submit Another Analysis
            </button>

            <p className="text-center text-xs text-gray-300 mt-3 pb-2">
              KDBind: Binding residue predictor for small molecule ligands
            </p>
          </div>
        </div>
      </div>
    );
  }

  // ── Main form ──
  return (
    <div className="min-h-screen bg-gray-50 py-10 px-4">
      <div className="max-w-xl mx-auto">

        {/* Header */}
        <div className="mb-6">
          <span className="inline-block text-xs font-semibold text-blue-600 bg-blue-50 border border-blue-100 px-3 py-1 rounded-full mb-3">
            KDBind: Binding residue predictor for small molecule ligands
          </span>
          <h1 className="text-2xl font-semibold text-gray-900">Binding Residue Analysis</h1>
          <p className="text-sm text-gray-400 mt-1">
            Upload a PDB structure, provide ligands, and receive analysis results via email.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">

          {/* Ligand Type — Fixed to Small Molecule Ligands */}
          <div className="bg-white border border-gray-200 rounded-xl p-4">
            <label className="block text-sm font-medium text-gray-700 mb-2">Ligand Type</label>
            <div className="flex items-center gap-2">
              <span className="text-xs px-3 py-1.5 rounded-lg border font-medium bg-blue-600 text-white border-blue-600">
                Small Molecule Ligands
              </span>
            </div>
          </div>

          {/* PDB */}
          <div className="bg-white border border-gray-200 rounded-xl p-4">
            <div className="flex items-center justify-between mb-2">
              <label className="text-sm font-medium text-gray-700">
                PDB Structure <span className="text-red-400">*</span>
              </label>
              <label htmlFor="pdb-file" className="text-xs text-blue-600 cursor-pointer hover:underline">
                Upload file
              </label>
              <input type="file" id="pdb-file" accept=".pdb,.ent" className="hidden"
                onChange={e => loadFile(e, v => { setPdbText(v); validatePDB(v); }, ["pdb","ent"], setPdbError)} />
            </div>
            <textarea
              value={pdbText}
              onChange={e => { setPdbText(e.target.value); if (pdbError) validatePDB(e.target.value); }}
              rows={7}
              placeholder={"Paste PDB content here…\nATOM      1  N   MET A   1      11.899  37.648   9.083  1.00  0.00           N"}
              className={`w-full text-xs font-mono border rounded-lg px-3 py-2 bg-gray-50 text-gray-800 resize-y outline-none transition-colors ${
                pdbError ? "border-red-300 focus:border-red-400" : "border-gray-200 focus:border-blue-300"
              }`}
            />
            {pdbError && <p className="text-xs text-red-500 mt-1">{pdbError}</p>}
            <div className="flex items-center gap-2 mt-3">
              <label className="text-xs text-gray-500" htmlFor="chain-id">Chain ID</label>
              <input id="chain-id" type="text" maxLength={1} value={chain}
                onChange={e => setChain(e.target.value.toUpperCase())}
                placeholder="A"
                className="w-10 text-center font-mono text-sm border border-gray-200 rounded-lg py-1 bg-gray-50 outline-none focus:border-blue-300" />
              <span className="text-xs text-gray-400">Leave empty for Chain A</span>
            </div>
          </div>

          {/* SMILES Ligands (.txt) */}
          <div className="bg-white border border-gray-200 rounded-xl p-4">
            <div className="flex items-center justify-between mb-2">
              <label className="text-sm font-medium text-gray-700">
                Ligand SMILES 
              </label>
              <label htmlFor="smiles-file" className="text-xs text-blue-600 cursor-pointer hover:underline">
                Upload .txt
              </label>
              <input type="file" id="smiles-file" accept=".txt" className="hidden"
                onChange={loadSmilesFile} />
            </div>
            <textarea
              value={smilesText}
              onChange={e => { setSmilesText(e.target.value); setSmilesError(""); }}
              rows={4}
              placeholder={"ZN [Zn+2]\nCA [Ca+2]\n0AN c1ccc(c(c1)/C=C/...)Cl\nATP c1nc(c2c(n1)...)N"}
              className={`w-full text-xs font-mono border rounded-lg px-3 py-2 bg-gray-50 text-gray-800 resize-y outline-none transition-colors ${
                smilesError ? "border-red-300 focus:border-red-400" : "border-gray-200 focus:border-blue-300"
              }`}
            />
            {smilesError && <p className="text-xs text-red-500 mt-1">{smilesError}</p>}
            {smilesFile && (
              <p className="text-xs text-green-600 mt-1">📎 Loaded: {smilesFile.name}</p>
            )}

            {/* SMILES Preview Table */}
            {parsedSmiles.length > 0 && (
              <div style={{
                marginTop: "12px",
                background: "#fefce8",
                border: "1px solid #fde68a",
                borderRadius: "8px",
                padding: "8px 12px",
                maxHeight: "160px",
                overflowY: "auto",
              }}>
                <p style={{ margin: "0 0 6px", fontSize: "11px", fontWeight: 600, color: "#92400e" }}>
                  Parsed {parsedSmiles.length} ligand(s):
                </p>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "11px" }}>
                  <thead>
                    <tr style={{ borderBottom: "1px solid #fde68a" }}>
                      <th style={{ textAlign: "left", padding: "2px 6px", color: "#b45309" }}>ID</th>
                      <th style={{ textAlign: "left", padding: "2px 6px", color: "#b45309" }}>SMILES</th>
                    </tr>
                  </thead>
                  <tbody>
                    {parsedSmiles.slice(0, 20).map((lig, i) => (
                      <tr key={i}>
                        <td style={{ padding: "2px 6px", fontFamily: "monospace", color: "#92400e", fontWeight: 500 }}>{lig.id}</td>
                        <td style={{
                          padding: "2px 6px",
                          fontFamily: "monospace",
                          color: "#78716c",
                          maxWidth: "280px",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }} title={lig.smiles}>{lig.smiles}</td>
                      </tr>
                    ))}
                    {parsedSmiles.length > 20 && (
                      <tr>
                        <td colSpan={2} style={{ padding: "4px 6px", color: "#92400e", fontSize: "10px" }}>
                          ... and {parsedSmiles.length - 20} more
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* FASTA */}
          <div className="bg-white border border-gray-200 rounded-xl p-4">
            <div className="flex items-center justify-between mb-2">
              <label className="text-sm font-medium text-gray-700">
                FASTA Sequence 
              </label>
              <label htmlFor="fasta-file" className="text-xs text-blue-600 cursor-pointer hover:underline">
                Upload file
              </label>
              <input type="file" id="fasta-file" accept=".fasta,.fa,.faa,.fna" className="hidden"
                onChange={e => loadFile(e, setFastaText, ["fasta","fa","faa","fna"], null)} />
            </div>
            <textarea
              value={fastaText}
              onChange={e => setFastaText(e.target.value)}
              rows={4}
              placeholder={">protein_id\nMKTAYIAKQRQISFVKSHFSRQLEERLGLIEVQAPSANTQLIEVELSRATR…"}
              className="w-full text-xs font-mono border border-gray-200 rounded-lg px-3 py-2 bg-gray-50 text-gray-800 resize-y outline-none focus:border-blue-300 transition-colors"
            />
          </div>

          {/* Email & Name */}
          <div className="bg-white border border-gray-200 rounded-xl p-4 space-y-3">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Full Name 
              </label>
              <input type="text" value={name} onChange={e => setName(e.target.value)}
                placeholder="John Doe"
                className="w-full text-sm border border-gray-200 rounded-lg px-3 py-2 bg-gray-50 outline-none focus:border-blue-300 transition-colors" />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Email for Results <span className="text-red-400">*</span>
              </label>
              <input type="email" value={email}
                onChange={e => { setEmail(e.target.value); if (emailError) validateEmail(e.target.value); }}
                placeholder="yourname@example.com"
                className={`w-full text-sm border rounded-lg px-3 py-2 bg-gray-50 outline-none transition-colors ${
                  emailError ? "border-red-300 focus:border-red-400" : "border-gray-200 focus:border-blue-300"
                }`} />
              {emailError && <p className="text-xs text-red-500 mt-1">{emailError}</p>}
            </div>
          </div>

          {/* Mail config warning */}
          {mailWarning && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-700 fade-in">
              ⚙️ {mailWarning}
            </div>
          )}

          {/* Server error */}
          {serverError && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-red-600 fade-in">
              ⚠️ {serverError}
            </div>
          )}

          {/* Submit */}
          <button type="submit" disabled={loading}
            className="w-full py-3 rounded-xl text-sm font-semibold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2">
            {loading
              ? <><span className="spinner" /> Analyzing &amp; sending email…</>
              : "Analyze & Send Results via Email"
            }
          </button>

          <p className="text-center text-xs text-gray-300 pb-4">
            KDBind · Binding Residue Predictor
          </p>
        </form>
      </div>
    </div>
  );
}