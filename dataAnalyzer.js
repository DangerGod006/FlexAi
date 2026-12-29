'use strict';
const { AttachmentBuilder } = require('discord.js');
const { redact } = require('./botSafety');

const UA = 'FlexAIBot/3.0 (https://flexstudio.club)';
const TEXT_EXTS = new Set([
  'txt', 'log', 'csv', 'tsv', 'json', 'yml', 'yaml', 'properties', 'toml',
  'ini', 'cfg', 'conf', 'md', 'js', 'mjs', 'cjs', 'ts', 'jsx', 'tsx',
  'py', 'java', 'kt', 'rs', 'go', 'cpp', 'c', 'h', 'cs', 'php', 'rb',
  'html', 'css', 'scss', 'sql', 'sh', 'bat', 'ps1', 'xml', 'gradle',
]);

function isSafePublicUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const h = u.hostname.toLowerCase();
    if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return false;
    if (/^(?:127\.|10\.|0\.|169\.254\.|192\.168\.|43\.229\.72\.)/.test(h)) return false;
    const m172 = h.match(/^172\.(\d+)\./);
    if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return false;
    if (h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80')) return false;
    return true;
  } catch {
    return false;
  }
}

function normalizePasteOrCodeUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const h = u.hostname.toLowerCase();
    if (h === 'mclo.gs') {
      const id = u.pathname.replace(/^\/+|\/+$/g, '').split('/')[0];
      if (id) return { url: `https://api.mclo.gs/1/raw/${id}`, label: `mclo.gs/${id}.log` };
    }
    if (h === 'pastebin.com' && !u.pathname.startsWith('/raw/')) {
      const id = u.pathname.replace(/^\/+|\/+$/g, '').split('/')[0];
      if (id) return { url: `https://pastebin.com/raw/${id}`, label: `pastebin/${id}.txt` };
    }
    if (h === 'github.com' && u.pathname.includes('/blob/')) {
      const rawPath = u.pathname.replace('/blob/', '/');
      return { url: `https://raw.githubusercontent.com${rawPath}`, label: rawPath.split('/').pop() || 'github_file.txt' };
    }
    return { url: rawUrl, label: u.hostname };
  } catch {
    return null;
  }
}

async function fetchBufferSafe(url, maxBytes = 8 * 1024 * 1024, timeoutMs = 5500) {
  if (!url || !isSafePublicUrl(url)) return null;
  let t;
  try {
    const c = new AbortController();
    t = setTimeout(() => c.abort(), timeoutMs);
    const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: c.signal });
    clearTimeout(t);
    if (!res.ok) return null;
    const lenHdr = Number(res.headers.get('content-length') || 0);
    if (lenHdr > maxBytes) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length > maxBytes) return null;
    const ctype = (res.headers.get('content-type') || '').toLowerCase().split(';')[0].trim();
    return { buffer: buf, ctype };
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

function summarizeCsvData(rawText) {
  const lines = rawText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (lines.length < 2) return null;
  const delim = (lines[0].split('\t').length > lines[0].split(',').length) ? '\t' : ',';
  const splitRow = (line) => {
    if (delim === '\t') return line.split('\t').map(s => s.trim());
    const out = [];
    let cur = '', inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') { inQ = !inQ; continue; }
      if (ch === ',' && !inQ) { out.push(cur.trim()); cur = ''; continue; }
      cur += ch;
    }
    out.push(cur.trim());
    return out;
  };

  const headers = splitRow(lines[0]);
  if (headers.length < 2 || headers.length > 40) return null;
  const dataRows = lines.slice(1, 2001).map(splitRow);
  const colStats = [];
  for (let col = 0; col < headers.length; col++) {
    const nums = [];
    let nonEmpty = 0;
    for (const r of dataRows) {
      const val = r[col];
      if (val !== undefined && val !== '') {
        nonEmpty++;
        const cleaned = val.replace(/[$,%]/g, '');
        if (/^-?\d+(?:\.\d+)?$/.test(cleaned)) nums.push(parseFloat(cleaned));
      }
    }
    if (nums.length >= Math.max(2, Math.floor(nonEmpty * 0.6))) {
      const sum = nums.reduce((a, b) => a + b, 0);
      colStats.push(`${headers[col]}: count=${nums.length}, min=${Math.min(...nums)}, max=${Math.max(...nums)}, sum=${Number(sum.toFixed(2))}, avg=${Number((sum / nums.length).toFixed(2))}`);
    }
  }
  return {
    rows: lines.length - 1,
    columns: headers,
    numericSummary: colStats,
    sampleHead: lines.slice(0, 26).join('\n'),
    sampleTail: lines.length > 30 ? lines.slice(-6).join('\n') : '',
  };
}

