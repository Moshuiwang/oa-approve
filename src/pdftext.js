'use strict';
// 读出已下载 PDF 的文字，给摘要加一小段节选。纯 JS（pdfjs-dist），不需要本机装别的东西。
// 任何一个文件出错都只记原因，不影响整个运行。
const fs = require('fs');
const path = require('path');

const PER_FILE_MS = 20000;
const MIN_TEXT_CHARS = 10; // 少于这个字数，认为是扫描件（图片）

// 中文 PDF 常用预定义编码（如 UniGB-UCS2-H）和未内嵌的标准字体，要告诉 pdfjs 去哪里找，否则读出空白
const PDFJS_DIR = path.dirname(require.resolve('pdfjs-dist/package.json'));
const CMAP_URL = path.join(PDFJS_DIR, 'cmaps') + path.sep;
const FONT_URL = path.join(PDFJS_DIR, 'standard_fonts') + path.sep;

let pdfjsP = null;
function loadPdfjs() {
  if (!pdfjsP) pdfjsP = import('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjsP;
}

function withTimeout(p, ms, msg) {
  let t;
  const timer = new Promise((_, rej) => { t = setTimeout(() => rej(new Error(msg)), ms); });
  return Promise.race([p, timer]).finally(() => clearTimeout(t));
}

function normalize(s) { return s.replace(/\s+/g, ' ').trim(); }

// 读一个 PDF 的文字，最多读到 limit 个字就停。返回 { text } 或 { note }。
async function readPdfText(file, limit) {
  const pdfjs = await loadPdfjs();
  const data = new Uint8Array(fs.readFileSync(file));
  const task = pdfjs.getDocument({ data, isEvalSupported: false, useSystemFonts: false, verbosity: 0, cMapUrl: CMAP_URL, cMapPacked: true, standardFontDataUrl: FONT_URL });
  try {
    const run = async () => {
      const doc = await task.promise;
      let text = '';
      for (let i = 1; i <= doc.numPages && text.length < limit + 50; i++) {
        const page = await doc.getPage(i);
        const c = await page.getTextContent();
        text = normalize(`${text} ${c.items.map((it) => it.str || '').join(' ')}`);
        page.cleanup();
      }
      return text;
    };
    const all = await withTimeout(run(), PER_FILE_MS, '读取超时');
    if (all.length < MIN_TEXT_CHARS) return { note: '可能是扫描件（图片），没有可读文字' };
    return { text: all.length > limit ? all.slice(0, limit) + '…' : all };
  } finally {
    try { await task.destroy(); } catch (_) { /* 忽略 */ }
  }
}

function workflowMatches(item, list) {
  if (!list || !list.length) return true;
  const hay = `${item['工作流'] || ''}\n${item.title || ''}`;
  return list.some((k) => k && hay.includes(k));
}

// 给 items 里已下载的 PDF 加 file.text / file.textNote。返回 { read, noText, failed }。
async function extractAttachmentText(items, cfg, runDir) {
  const st = { read: 0, noText: 0, failed: 0 };
  const limit = Math.max(50, Number(cfg.maxAttachmentTextChars) || 600);
  for (const it of items) {
    if (!workflowMatches(it, cfg.attachmentTextWorkflows)) continue;
    for (const f of (it.detail && it.detail.files) || []) {
      if (!f.saved || !/\.pdf$/i.test(f.saved)) continue;
      try {
        const r = await readPdfText(path.join(runDir, f.saved), limit);
        if (r.text) { f.text = r.text; st.read++; } else { f.textNote = r.note; st.noText++; }
      } catch (e) {
        f.textNote = `读不出文字（${String(e.message || e).split('\n')[0].slice(0, 40)}）`;
        st.failed++;
      }
    }
  }
  return st;
}

module.exports = { extractAttachmentText, readPdfText, workflowMatches };
