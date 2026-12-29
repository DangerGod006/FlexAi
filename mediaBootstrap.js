'use strict';
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

function resolveYtDlpPath() {
  const winTool = path.join(__dirname, 'bin', 'yt-dlp.exe');
  const linTool = path.join(__dirname, 'bin', 'yt-dlp');
  if (process.platform === 'win32' && fs.existsSync(winTool)) return winTool;
  if (process.platform !== 'win32' && fs.existsSync(linTool)) return linTool;
  if (process.platform !== 'win32') return 'yt-dlp';
  return fs.existsSync(winTool) ? winTool : (fs.existsSync(linTool) ? linTool : 'yt-dlp');
}

function resolveFfmpegPath() {
  try {
    const pkgBin = require('ffmpeg-static');
    if (pkgBin && fs.existsSync(pkgBin)) return pkgBin;
  } catch {}
  const localBin = path.join(__dirname, 'bin', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  if (fs.existsSync(localBin)) return localBin;
  return 'ffmpeg';
}

function safeChmod755(filePath) {
  if (process.platform === 'win32') return;
  try {
    if (fs.existsSync(filePath)) fs.chmodSync(filePath, 0o755);
  } catch {}
}

function safeChmodTree(dirPath) {
  if (process.platform === 'win32' || !fs.existsSync(dirPath)) return;
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        safeChmod755(full);
        safeChmodTree(full);
      } else if (entry.isFile() && (/\.so(?:\.|$)/i.test(entry.name) || !entry.name.includes('.'))) {
        safeChmod755(full);
      }
    }
  } catch {}
}

async function canExec(cmd, args = ['--version'], timeout = 12000, env = process.env) {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, { timeout, windowsHide: true, env });
    return { ok: true, output: String(stdout || stderr || '').trim().split(/\r?\n/)[0] };
  } catch (err) {
    return { ok: false, code: err?.code || 'ERR', message: err?.message || String(err) };
  }
}

async function downloadFile(url, destPath, timeoutMs = 120000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const tmp = `${destPath}.tmp-${process.pid}`;
  try {
    const res = await fetch(url, { redirect: 'follow', signal: controller.signal });
    if (!res.ok || !res.body) throw Error(`HTTP ${res.status} downloading ${url}`);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tmp));
    const st = fs.statSync(tmp);
    if (st.size < 100000) throw Error(`Downloaded binary unexpectedly small (${st.size} bytes)`);
    safeChmod755(tmp);
    fs.renameSync(tmp, destPath);
    safeChmod755(destPath);
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch {}
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function ensureFfmpegBinary() {
  let ff = resolveFfmpegPath();
  safeChmod755(ff);
  let check = await canExec(ff, ['-version']);
  if (check.ok) return { ok: true, path: ff, info: check.output };

  const installScript = path.join(__dirname, 'node_modules', 'ffmpeg-static', 'install.js');
  if (fs.existsSync(installScript)) {
    console.log('[MEDIA BOOTSTRAP] ffmpeg missing/unusable; running ffmpeg-static installer...');
    try {
      await execFileAsync(process.execPath, [installScript], {
        cwd: path.dirname(installScript),
        env: { ...process.env, CI: '1' },
        timeout: 120000,
        windowsHide: true,
      });
    } catch (err) {
      console.warn('[MEDIA BOOTSTRAP] ffmpeg-static install warning:', err?.message || err);
    }
    ff = resolveFfmpegPath();
    safeChmod755(ff);
    check = await canExec(ff, ['-version']);
    if (check.ok) return { ok: true, path: ff, info: check.output };
  }

  return { ok: false, path: ff, error: check.message };
}

function getYtDlpEnv() {
  if (process.platform === 'win32') return process.env;
  const tmpDir = path.join(__dirname, '.cache', 'yt-tmp');
  try {
    fs.mkdirSync(tmpDir, { recursive: true });
    const now = Date.now();
    for (const name of fs.readdirSync(tmpDir)) {
      if (!name.startsWith('_MEI')) continue;
      const p = path.join(tmpDir, name);
      try {
        const st = fs.statSync(p);
        if (now - st.mtimeMs > 180000) fs.rmSync(p, { recursive: true, force: true });
      } catch {}
    }
  } catch {}
  return { ...process.env, TMPDIR: tmpDir, TEMP: tmpDir, TMP: tmpDir };
}