function summarizeLogOrCode(rawText, fileName) {
  const clean = redact(rawText);
  if (clean.length <= 9000) return clean;
  const lines = clean.split(/\r?\n/);
  const errLines = [];
  for (let i = 0; i < lines.length; i++) {
    if (/\b(?:ERROR|FATAL|SEVERE|EXCEPTION|CAUSED BY|TRACEBACK|PANIC|WARN|FAILED|TIMEOUT|NULLPOINTER)\b/i.test(lines[i])) {
      const slice = lines.slice(Math.max(0, i - 1), Math.min(lines.length, i + 4)).join('\n');
      errLines.push(`[L${i + 1}] ${slice}`);
      if (errLines.length >= 22) break;
    }
  }
  const head = lines.slice(0, 30).join('\n');
  const tail = lines.slice(-35).join('\n');
  return [
    `[FILE EXCERPT ${fileName} | Total lines: ${lines.length} | Redacted safely]`,
    `--- HEAD ---\n${head.slice(0, 2800)}`,
    errLines.length ? `--- KEY ERROR/WARN MATCHES ---\n${errLines.join('\n---\n').slice(0, 5000)}` : '',
    `--- TAIL ---\n${tail.slice(0, 3000)}`,
  ].filter(Boolean).join('\n\n');
}

function summarizeJsonData(rawText, fileName) {
  try {
    const parsed = JSON.parse(rawText);
    const pretty = redact(JSON.stringify(parsed, null, 2));
    if (Array.isArray(parsed)) {
      const keys = parsed[0] && typeof parsed[0] === 'object' ? Object.keys(parsed[0]).join(', ') : 'primitives';
      return `[JSON ARRAY ${fileName} | items=${parsed.length} | sampleKeys=${keys}]\n${pretty.slice(0, 9500)}`;
    }
    if (parsed && typeof parsed === 'object') {
      return `[JSON OBJECT ${fileName} | topKeys=${Object.keys(parsed).slice(0, 25).join(', ')}]\n${pretty.slice(0, 9500)}`;
    }
  } catch {}
  return summarizeLogOrCode(rawText, fileName);
}

function processTextDataAttachment(fileName, buf) {
  const raw = buf.toString('utf8');
  const ext = (fileName.split('.').pop() || '').toLowerCase();
  if (ext === 'csv' || ext === 'tsv') {
    const csv = summarizeCsvData(redact(raw));
    if (csv) {
      return [
        `[ATTACHED CSV DATA: ${fileName} | Rows: ${csv.rows} | Columns (${csv.columns.length}): ${csv.columns.join(', ')}]`,
        csv.numericSummary.length ? `[COMPUTED EXACT STATS]:\n${csv.numericSummary.join('\n')}` : '',
        `[SAMPLE ROWS]:\n${csv.sampleHead}`,
        csv.sampleTail ? `[LAST ROWS]:\n${csv.sampleTail}` : '',
      ].filter(Boolean).join('\n');
    }
  }
  if (ext === 'json') return summarizeJsonData(raw, fileName);
  return summarizeLogOrCode(raw, fileName);
}

/**
 * Extract all multimodal parts (images, PDFs, voice notes/audio) AND structured text/log/CSV/JSON data
 * from current message, replied-to reference message, embed images, or pasted image links.
 */
