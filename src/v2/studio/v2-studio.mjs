import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { atomicWriteJson, scanModels, toPosix } from '../../../scripts/sync-models.mjs';
import { packAllModels, pruneDistRawRigs } from '../../../scripts/pack-models.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../../..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const SITE_DATA_PATH = path.join(PUBLIC_DIR, 'site-data.json');
const REACTIONS_PATH = path.join(PUBLIC_DIR, 'news-reactions.json');
const UI_HTML_PATH = path.join(__dirname, 'v2-studio-ui.html');
const EDITION_PATH = path.join(__dirname, 'v2-edition.json');
const BASE_PORT = Number(process.env.V2_STUDIO_PORT || 4176);
const BASE_PREVIEW_PORT = Number(process.env.V2_PREVIEW_PORT || 3000);

const VALID_REACTIONS = new Set(['fire', 'heart', 'sparkle', 'party', 'eyes']);

const DEFAULT_CLIENT_PERMS = {
  allowPhaseSwitch: true,
  allowThemeColors: true,
  allowModelSwap: true,
  allowAddTalents: true,
  allowSpecialToggle: true,
  allowAuditions: true,
  allowNews: true
};

function normalizePermissions(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (const [k, defVal] of Object.entries(DEFAULT_CLIENT_PERMS)) {
    out[k] = typeof src[k] === 'boolean' ? src[k] : defVal;
  }
  return out;
}

function loadEdition() {
  try {
    if (fs.existsSync(EDITION_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(EDITION_PATH, 'utf8').replace(/^\uFEFF/, ''));
      if (parsed && parsed.edition === 'client' && ['solo', 'duo', 'agency'].includes(parsed.tier)) {
        return {
          isClient: true,
          edition: 'client',
          tier: parsed.tier,
          defaultWorkspace: parsed.defaultWorkspace === 'live' ? 'live' : parsed.defaultWorkspace === 'setup' ? 'setup' : 'auto',
          keepCreatorNotch: Boolean(parsed.keepCreatorNotch),
          creator: parsed.creator || null,
          permissions: normalizePermissions(parsed.permissions)
        };
      }
    }
  } catch {
    // Fallback to master edition
  }
  return {
    isClient: false,
    edition: 'master',
    tier: null,
    defaultWorkspace: 'setup',
    keepCreatorNotch: null,
    creator: null,
    permissions: normalizePermissions(DEFAULT_CLIENT_PERMS)
  };
}

const EDITION = loadEdition();

function sanitizeSlug(raw) {
  return (
    String(raw || 'client')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'client'
  );
}

function sanitizeFileName(raw, fallbackExt = '.bin') {
  const base = path.basename(String(raw || 'file'));
  const ext = (path.extname(base).toLowerCase() || fallbackExt).replace(/[^.a-z0-9]/g, '');
  const stem = base
    .slice(0, base.length - path.extname(base).length)
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '') || `asset-${Date.now().toString(36)}`;
  return `${stem.slice(0, 64)}${ext || fallbackExt}`;
}

function safeJoin(base, rel) {
  const full = path.resolve(base, rel);
  const relBack = path.relative(base, full);
  if (relBack.startsWith('..') || path.isAbsolute(relBack)) {
    throw new Error('Invalid path');
  }
  return full;
}

function readSiteData() {
  if (!fs.existsSync(SITE_DATA_PATH)) return {};
  return JSON.parse(fs.readFileSync(SITE_DATA_PATH, 'utf8').replace(/^\uFEFF/, ''));
}

function readReactionsDb() {
  try {
    if (fs.existsSync(REACTIONS_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(REACTIONS_PATH, 'utf8').replace(/^\uFEFF/, ''));
      if (parsed && typeof parsed === 'object') {
        return {
          salt: typeof parsed.salt === 'string' && parsed.salt ? parsed.salt : crypto.randomBytes(16).toString('hex'),
          voters: parsed.voters && typeof parsed.voters === 'object' ? parsed.voters : {},
          totals: parsed.totals && typeof parsed.totals === 'object' ? parsed.totals : {}
        };
      }
    }
  } catch {
    // Reset cleanly if unreadable
  }
  return { salt: crypto.randomBytes(16).toString('hex'), voters: {}, totals: {} };
}

function getHashedVisitorKey(req, salt) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const ip = fwd || req.socket?.remoteAddress || 'local';
  return crypto.createHash('sha256').update(`${salt}:${ip}`).digest('hex').slice(0, 24);
}

function readJsonBody(req, maxBytes = 16 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function findFreePort(start) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', () => resolve(findFreePort(start + 1)));
    srv.listen(start, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : start;
      srv.close(() => resolve(port));
    });
  });
}

function isPortListening(port) {
  return new Promise((resolve) => {
    const sock = net.connect({ port, host: '127.0.0.1' });
    sock.setTimeout(350);
    sock.on('connect', () => {
      sock.destroy();
      resolve(true);
    });
    sock.on('error', () => resolve(false));
    sock.on('timeout', () => {
      sock.destroy();
      resolve(false);
    });
  });
}

function openBrowser(url) {
  if (process.platform === 'win32') {
    execFile('cmd.exe', ['/c', 'start', '', url], () => undefined);
  } else if (process.platform === 'darwin') {
    execFile('open', [url], () => undefined);
  } else {
    execFile('xdg-open', [url], () => undefined);
  }
}