async function ensureYtDlpBinary() {
  const binDir = path.join(__dirname, 'bin');
  const linTool = path.join(binDir, 'yt-dlp');
  const linRuntimeDir = path.join(binDir, 'yt-dlp-runtime');
  const linRuntimeBin = path.join(linRuntimeDir, 'yt-dlp_linux');
  safeChmod755(linTool);
  safeChmod755(linRuntimeBin);
  safeChmodTree(linRuntimeDir);
  const env = getYtDlpEnv();

  let yt = resolveYtDlpPath();
  let check = await canExec(yt, ['--version'], 12000, env);
  if (check.ok) return { ok: true, path: yt, info: check.output };

  if (process.platform !== 'win32') {
    const onedirZip = process.arch === 'arm64' ? 'yt-dlp_linux_aarch64.zip' : 'yt-dlp_linux.zip';
    const onedirUrl = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${onedirZip}`;
    const zipTmp = path.join(__dirname, '.cache', `${onedirZip}.tmp`);
    console.log(`[MEDIA BOOTSTRAP] yt-dlp check failed (${check.code || check.message}); installing --onedir ${onedirZip} (zero /tmp extract)...`);
    try {
      await downloadFile(onedirUrl, zipTmp, 150000);
      fs.rmSync(linRuntimeDir, { recursive: true, force: true });
      fs.mkdirSync(linRuntimeDir, { recursive: true });
      const AdmZip = require('adm-zip');
      new AdmZip(zipTmp).extractAllTo(linRuntimeDir, true);
      try { fs.rmSync(zipTmp, { force: true }); } catch {}

      const candidates = ['yt-dlp_linux', 'yt-dlp_linux_aarch64', 'yt-dlp'];
      const foundBin = candidates.find(c => fs.existsSync(path.join(linRuntimeDir, c)));
      if (!foundBin) throw Error(`Executable missing in ${onedirZip}`);

      safeChmod755(path.join(linRuntimeDir, foundBin));
      safeChmodTree(linRuntimeDir);
      fs.mkdirSync(binDir, { recursive: true });
      fs.writeFileSync(linTool, `#!/bin/sh\nexec "$(dirname "$0")/yt-dlp-runtime/${foundBin}" "$@"\n`, { encoding: 'utf8' });
      safeChmod755(linTool);
      yt = resolveYtDlpPath();
      check = await canExec(yt, ['--version'], 15000, env);
      if (check.ok) return { ok: true, path: yt, info: `${check.output} (onedir)` };
    } catch (zipErr) {
      try { fs.rmSync(zipTmp, { force: true }); } catch {}
      console.warn('[MEDIA BOOTSTRAP] onedir zip setup failed, trying single binary:', zipErr?.message || zipErr);
      const assetName = process.arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux';
      const url = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${assetName}`;
      try {
        await downloadFile(url, linTool, 120000);
        yt = resolveYtDlpPath();
        check = await canExec(yt, ['--version'], 12000, env);
        if (check.ok) return { ok: true, path: yt, info: check.output };
      } catch (err) {
        console.warn('[MEDIA BOOTSTRAP] yt-dlp download failed:', err?.message || err);
      }
    }
  }

  return { ok: false, path: yt, error: check.message };
}

let bootPromise = null;
async function ensureMediaBinaries() {
  if (bootPromise) return bootPromise;
  bootPromise = (async () => {
    const [ffRes, ytRes] = await Promise.all([ensureFfmpegBinary(), ensureYtDlpBinary()]);
    console.log(
      `[MEDIA CHECK] ${process.platform}/${process.arch} node=${process.version} | ffmpeg=${ffRes.ok ? ffRes.info : 'ERR:' + ffRes.error} | yt-dlp=${ytRes.ok ? ytRes.info : 'ERR:' + ytRes.error}`
    );
    return { ffmpeg: ffRes, ytdlp: ytRes };
  })();
  return bootPromise;
}

module.exports = {
  resolveYtDlpPath,
  resolveFfmpegPath,
  getYtDlpEnv,
  ensureMediaBinaries,
};