async function extractMultimodalPayload(message, refMsg = null, directText = '') {
  const inlineParts = [];
  const audioParts = [];
  const dataContexts = [];
  const imageJobs = [];
  let hasNonAudioMedia = false;
  const seenUrls = new Set();

  const queueAttachment = (att, sourceLabel) => {
    if (!att?.url || seenUrls.has(att.url)) return;
    seenUrls.add(att.url);
    const ct = (att.contentType || '').toLowerCase().split(';')[0].trim();
    const name = att.name || 'attachment';
    const ext = (name.split('.').pop() || '').toLowerCase();

    if (ct.startsWith('image/') || /^(?:png|jpe?g|webp|gif)$/.test(ext)) {
      if ((att.size || 0) <= 7.5 * 1024 * 1024 && imageJobs.length < 3) {
        hasNonAudioMedia = true;
        imageJobs.push({ kind: 'inline', url: att.url, mime: ct.startsWith('image/') ? ct : `image/${ext === 'jpg' ? 'jpeg' : ext}`, name, sourceLabel });
      }
      return;
    }
    if (ct === 'application/pdf' || ext === 'pdf') {
      if ((att.size || 0) <= 7.5 * 1024 * 1024 && imageJobs.length < 3) {
        hasNonAudioMedia = true;
        imageJobs.push({ kind: 'inline', url: att.url, mime: 'application/pdf', name, sourceLabel });
      }
      return;
    }
    if (ct.startsWith('audio/') || ct === 'application/ogg' || /^(?:ogg|opus|mp3|wav|m4a|aac|flac|webm)$/.test(ext)) {
      if ((att.size || 0) <= 10 * 1024 * 1024 && imageJobs.length < 3) {
        let normMime = ct.startsWith('audio/') ? ct : null;
        if (!normMime || normMime === 'audio/opus') {
          if (ext === 'ogg' || ext === 'opus' || ct === 'application/ogg') normMime = 'audio/ogg';
          else if (ext === 'm4a') normMime = 'audio/mp4';
          else normMime = `audio/${ext || 'ogg'}`;
        }
        imageJobs.push({ kind: 'audio', url: att.url, mime: normMime, name, sourceLabel, duration: att.duration || null });
      }
      return;
    }
    if (ct.startsWith('text/') || TEXT_EXTS.has(ext) || ct === 'application/json') {
      if ((att.size || 0) <= 2 * 1024 * 1024 && imageJobs.length < 4) {
        imageJobs.push({ kind: 'text', url: att.url, name, sourceLabel });
      }
    }
  };

  for (const [m, label] of [[message, 'user message'], [refMsg, 'replied message']]) {
    if (!m) continue;
    if (m.attachments?.size) {
      for (const att of m.attachments.values()) queueAttachment(att, label);
    }
    if (m.embeds?.length && m !== message) {
      for (const emb of m.embeds) {
        const imgUrl = emb.image?.url || emb.thumbnail?.url;
        if (imgUrl && !seenUrls.has(imgUrl) && imageJobs.length < 3) {
          seenUrls.add(imgUrl);
          imageJobs.push({ kind: 'inline', url: imgUrl, mime: 'image/jpeg', name: 'embed_image.jpg', sourceLabel: `${label} embed` });
        }
      }
    }
  }

  // Detect direct image links pasted in chat text when user asks to inspect/analyze an image URL
  const directImgMatch = String(directText || '').match(/https?:\/\/[^\s<>"]+\.(?:png|jpe?g|webp|gif)(?:\?[^\s<>"]*)?/i);
  if (directImgMatch && !seenUrls.has(directImgMatch[0]) && imageJobs.length < 3) {
    seenUrls.add(directImgMatch[0]);
    imageJobs.push({ kind: 'inline', url: directImgMatch[0], mime: 'image/jpeg', name: 'linked_image.jpg', sourceLabel: 'pasted URL' });
  }

  // Detect log/paste/doc URLs (mclo.gs, pastebin, github blob, or general readable article URLs)
  const linkMatch = String(directText || `${refMsg?.content || ''}`).match(/https?:\/\/[^\s<>"]+/i);
  if (linkMatch && !/\.(?:png|jpe?g|webp|gif)(?:\?|$)/i.test(linkMatch[0]) && !/(?:youtube\.com|youtu\.be|instagram\.com|discord\.gg|discord\.com|tenor\.com|spotify\.com|tiktok\.com)/i.test(linkMatch[0])) {
    const norm = normalizePasteOrCodeUrl(linkMatch[0]);
    if (norm && isSafePublicUrl(norm.url) && !seenUrls.has(norm.url)) {
      seenUrls.add(norm.url);
      imageJobs.push({ kind: 'url_text', url: norm.url, name: norm.label, sourceLabel: 'web/paste link' });
    }
  }

  await Promise.all(imageJobs.map(async (job) => {
    const maxB = (job.kind === 'text' || job.kind === 'url_text') ? 512 * 1024 : 10 * 1024 * 1024;
    const fetched = await fetchBufferSafe(job.url, maxB, 6500);
    if (!fetched) return;
    if (job.kind === 'audio') {
      const rawCt = (fetched.ctype || '').toLowerCase();
      const mime = rawCt.startsWith('audio/') && rawCt !== 'audio/opus' ? rawCt : job.mime;
      const part = { inlineData: { mimeType: mime, data: fetched.buffer.toString('base64') } };
      inlineParts.push(part);
      audioParts.push(part);
      const durTxt = job.duration ? `~${Math.round(job.duration)}s, ` : '';
      dataContexts.push(`[VOICE MESSAGE / AUDIO (${job.sourceLabel})]: "${job.name}" (${durTxt}${mime}, ${Math.round(fetched.buffer.length / 1024)} KB)`);
    } else if (job.kind === 'inline') {
      hasNonAudioMedia = true;
      const mime = fetched.ctype && (fetched.ctype.startsWith('image/') || fetched.ctype === 'application/pdf' || fetched.ctype.startsWith('audio/'))
        ? fetched.ctype
        : job.mime;
      inlineParts.push({ inlineData: { mimeType: mime, data: fetched.buffer.toString('base64') } });
      dataContexts.push(`[ATTACHED MEDIA (${job.sourceLabel})]: "${job.name}" (${mime}, ${Math.round(fetched.buffer.length / 1024)} KB) — Inspect carefully!`);
    } else if (job.kind === 'url_text') {
      hasNonAudioMedia = true;
      let body = fetched.buffer.toString('utf8');
      if (fetched.ctype.includes('html') || /^\s*<!doctype|^\s*<html/i.test(body)) {
        body = body
          .replace(/<script[\s\S]*?<\/script>/gi, '')
          .replace(/<style[\s\S]*?<\/style>/gi, '')
          .replace(/<[^>]+>/g, ' ')
          .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 7500);
      }
      dataContexts.push(processTextDataAttachment(job.name, Buffer.from(body, 'utf8')));
    } else {
      hasNonAudioMedia = true;
      dataContexts.push(processTextDataAttachment(job.name, fetched.buffer));
    }
  }));

  // Also detect inline pasted JSON / CSV data inside user prompt or replied text (> 3 lines)
  if (dataContexts.length === 0) {
    const combinedText = `${directText || ''}\n${refMsg?.content || ''}`.trim();
    if (combinedText.split('\n').length >= 4 && combinedText.includes(',')) {
      const csv = summarizeCsvData(redact(combinedText));
      if (csv && csv.numericSummary.length) {
        dataContexts.push(`[COMPUTED INLINE CSV STATS | Rows: ${csv.rows}]:\n${csv.numericSummary.join('\n')}`);
      }
    }
  }

  return {
    inlineParts,
    audioParts,
    dataContext: dataContexts.join('\n\n'),
    hasAudio: audioParts.length > 0,
    hasNonAudioMedia,
  };
}

