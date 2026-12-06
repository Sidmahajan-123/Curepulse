const fs = require("fs");
const path = require("path");

const frontendRoot = path.resolve(__dirname, "..", "..", "Frontend");
const allowedFiles = new Set();

const collectFiles = (dir) => {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(fullPath);
    } else if (/\.(html|js|css)$/i.test(entry.name)) {
      allowedFiles.add(fullPath);
    }
  }
};

collectFiles(frontendRoot);

const mojibakeRegex = /(?:ðŸ|ï¸|â€™|â€œ|â€|â†|âš|â–|â˜|Â©|Â·|Â |Ã[\x80-\xBF]|Ã[^\x00-\x7F]|\uFFFD)/g;
const unwantedEntityRegex = /&#x?[0-9a-fA-F]+;/g;
const decorativeEmojiRegex = /(?:\p{Extended_Pictographic}|\uFE0F|\u200D|[\u2600-\u27BF])/gu;

const findings = [];
let htmlCount = 0;

for (const filePath of [...allowedFiles].sort()) {
  const rel = path.relative(path.resolve(__dirname, "..", ".."), filePath).replace(/\\/g, "/");
  const content = fs.readFileSync(filePath, "utf8");
  const lines = content.split(/\r?\n/);

  if (content.charCodeAt(0) === 0xfeff) {
    findings.push({ file: rel, line: 1, type: "UTF8_BOM", match: "\\uFEFF" });
  }

  if (filePath.endsWith(".html")) {
    htmlCount += 1;
    const headMatch = content.match(/<head[^>]*>([\s\S]*?)<\/head>/i);
    const head = headMatch ? headMatch[1] : "";
    const exactCharsetMatch = head.match(/<meta\s+charset="UTF-8"\s*\/?>/);
    const anyCharsetMatch = head.match(/<meta\s+charset=["']?([^"'\s>]+)["']?\s*\/?>/i);
    if (!anyCharsetMatch) {
      findings.push({ file: rel, line: 1, type: "MISSING_META_CHARSET", match: "none" });
    } else {
      const pos = head.indexOf(anyCharsetMatch[0]);
      if (pos > 120) {
        findings.push({ file: rel, line: 1, type: "LATE_META_CHARSET", match: `pos=${pos}` });
      }
      if (!exactCharsetMatch) {
        findings.push({ file: rel, line: 1, type: "NON_STANDARD_CHARSET_CASE", match: anyCharsetMatch[0] });
      }
    }
  }

  lines.forEach((lineText, idx) => {
    const lineNum = idx + 1;
    const m1 = lineText.match(mojibakeRegex);
    if (m1) {
      findings.push({ file: rel, line: lineNum, type: "MOJIBAKE", match: m1.join(", ") });
    }

    const m2 = lineText.match(unwantedEntityRegex);
    if (m2) {
      // Allow the legitimate HTML escape lookup entry in Frontend/assets/js/app.js
      const isAppEscapeMap = rel === "Frontend/assets/js/app.js" && lineText.includes('"\'": "&#039;"');
      if (!isAppEscapeMap) {
        findings.push({ file: rel, line: lineNum, type: "UNWANTED_ENTITY", match: m2.join(", ") });
      }
    }

    const m3 = lineText.match(decorativeEmojiRegex);
    if (m3) {
      // Exclude copyright symbol U+00A9 since Extended_Pictographic/2600-27BF does not include it,
      // wait: check carefully if \u00A9 matched. Note: copyright © (U+00A9) is normal legal symbol.
      const filtered = m3.filter((ch) => ch !== "\u00A9");
      if (filtered.length > 0) {
        findings.push({ file: rel, line: lineNum, type: "DECORATIVE_EMOJI", match: filtered.join(" ") });
      }
    }
  });
}

console.log(JSON.stringify({
  totalFilesScanned: allowedFiles.size,
  htmlFilesChecked: htmlCount,
  issueCount: findings.length,
  findings
}, null, 2));

if (findings.length > 0) {
  process.exitCode = 1;
}