function openFolderInExplorer(targetDir) {
  const abs = path.resolve(targetDir);
  if (!fs.existsSync(abs)) fs.mkdirSync(abs, { recursive: true });
  if (process.platform === 'win32') {
    spawn('explorer.exe', [abs], { detached: true, stdio: 'ignore' }).unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [abs], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [abs], { detached: true, stdio: 'ignore' }).unref();
  }
}

function runNodeScript(args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout?.on('data', (d) => { out += d.toString(); });
    child.stderr?.on('data', (d) => { err += d.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(out);
      else reject(new Error((err || out || `Process exited with code ${code}`).trim().slice(-800)));
    });
  });
}

let previewChild = null;
let previewPort = 0;

async function ensurePreviewServer() {
  const previewPath = !EDITION.isClient && fs.existsSync(path.join(ROOT_DIR, 'v2.html')) ? '/v2.html' : '/';

  if (previewChild && !previewChild.killed && previewPort > 0) {
    if (await isPortListening(previewPort)) {
      return `http://localhost:${previewPort}${previewPath}`;
    }
  }
  if (await isPortListening(BASE_PREVIEW_PORT)) {
    previewPort = BASE_PREVIEW_PORT;
    return `http://localhost:${previewPort}${previewPath}`;
  }

  const viteBin = path.join(ROOT_DIR, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!fs.existsSync(viteBin)) {
    throw new Error('Vite is not installed yet. Run Setup-v2.bat (or npm install) first.');
  }
  const port = await findFreePort(BASE_PREVIEW_PORT);
  previewChild = spawn(process.execPath, [viteBin, '--port', String(port), '--strictPort', '--host', '127.0.0.1'], {
    cwd: ROOT_DIR,
    stdio: 'ignore'
  });
  previewPort = port;

  const deadline = Date.now() + 12000;
  while (Date.now() < deadline) {
    if (await isPortListening(port)) {
      return `http://localhost:${port}${previewPath}`;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return `http://localhost:${port}${previewPath}`;
}

function cleanupChildren() {
  if (previewChild && !previewChild.killed) {
    try { previewChild.kill(); } catch { /* ignore */ }
    previewChild = null;
  }
}
process.on('exit', cleanupChildren);
process.on('SIGINT', () => { cleanupChildren(); process.exit(0); });
process.on('SIGTERM', () => { cleanupChildren(); process.exit(0); });

function patchHtmlForSiteData(htmlStr, data) {
  let out = htmlStr;
  const schedCfg = data?.scheduleSettings || {};
  const spOn = schedCfg.enableSpecials === false ? 'off' : 'on';
  const spDays = Array.isArray(schedCfg.specialDays) ? schedCfg.specialDays.join(',') : '';
  out = out
    .replace(/data-special-streams="[^"]*"/, `data-special-streams="${spOn}"`)
    .replace(/data-special-days="[^"]*"/, `data-special-days="${spDays}"`);
  const title = typeof data?.siteTitle === 'string' && data.siteTitle.trim() ? data.siteTitle.trim() : '';
  if (title) {
    const safeTitle = title.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
    out = out.replace(/<title>[^<]*<\/title>/i, `<title>${safeTitle}</title>`);
  }
  return out;
}

function buildStandaloneViteConfig() {
  return `import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 3000,
    open: false,
    host: true,
    watch: {
      usePolling: false,
      ignored: ['**/node_modules/**', '**/.git/**', '**/public/**'],
    },
  },
  build: {
    target: 'es2022',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: 'index.html',
      },
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three')) return 'vendor-three';
          if (id.includes('node_modules/pixi.js')) return 'vendor-pixi';
          if (id.includes('untitled-pixi-live2d-engine')) return 'vendor-live2d';
        },
      },
    },
  },
});
`;
}

function buildClientBat(tier) {
  const label = tier.charAt(0).toUpperCase() + tier.slice(1);
  return [
    '@echo off',
    'set NODE_NO_WARNINGS=1',
    `title VTuber Stage v2 (${label} Editor)`,
    'cd /d "%~dp0"',
    'where node >nul 2>nul',
    'if errorlevel 1 (',
    '  echo Node.js is required. Install Node.js LTS from https://nodejs.org',
    '  pause',
    '  exit /b 1',
    ')',
    'if not exist "node_modules" (',
    '  echo Installing packages ^(first run only, may take a minute^)...',
    '  call npm install --no-audit --no-fund --loglevel=error --no-progress',
    '  if errorlevel 1 (',
    '    echo Package installation failed. Check your internet connection and try again.',
    '    pause',
    '    exit /b 1',
    '  )',
    ')',
    'node src/v2/studio/v2-studio.mjs --open',
    'pause',
    ''
  ].join('\r\n');
}

function buildClientGuideText({ tier, perms, includeEditor, domainNote, customNote }) {
  const label = tier.charAt(0).toUpperCase() + tier.slice(1);
  const p = normalizePermissions(perms);
  const lines = [
    '====================================================================',
    `  VTUBER STAGE v2 (${label.toUpperCase()} EDITION) — CLIENT GUIDE`,
    '====================================================================',
    ''
  ];

  if (customNote) {
    lines.push('CREATOR NOTE', `  ${customNote}`, '');
  }

  lines.push(
    '1. PUBLISH ONLINE RIGHT NOW (READY TO UPLOAD)',
    '   Your finished website is already built inside the "dist" folder',
    '   (desktop, vertical screen, and mobile layouts included; raw Live2D rigs are protected).',
    '   - Cloudflare Pages (Free, Recommended):',
    '       dash.cloudflare.com -> Workers & Pages -> Create -> Pages -> Direct Upload -> upload "dist".',
    '   - Netlify Drop (Free):',
    '       app.netlify.com/drop -> drag and drop the "dist" folder.',
    '   - Vercel / Any Static Host:',
    '       Upload the contents of "dist".',
    domainNote
      ? `   - Custom Domain: ${domainNote} (connect under Custom Domains in your host dashboard).`
      : '   - Custom Domain: connect your domain under Custom Domains in your host dashboard.',
    ''
  );

  if (includeEditor) {
    lines.push(
      '2. OPENING YOUR VISUAL EDITOR (NO CODING REQUIRED)',
      '   a) Install Node.js LTS once from https://nodejs.org (skip if already installed).',
      '   b) Double-click "Setup-v2.bat". Your browser opens the local VTuber Stage v2 Studio.',
      '   c) Your editor is split into TWO focused workspaces that edit the exact same site:',
      '',
      '   [WORKSPACE A] FIRST-TIME SETUP (Before Debut / Full Rebrand)',
      '   Use this once when setting up your brand, debut, or doing a major overhaul:',
      '   - Site & Launch: Browser tab title, Pre-Debut / Auto Countdown / Live phase,',
      '     worldwide debut date & time, default timezone, and clock style.',
      tier === 'solo'
        ? '   - Talent Profile: EN/JP names, bio, specs, traits, hashtags, credits, expressions, and official links.'
        : tier === 'duo'
        ? '   - Duo Partners & Unit: Both partner profiles, shared Duo unit identity, bio, specs, expressions, and links.'
        : '   - Roster & Agency Brand: Agency About, facts, pillars, direct inquiries, auditions, and talent profiles.',
      ...(p.allowModelSwap
        ? ['   - Live2D Models: Click "Open Models Folder" to swap your Live2D model, rename expressions (FACE / EYES / OUTFIT), then click "Pack Models".']
        : []),
      '   - Build & Publish: Click "Live Preview" to check changes, then click "Build Website" to refresh "dist".',
      '',
      '   [WORKSPACE B] AFTER GOING LIVE (Fast Weekly & Day-to-Day Updates)',
      '   Use this every week once your site is live—clean, fast, zero brand clutter:',
      '   - Weekly Schedule: Update stream days/times and toggle Special Stream highlights.',
      '   - Video & Voice: Swap your featured YouTube/Twitch/MP4 video and upload new voice clips.',
      ...(tier === 'agency' && p.allowNews
        ? [
            '   - Broadcast News: Publish full articles with dates, upload multi-photo galleries (desktop + phone order), and toggle shared visitor reactions.',
            '   - Shared Reactions: Uploading "dist" to a PHP web host (Hostinger, Namecheap, cPanel, VPS) automatically enables shared counts across all visitors via dist/api/news-react.php. For static-only hosts (Cloudflare Pages, Vercel, Netlify, GitHub Pages), paste a free Cloudflare Worker URL using dist/api/cloudflare-reactions-worker.js.'
          ]
        : []),
      ...(tier === 'agency' && p.allowAuditions
        ? ['   - Auditions: Update Second Generation Auditions copy, role list, and application link anytime.']
        : []),
      '   - Rebuild & Upload: Click "Build Website", then click "Open dist Folder" and re-upload "dist" to your host.',
      ''
    );
  }

  lines.push(
    `${includeEditor ? 3 : 2}. WORLDWIDE TIMEZONES, MEDIA & CONTACT TIPS`,
    '   - Worldwide Schedule: Set your default timezone once (e.g. Asia/Tokyo, America/New_York, UTC).',
    '     Every visitor automatically sees streams converted to their own local day, clock, and DST.',
    '   - Videos: Paste any YouTube URL, Twitch link, or local MP4 path — the player adapts automatically.',
    '   - Voice Samples & Photos: Use the built-in "Upload Audio" / "Upload Photo" buttons inside Studio.',
    '   - Business Email: Use "mailto:you@yourdomain.com" in Links or Inquiries.',
    '     Tip: Cloudflare Email Routing forwards @yourdomain.com to Gmail for free.',
    ...(tier === 'agency'
      ? ['   - Audition Forms: Paste any Google Form, Typeform, or Tally URL into Auditions.']
      : []),
    '   - Protected Live2D Rigs: Raw model folders stay local in "public/". Only optimized .pak bundles go into "dist/".',
    ''
  );

  return lines.join('\r\n');
}

function buildClientGuideHtml(opts) {
  const text = buildClientGuideText(opts);
  const label = opts.tier.charAt(0).toUpperCase() + opts.tier.slice(1);
  const escHtml = (s) => String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const p = normalizePermissions(opts.perms);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>VTuber Stage v2 (${escHtml(label)}) — Client Guide</title>
  <style>
    body{margin:0;background:#080910;color:#f4efe6;font-family:"Segoe UI",system-ui,sans-serif;line-height:1.6;padding:32px 20px 64px;}
    main{max-width:860px;margin:0 auto;}
    h1{font-size:24px;letter-spacing:.06em;text-transform:uppercase;color:#f2cf84;margin:0 0 6px;}
    .sub{color:rgba(244,239,230,.64);margin:0 0 24px;font-size:14px;}
    .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px;margin-bottom:20px;}
    .card{background:#111322;border:1px solid rgba(244,239,230,.1);border-radius:16px;padding:18px 20px;margin-bottom:16px;}
    .card h2{font-size:14px;letter-spacing:.1em;text-transform:uppercase;color:#f2cf84;margin:0 0 10px;}
    ul,ol{margin:0;padding-left:20px;}
    li{margin-bottom:6px;color:rgba(244,239,230,.86);}
    code{background:rgba(255,255,255,.08);padding:2px 6px;border-radius:6px;font-size:13px;}
    .tag{display:inline-block;padding:2px 8px;border-radius:6px;background:rgba(130,118,212,.28);color:#fff;font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;margin-right:6px;}
    pre{white-space:pre-wrap;font-size:12.5px;color:rgba(244,239,230,.64);background:#0a0b14;padding:14px;border-radius:12px;border:1px solid rgba(255,255,255,.06);}
  </style>
</head>
<body>
  <main>
    <h1>VTuber Stage v2 — ${escHtml(label)} Client Guide</h1>
    <p class="sub">Everything you need to publish immediately, run First-Time Setup, and handle quick weekly updates after going live.</p>
    ${opts.customNote ? `<div class="card"><h2>Creator Note</h2><p>${escHtml(opts.customNote)}</p></div>` : ''}
    <div class="card">
      <h2>1. Publish Online Right Now</h2>
      <ol>
        <li>Your finished website is already built in the <code>dist/</code> folder (desktop, vertical screen, and mobile included).</li>
        <li><strong>Cloudflare Pages (Free, Recommended):</strong> Go to <code>dash.cloudflare.com</code> → Workers &amp; Pages → Create → Pages → Direct Upload → upload <code>dist</code>.</li>
        <li><strong>Netlify Drop (Free):</strong> Go to <code>app.netlify.com/drop</code> and drag-and-drop <code>dist</code>.</li>
        <li><strong>Custom Domain:</strong> ${opts.domainNote ? escHtml(opts.domainNote) : 'Connect your domain under Custom Domains inside your host dashboard.'}</li>
      </ol>
    </div>
    ${opts.includeEditor ? `
    <div class="grid">
      <div class="card">
        <h2><span class="tag">Workspace A</span> First-Time Setup</h2>
        <p style="margin:0 0 8px;color:rgba(244,239,230,.68);font-size:13px;">Use once before debut (or for a full rebrand):</p>
        <ul>
          <li>Double-click <code>Setup-v2.bat</code> (install Node.js LTS once from <code>nodejs.org</code> if needed).</li>
          <li>Set your browser tab title, Pre-Debut / Auto Countdown / Live phase, debut timestamp, and default timezone.</li>
          <li>Edit EN/JP names, bio, specs, traits, hashtags, credits, official links, and expression labels.</li>
          ${p.allowModelSwap ? '<li>Swap Live2D models via <strong>Open Models Folder</strong> → <strong>Pack Models</strong>.</li>' : ''}
          <li>Click <strong>Live Preview</strong>, then <strong>Build Website</strong> to update <code>dist/</code>.</li>
        </ul>
      </div>
      <div class="card">
        <h2><span class="tag">Workspace B</span> After Going Live</h2>
        <p style="margin:0 0 8px;color:rgba(244,239,230,.68);font-size:13px;">Use every week once your site is live:</p>
        <ul>
          <li><strong>Weekly Schedule:</strong> Update stream times and Special Stream highlights (auto-converts worldwide).</li>
          <li><strong>Video &amp; Voice:</strong> Swap featured YouTube/Twitch/MP4 links and upload audio clips directly.</li>
          ${opts.tier === 'agency' && p.allowNews ? '<li><strong>Broadcast News &amp; Shared Reactions:</strong> Post full articles, upload gallery photos, and enable visitor reactions. Uploading <code>dist</code> to PHP hosts (Hostinger, Namecheap, cPanel) accumulates reactions across all visitors automatically via <code>api/news-react.php</code>; static hosts (Cloudflare/Vercel/Netlify) can paste a free Worker URL using <code>api/cloudflare-reactions-worker.js</code>.</li>' : ''}
          ${opts.tier === 'agency' && p.allowAuditions ? '<li><strong>Auditions:</strong> Update open roles and application link anytime.</li>' : ''}
          <li>Click <strong>Build Website</strong> → <strong>Open dist Folder</strong> → re-upload <code>dist</code>.</li>
        </ul>
      </div>
    </div>` : ''}
    <details class="card">
      <summary style="cursor:pointer;font-weight:700;color:#f2cf84;text-transform:uppercase;font-size:13px;letter-spacing:.08em;">Full Plain-Text Reference (GUIDE.txt)</summary>
      <pre style="margin-top:12px;">${escHtml(text)}</pre>
    </details>
  </main>
</body>
</html>`;
}

function collectActiveFolders(siteData, tier) {
  const talents = Array.isArray(siteData?.agency?.talents) ? siteData.agency.talents : [];
  const hidden = new Set(siteData?.agency?.hiddenModelIds || []);
  const visible = talents.filter((t) => t && !hidden.has(t.id));
  if (tier === 'solo') {
    return visible[0]?.folderMatch ? [visible[0].folderMatch] : [];
  }
  if (tier === 'duo') {
    const ids = Array.isArray(siteData?.duo?.partnerIds) ? siteData.duo.partnerIds : [];
    const picks = ids.map((id) => talents.find((t) => t.id === id)).filter(Boolean);
    const list = picks.length >= 2 ? picks.slice(0, 2) : visible.slice(0, 2);
    return list.map((t) => t.folderMatch).filter(Boolean);
  }
  return visible.map((t) => t.folderMatch).filter(Boolean);
}

function enforceClientAgreement(current, incoming, edition) {
  const perms = normalizePermissions(edition.permissions);
  const next = JSON.parse(JSON.stringify(incoming || {}));
  next.mode = edition.tier;
  next.showModePreviewToggle = false;
  next.showPhasePreviewToggle = false;

  if (edition.creator) {
    next.creator = { ...edition.creator, showCreatorNotch: Boolean(edition.keepCreatorNotch) };
  } else if (current?.creator) {
    next.creator = { ...current.creator, showCreatorNotch: Boolean(edition.keepCreatorNotch) };
  }

  if (!perms.allowPhaseSwitch && current?.phase) {
    next.phase = current.phase;
  }

  if (!perms.allowSpecialToggle && current?.scheduleSettings) {
    next.scheduleSettings = {
      ...(next.scheduleSettings || {}),
      enableSpecials: current.scheduleSettings.enableSpecials,
      autoDetectSpecials: current.scheduleSettings.autoDetectSpecials,
      specialDays: Array.isArray(current.scheduleSettings.specialDays) ? [...current.scheduleSettings.specialDays] : []
    };
  }

  const curTalents = Array.isArray(current?.agency?.talents) ? current.agency.talents : [];
  const curMap = new Map(curTalents.map((t) => [t.id, t]));
  let nextTalents = Array.isArray(next?.agency?.talents) ? next.agency.talents : [];

  if (edition.tier === 'solo') {
    nextTalents = nextTalents.slice(0, 1);
  } else if (edition.tier === 'duo') {
    nextTalents = nextTalents.slice(0, 2);
  } else if (!perms.allowAddTalents && curTalents.length > 0) {
    nextTalents = curTalents.map((orig) => nextTalents.find((x) => x && x.id === orig.id) || orig);
  }

  nextTalents = nextTalents.map((t, i) => {
    const orig = curMap.get(t.id) || curTalents[i];
    if (!orig) return t;
    const out = { ...t };
    if (!perms.allowThemeColors) {
      out.accentA = orig.accentA;
      out.accentB = orig.accentB;
    }
    if (!perms.allowModelSwap) {
      out.folderMatch = orig.folderMatch;
    }
    return out;
  });

  if (!next.agency) next.agency = {};
  next.agency.talents = nextTalents;

  if (edition.tier === 'solo' && nextTalents[0] && next.debutTimestamp) {
    nextTalents[0].debutTimestamp = next.debutTimestamp;
  }
  if (edition.tier === 'duo' && next.duo) {
    if (nextTalents.length >= 2) {
      next.duo.partnerIds = [nextTalents[0].id, nextTalents[1].id];
    }
    if (next.debutTimestamp && !next.duo.debutTimestamp) {
      next.duo.debutTimestamp = next.debutTimestamp;
    }
  }

  if (!perms.allowAuditions && current?.agency) {
    for (const k of ['auditionTitle', 'auditionBody', 'auditionRoles', 'auditionCtaLabel', 'auditionUrl']) {
      if (k in current.agency) next.agency[k] = current.agency[k];
    }
  }

  if (!perms.allowNews && current?.agency) {
    next.agency.news = current.agency.news || [];
  }

  return next;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = url.pathname;

    if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
      const html = fs.readFileSync(UI_HTML_PATH, 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(html);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/state') {
      const siteData = readSiteData();
      const models = await scanModels({ writeManifest: false, rootDir: ROOT_DIR }).catch(() => []);
      sendJson(res, 200, {
        ok: true,
        edition: EDITION,
        siteData,
        distExists: fs.existsSync(path.join(ROOT_DIR, 'dist', 'index.html')),
        models: models.map((m) => ({
          id: m.id,
          name: m.name,
          folder: m.folder,
          iconUrl: m.iconUrl,
          expressions: Array.isArray(m.expressions)
            ? m.expressions.map((ex) =>
                typeof ex === 'string'
                  ? { id: ex.replace(/\.exp3\.json$/i, ''), file: ex }
                  : { id: (ex.id || ex.name || ex.Name || '').replace(/\.exp3\.json$/i, ''), file: ex.file || ex.File || '' }
              )
            : []
        }))
      });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/news-react') {
      const db = readReactionsDb();
      const visitorKey = getHashedVisitorKey(req, db.salt);
      const mine = {};
      for (const [aid, map] of Object.entries(db.voters)) {
        if (map && typeof map[visitorKey] === 'string') mine[aid] = map[visitorKey];
      }
      sendJson(res, 200, { ok: true, totals: db.totals, mine });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/news-react') {
      const body = await readJsonBody(req);
      const articleId = String(body.articleId || '').trim().slice(0, 80);
      const reaction = body.reaction ? String(body.reaction).trim() : null;
      if (!articleId || (reaction !== null && !VALID_REACTIONS.has(reaction))) {
        sendJson(res, 400, { ok: false, error: 'Invalid articleId or reaction.' });
        return;
      }
      const db = readReactionsDb();
      const visitorKey = getHashedVisitorKey(req, db.salt);
      if (!db.voters[articleId]) db.voters[articleId] = {};
      if (!db.totals[articleId]) db.totals[articleId] = {};

      const prev = db.voters[articleId][visitorKey] || null;
      if (prev && prev !== reaction && db.totals[articleId][prev] > 0) {
        db.totals[articleId][prev] -= 1;
      }
      if (reaction && reaction !== prev) {
        db.voters[articleId][visitorKey] = reaction;
        db.totals[articleId][reaction] = (db.totals[articleId][reaction] || 0) + 1;
      } else if (!reaction && prev) {
        delete db.voters[articleId][visitorKey];
      }
      atomicWriteJson(REACTIONS_PATH, db);
      sendJson(res, 200, {
        ok: true,
        articleId,
        mine: db.voters[articleId][visitorKey] || null,
        counts: db.totals[articleId]
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/site-data') {
      const body = await readJsonBody(req);
      const rawNext = body.siteData && typeof body.siteData === 'object' ? body.siteData : body;
      const next = EDITION.isClient && EDITION.tier ? enforceClientAgreement(readSiteData(), rawNext, EDITION) : rawNext;
      atomicWriteJson(SITE_DATA_PATH, next);

      // Sync <title> & data-special-* attributes onto index.html / v2.html cleanly
      for (const htmlName of EDITION.isClient ? ['index.html', 'v2.html'] : ['v2.html']) {
        const hp = path.join(ROOT_DIR, htmlName);
        if (fs.existsSync(hp)) {
          const curHtml = fs.readFileSync(hp, 'utf8');
          if (curHtml.includes('v2-stage-canvas')) {
            fs.writeFileSync(hp, patchHtmlForSiteData(curHtml, next), 'utf8');
          }
        }
      }

      const distDir = path.join(ROOT_DIR, 'dist');
      if (fs.existsSync(distDir)) {
        fs.copyFileSync(SITE_DATA_PATH, path.join(distDir, 'site-data.json'));
        const distHtml = path.join(distDir, 'index.html');
        if (fs.existsSync(distHtml)) {
          const curDist = fs.readFileSync(distHtml, 'utf8');
          if (curDist.includes('v2-stage-canvas')) {
            fs.writeFileSync(distHtml, patchHtmlForSiteData(curDist, next), 'utf8');
          }
        }
      }
      sendJson(res, 200, { ok: true, savedAt: new Date().toISOString() });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/upload-asset') {
      const { kind, filename, dataBase64 } = await readJsonBody(req, 18 * 1024 * 1024);
      const isAudio = kind === 'audio';
      const subDir = isAudio ? 'audio' : 'images';
      const safeName = sanitizeFileName(filename, isAudio ? '.mp3' : '.png');
      const rawB64 = String(dataBase64 || '').replace(/^data:[^;]+;base64,/, '');
      if (!rawB64) {
        sendJson(res, 400, { ok: false, error: 'Empty file upload.' });
        return;
      }
      const buf = Buffer.from(rawB64, 'base64');
      if (buf.length > 12 * 1024 * 1024) {
        sendJson(res, 400, { ok: false, error: 'File exceeds 12 MB limit.' });
        return;
      }
      const targetDir = path.join(PUBLIC_DIR, subDir);
      fs.mkdirSync(targetDir, { recursive: true });
      const targetFile = safeJoin(targetDir, safeName);
      fs.writeFileSync(targetFile, buf);
      const distSub = path.join(ROOT_DIR, 'dist', subDir);
      if (fs.existsSync(path.join(ROOT_DIR, 'dist'))) {
        fs.mkdirSync(distSub, { recursive: true });
        fs.writeFileSync(safeJoin(distSub, safeName), buf);
      }
      sendJson(res, 200, { ok: true, url: `/${subDir}/${safeName}`, sizeKB: Math.round(buf.length / 1024) });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/open-folder') {
      const { target } = await readJsonBody(req);
      const map = {
        models: PUBLIC_DIR,
        public: PUBLIC_DIR,
        dist: path.join(ROOT_DIR, 'dist'),
        exports: path.join(ROOT_DIR, 'exports'),
        audio: path.join(PUBLIC_DIR, 'audio'),
        images: path.join(PUBLIC_DIR, 'images')
      };
      const dir = map[target] || PUBLIC_DIR;
      openFolderInExplorer(dir);
      sendJson(res, 200, { ok: true, path: dir });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/start-preview') {
      const previewUrl = await ensurePreviewServer();
      sendJson(res, 200, { ok: true, url: previewUrl });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/pack-models') {
      if (EDITION.isClient && !EDITION.permissions.allowModelSwap) {
        sendJson(res, 403, { ok: false, error: 'Model swapping/packing is locked by your package agreement.' });
        return;
      }
      const models = await scanModels({ writeManifest: true, rootDir: ROOT_DIR });
      await packAllModels({ rootDir: ROOT_DIR });
      sendJson(res, 200, { ok: true, count: models.length });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/build-site') {
      const body = await readJsonBody(req);
      if (body && body.siteData && typeof body.siteData === 'object') {
        const next = EDITION.isClient && EDITION.tier ? enforceClientAgreement(readSiteData(), body.siteData, EDITION) : body.siteData;
        atomicWriteJson(SITE_DATA_PATH, next);
      }
      const curData = readSiteData();
      for (const htmlName of EDITION.isClient ? ['index.html', 'v2.html'] : ['v2.html']) {
        const hp = path.join(ROOT_DIR, htmlName);
        if (fs.existsSync(hp)) {
          const curHtml = fs.readFileSync(hp, 'utf8');
          if (curHtml.includes('v2-stage-canvas')) {
            fs.writeFileSync(hp, patchHtmlForSiteData(curHtml, curData), 'utf8');
          }
        }
      }

      if (!EDITION.isClient || EDITION.permissions.allowModelSwap) {
        await scanModels({ writeManifest: true, rootDir: ROOT_DIR });
        await packAllModels({ rootDir: ROOT_DIR });
      }

      const viteBin = path.join(ROOT_DIR, 'node_modules', 'vite', 'bin', 'vite.js');
      if (!fs.existsSync(viteBin)) {
        sendJson(res, 500, { ok: false, error: 'Vite is not installed. Run Setup-v2.bat (npm install) first.' });
        return;
      }
      await runNodeScript([viteBin, 'build'], ROOT_DIR);
      pruneDistRawRigs({ rootDir: ROOT_DIR });

      sendJson(res, 200, {
        ok: true,
        distExists: fs.existsSync(path.join(ROOT_DIR, 'dist', 'index.html')),
        distPath: path.join(ROOT_DIR, 'dist')
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/export-v2-client') {
      if (EDITION.isClient) {
        sendJson(res, 403, { ok: false, error: 'Client exports are only available in Master Edition.' });
        return;
      }
      const {
        clientName,
        lockMode,
        lockPhase,
        defaultWorkspace,
        hideDemoToggles,
        keepCreatorNotch,
        includeEditor,
        clientDomainNote,
        clientCustomNote,
        permissions,
        siteData
      } = await readJsonBody(req);

      const tier = ['solo', 'duo', 'agency'].includes(lockMode) ? lockMode : siteData?.mode || 'solo';
      const perms = normalizePermissions(permissions);
      const slug = `v2-${tier}-${sanitizeSlug(clientName || 'client')}`;
      const exportDir = safeJoin(path.join(ROOT_DIR, 'exports'), slug);
      if (fs.existsSync(exportDir)) fs.rmSync(exportDir, { recursive: true, force: true });
      fs.mkdirSync(exportDir, { recursive: true });

      const locked = JSON.parse(JSON.stringify(siteData || readSiteData()));
      locked.mode = tier;
      if (lockPhase) locked.phase = lockPhase;
      if (hideDemoToggles !== false) {
        locked.showModePreviewToggle = false;
        locked.showPhasePreviewToggle = false;
      }
      locked.creator = { ...(locked.creator || {}), showCreatorNotch: Boolean(keepCreatorNotch) };

      const wantEditor = includeEditor !== false;
      if (wantEditor) {
        for (const item of ['package.json', 'package-lock.json', 'tsconfig.json']) {
          const srcItem = path.join(ROOT_DIR, item);
          if (fs.existsSync(srcItem)) fs.copyFileSync(srcItem, path.join(exportDir, item));
        }
        // Write clean standalone v2-only vite.config.ts (never references v1.html or promo.html!)
        fs.writeFileSync(path.join(exportDir, 'vite.config.ts'), buildStandaloneViteConfig(), 'utf8');

        // Copy ONLY v2 + shared runtime source files (excludes v1 src/main.ts & src/promo/)
        const exportSrc = path.join(exportDir, 'src');
        fs.mkdirSync(exportSrc, { recursive: true });
        for (const sharedFile of ['site.config.ts', 'pakLoader.ts', 'fastCubismRenderer.ts']) {
          const sf = path.join(ROOT_DIR, 'src', sharedFile);
          if (fs.existsSync(sf)) fs.copyFileSync(sf, path.join(exportSrc, sharedFile));
        }
        fs.cpSync(path.join(ROOT_DIR, 'src', 'v2'), path.join(exportSrc, 'v2'), { recursive: true });

        // Bake locked tier, phase & demo toggle flags directly into exported src/site.config.ts
        const exportedCfgPath = path.join(exportSrc, 'site.config.ts');
        if (fs.existsSync(exportedCfgPath)) {
          let cfgSrc = fs.readFileSync(exportedCfgPath, 'utf8');
          cfgSrc = cfgSrc.replace(/(\bmode:\s*)'(?:solo|duo|agency)'/, `$1'${tier}'`);
          cfgSrc = cfgSrc.replace(/(\bphase:\s*)'(?:live|predebut|auto)'/, `$1'${locked.phase || 'live'}'`);
          if (hideDemoToggles !== false) {
            cfgSrc = cfgSrc.replace(/(\bshowModePreviewToggle:\s*)(?:true|false)/, '$1false');
            cfgSrc = cfgSrc.replace(/(\bshowPhasePreviewToggle:\s*)(?:true|false)/, '$1false');
          }
          fs.writeFileSync(exportedCfgPath, cfgSrc, 'utf8');
        }

        fs.mkdirSync(path.join(exportDir, 'scripts'), { recursive: true });
        for (const sc of ['sync-models.mjs', 'pack-models.mjs']) {
          const scPath = path.join(ROOT_DIR, 'scripts', sc);
          if (fs.existsSync(scPath)) fs.copyFileSync(scPath, path.join(exportDir, 'scripts', sc));
        }
      }

      const rawV2Html = fs.readFileSync(path.join(ROOT_DIR, 'v2.html'), 'utf8');
      const htmlOut = patchHtmlForSiteData(rawV2Html, locked);
      if (wantEditor) {
        fs.writeFileSync(path.join(exportDir, 'index.html'), htmlOut, 'utf8');
        fs.writeFileSync(path.join(exportDir, 'v2.html'), htmlOut, 'utf8');
      }

      const exportPublic = path.join(exportDir, 'public');
      fs.mkdirSync(exportPublic, { recursive: true });
      for (const f of ['live2dcubismcore.min.js', 'schedule.json']) {
        const sp = path.join(PUBLIC_DIR, f);
        if (fs.existsSync(sp)) fs.copyFileSync(sp, path.join(exportPublic, f));
      }
      for (const mediaDir of ['audio', 'images', 'api']) {
        const mSrc = path.join(PUBLIC_DIR, mediaDir);
        if (fs.existsSync(mSrc)) fs.cpSync(mSrc, path.join(exportPublic, mediaDir), { recursive: true });
      }

      const activeFolders = new Set(collectActiveFolders(locked, tier));
      for (const folder of activeFolders) {
        const srcModel = safeJoin(PUBLIC_DIR, folder);
        if (fs.existsSync(srcModel)) fs.cpSync(srcModel, safeJoin(exportPublic, folder), { recursive: true });
      }

      const activeTalents = (locked.agency?.talents || []).filter((t) => activeFolders.has(t.folderMatch));
      if (locked.agency) {
        locked.agency.talents = activeTalents;
        locked.agency.hiddenModelIds = [];
      }
      if (tier === 'solo' && activeTalents[0] && locked.debutTimestamp) {
        activeTalents[0].debutTimestamp = locked.debutTimestamp;
      }
      if (tier === 'duo' && activeTalents.length > 0 && locked.duo) {
        locked.duo.partnerIds = [activeTalents[0].id, activeTalents[1]?.id || activeTalents[0].id];
        if (locked.duo.debutTimestamp) locked.debutTimestamp = locked.duo.debutTimestamp;
        else if (locked.debutTimestamp) locked.duo.debutTimestamp = locked.debutTimestamp;
      }
      atomicWriteJson(path.join(exportPublic, 'site-data.json'), locked);

      const allModels = await scanModels({ writeManifest: false, rootDir: ROOT_DIR });
      const exportedModels = allModels
        .filter((m) => activeFolders.has(m.folder))
        .map(({ health: _h, ...pub }) => pub);
      atomicWriteJson(path.join(exportPublic, 'models-manifest.json'), {
        generatedAt: new Date().toISOString(),
        models: exportedModels
      });

      await packAllModels({ rootDir: exportDir });

      // Copy ready-to-upload dist/ bundle (only if root dist/ is a built v2 bundle; prunes raw rigs cleanly!)
      const rootDistHtmlPath = path.join(ROOT_DIR, 'dist', 'index.html');
      const rootDistAssets = path.join(ROOT_DIR, 'dist', 'assets');
      let distIncluded = false;
      if (fs.existsSync(rootDistHtmlPath) && fs.existsSync(rootDistAssets)) {
        const rootDistHtml = fs.readFileSync(rootDistHtmlPath, 'utf8');
        if (rootDistHtml.includes('v2-stage-canvas')) {
          const exportDist = path.join(exportDir, 'dist');
          fs.mkdirSync(exportDist, { recursive: true });
          fs.cpSync(rootDistAssets, path.join(exportDist, 'assets'), { recursive: true });
          fs.writeFileSync(path.join(exportDist, 'index.html'), patchHtmlForSiteData(rootDistHtml, locked), 'utf8');
          fs.cpSync(exportPublic, exportDist, { recursive: true });
          pruneDistRawRigs({ rootDir: exportDir });
          distIncluded = true;
        }
      }

      if (!wantEditor && fs.existsSync(exportPublic)) {
        fs.rmSync(exportPublic, { recursive: true, force: true });
      }

      if (wantEditor) {
        atomicWriteJson(path.join(exportDir, 'src', 'v2', 'studio', 'v2-edition.json'), {
          edition: 'client',
          tier,
          defaultWorkspace: defaultWorkspace === 'live' || defaultWorkspace === 'setup' ? defaultWorkspace : 'auto',
          keepCreatorNotch: Boolean(keepCreatorNotch),
          creator: locked.creator,
          permissions: perms,
          exportedAt: new Date().toISOString()
        });
        fs.writeFileSync(path.join(exportDir, 'Setup-v2.bat'), buildClientBat(tier), 'utf8');
      }

      const guideOpts = {
        tier,
        perms,
        includeEditor: wantEditor,
        domainNote: String(clientDomainNote || '').trim(),
        customNote: String(clientCustomNote || '').trim()
      };
      fs.writeFileSync(path.join(exportDir, 'GUIDE.txt'), buildClientGuideText(guideOpts), 'utf8');
      fs.writeFileSync(path.join(exportDir, 'GUIDE.html'), buildClientGuideHtml(guideOpts), 'utf8');

      sendJson(res, 200, {
        ok: true,
        tier,
        distIncluded,
        exportPath: toPosix(path.relative(ROOT_DIR, exportDir)),
        absolutePath: exportDir,
        modelCount: exportedModels.length
      });
      return;
    }

    sendJson(res, 404, { ok: false, error: 'Not found' });
  } catch (err) {
    sendJson(res, 500, { ok: false, error: err?.message || String(err) });
  }
});

const port = await findFreePort(BASE_PORT);
server.listen(port, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${port}/`;
  console.log(`[v2-studio] Running (${EDITION.isClient ? `${EDITION.tier.toUpperCase()} CLIENT` : 'MASTER'}) at ${url}`);
  if (process.argv.includes('--open')) {
    openBrowser(url);
  }
});