async function renderQuickChartPng(chartSpec) {
  if (!chartSpec || !Array.isArray(chartSpec.labels) || !Array.isArray(chartSpec.datasets)) return null;
  const palette = ['#00E5FF', '#FF6B6B', '#2ECC71', '#F5B041', '#9B59B6', '#EC407A'];
  const chartConfig = {
    type: ['bar', 'line', 'pie', 'doughnut', 'radar'].includes(chartSpec.type) ? chartSpec.type : 'bar',
    data: {
      labels: chartSpec.labels.slice(0, 16),
      datasets: chartSpec.datasets.slice(0, 4).map((ds, i) => ({
        label: String(ds.label || `Series ${i + 1}`).slice(0, 32),
        data: (ds.data || []).slice(0, 16).map(n => Number(n) || 0),
        backgroundColor: chartSpec.type === 'pie' || chartSpec.type === 'doughnut' ? palette : palette[i % palette.length],
        borderColor: palette[i % palette.length],
        borderWidth: 2,
      })),
    },
    options: {
      plugins: {
        legend: { labels: { color: '#E6F7FF', font: { size: 13 } } },
        title: { display: !!chartSpec.title, text: String(chartSpec.title || '').slice(0, 60), color: '#FFFFFF', font: { size: 16 } },
      },
      scales: (chartSpec.type === 'pie' || chartSpec.type === 'doughnut') ? {} : {
        x: { ticks: { color: '#B0BEC5' }, grid: { color: 'rgba(255,255,255,0.08)' } },
        y: { ticks: { color: '#B0BEC5' }, grid: { color: 'rgba(255,255,255,0.1)' } },
      },
    },
  };
  const url = `https://quickchart.io/chart?c=${encodeURIComponent(JSON.stringify(chartConfig))}&w=820&h=460&bkg=%230B141E&f=png`;
  const res = await fetchBufferSafe(url, 3 * 1024 * 1024, 6500);
  if (!res || res.buffer.length < 1000) return null;
  return new AttachmentBuilder(res.buffer, { name: 'flex_chart.png' });
}

async function generateCustomQrPng(dataText) {
  const clean = String(dataText || '').trim().slice(0, 500);
  if (!clean) return null;
  const url = `https://api.qrserver.com/v1/create-qr-code/?size=420x420&margin=16&data=${encodeURIComponent(clean)}`;
  const res = await fetchBufferSafe(url, 2 * 1024 * 1024, 5000);
  if (!res || res.buffer.length < 200) return null;
  return new AttachmentBuilder(res.buffer, { name: 'custom_qr.png' });
}

module.exports = {
  extractMultimodalPayload,
  processTextDataAttachment,
  renderQuickChartPng,
  generateCustomQrPng,
  summarizeCsvData,
};
