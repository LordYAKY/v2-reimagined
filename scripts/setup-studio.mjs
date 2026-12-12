import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import {
  ROOT_DIR,
  atomicWriteJson,
  scanModels,
  compressAndSyncModels,
  hasLive2DModel,
  toPosix
} from './sync-models.mjs';
import { packAllModels, pruneDistRawRigs } from './pack-models.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const UI_HTML_PATH = path.join(__dirname, 'setup-ui.html');
const EDITION_CONFIG_PATH = path.join(__dirname, 'studio-edition.json');
const BASE_PORT = Number(process.env.SETUP_PORT || 4174);
const BASE_PREVIEW_PORT = Number(process.env.PREVIEW_PORT || 5173);
let activePort = BASE_PORT;
let activePreviewPort = BASE_PREVIEW_PORT;

/** Loads optional client edition lock config so exported packages stay locked to their tier. */
function loadEditionConfig() {
  try {
    if (!fs.existsSync(EDITION_CONFIG_PATH)) {
      return { isClient: false, edition: 'master', tier: null, keepCreatorNotch: null, creator: null };
    }
    const raw = fs.readFileSync(EDITION_CONFIG_PATH, 'utf8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(raw);
    if (parsed && parsed.edition === 'client' && ['solo', 'duo', 'agency'].includes(parsed.tier)) {
      return {
        isClient: true,
        edition: 'client',
        tier: parsed.tier,
        keepCreatorNotch: Boolean(parsed.keepCreatorNotch),
        creator: parsed.creator && typeof parsed.creator === 'object' ? parsed.creator : null
      };
    }
  } catch {
    // Fallback safely to master when edition config is absent or unreadable
  }
  return { isClient: false, edition: 'master', tier: null, keepCreatorNotch: null, creator: null };
}

const EDITION = loadEditionConfig();
let pendingFallbackImport = null;

function buildStartStudioBat(tier = '') {
  const tierName = tier ? tier.charAt(0).toUpperCase() + tier.slice(1).toLowerCase() : '';
  const titleText = tierName ? `Live2D Stage ${tierName} Editor` : 'Live2D Stage Editor';
  return [
    '@echo off',
    'set NODE_NO_WARNINGS=1',
    `title ${titleText}`,
    'cd /d "%~dp0"',
    '',
    'where node >nul 2>nul',
    'if errorlevel 1 (',
    '  echo Node.js was not found on this PC.',
    '  echo Install Node.js LTS from https://nodejs.org then open Setup.bat again.',
    '  pause',
    '  exit /b 1',
    ')',
    '',
    'if not exist "node_modules" (',
    '  echo Installing required packages ^(first run only, may take a minute^)...',
    '  call npm install --no-audit --no-fund --loglevel=error --no-progress >nul 2>".setup-install.log"',
    '  if errorlevel 1 (',
    '    echo.',
    '    echo Package installation failed. Check your internet connection and try again.',
    '    if exist ".setup-install.log" (',
    '      type ".setup-install.log"',
    '      del /q ".setup-install.log" >nul 2>nul',
    '    )',
    '    pause',
    '    exit /b 1',
    '  )',
    '  if exist ".setup-install.log" del /q ".setup-install.log" >nul 2>nul',
    '  echo Ready.',
    '  echo.',
    ')',
    '',
    `title ${titleText}`,
    `echo Starting ${titleText} ^(keep this window open while editing^)...`,
    'node scripts/setup-studio.mjs --open',
    'pause',
    ''
  ].join('\r\n');
}

function buildClientGuide(opts) {
  const tier = typeof opts === 'string' ? opts : (opts?.tier || 'solo');
  const tierName = tier.charAt(0).toUpperCase() + tier.slice(1).toLowerCase();
  const includeEditor = typeof opts === 'object' ? opts.includeSetupEditor !== false : true;
  const domainNote = typeof opts === 'object' ? String(opts.clientDomainNote || '').trim() : '';
  const customNote = typeof opts === 'object' ? String(opts.clientCustomNote || '').trim() : '';
  const businessEmail = typeof opts === 'object' ? String(opts.businessEmail || '').trim() : '';
  const auditionTarget = typeof opts === 'object' ? String(opts.auditionTarget || '').trim() : '';
  const contactLink = typeof opts === 'object' ? String(opts.contactLink || '').trim() : '';

  const scopeLines =
    tier === 'solo'
      ? [
          '   - Swap your Live2D model folder anytime (opens Windows File Explorer).',
          '   - Edit your bio, profile info, expressions, voice clips, YouTube PV, schedule, and links.',
          '   - Switch between Live, Pre-Debut, or Auto Countdown and adjust theme colors.'
        ]
      : tier === 'duo'
      ? [
          '   - Manage both partner Live2D models and swap Partner 1 / Partner 2 order.',
          '   - Edit the shared Duo page (bio, specs, tags, PV, schedule, links) and each partner profile.',
          '   - Switch between Live, Pre-Debut, or Auto Countdown and adjust theme colors.'
        ]
      : [
          '   - Edit Agency Overview (name, focus pillars, stats, and desktop backdrop images).',
          '   - Update Broadcast posts, agency PV video, and audition link/email.',
          '   - Edit Official contact desks, social channels, and add, reorder, or hide talents.'
        ];

  const lines = [
    `================================================================`,
    `  ${tierName.toUpperCase()} SITE — SETUP GUIDE`,
    `================================================================`,
    ''
  ];

  if (customNote) {
    lines.push('NOTE', `  ${customNote}`, '');
  }

  lines.push(
    '1. PUBLISH ONLINE (READY NOW)',
    '   Your finished website is in the "dist" folder (desktop + mobile included).',
    '   - Cloudflare Pages (free): dash.cloudflare.com -> Workers & Pages -> Create -> Pages -> Direct Upload -> upload "dist".',
    '   - Netlify Drop (free): app.netlify.com/drop -> drag and drop "dist".',
    '   - Vercel or any static host: upload the contents of "dist".',
    domainNote
      ? `   - Domain / Host: ${domainNote} (add it under Custom Domains in your host dashboard).`
      : '   - Custom domain: connect it under Custom Domains in your host dashboard.',
    ''
  );

  if (includeEditor) {
    lines.push(
      '2. EDIT CONTENT OR MODELS (NO CODING)',
      '   a) Install Node.js LTS once from https://nodejs.org (skip if already installed).',
      '   b) Double-click "Setup.bat". Your browser opens the local editor.',
      ...scopeLines,
      '   c) Open the "Build" tab and click "Build Website" to update "dist" for desktop and mobile.',
      '   d) Re-upload the updated "dist" folder to publish.',
      ''
    );
  }

  const nextNum = includeEditor ? 3 : 2;
  if (tier === 'agency') {
    lines.push(
      `${nextNum}. EMAIL & AUDITIONS (IF NEEDED)`,
      '   - Direct email uses "mailto:business@yourdomain.com" (opens the visitor\'s mail app).',
      '   - Free custom-domain email: Cloudflare Email Routing or Zoho Mail Free can forward @yourdomain.com to Gmail.',
      '   - Prefer an application form? Paste any Google Form, Typeform, or Tally URL into Auditions or Official Contact.',
      businessEmail ? `   - Business contact: ${businessEmail}` : '',
      auditionTarget ? `   - Auditions target: ${auditionTarget}` : '',
      '',
      `${nextNum + 1}. VIDEO PV, SCHEDULE & RIGS`,
      '   - Video PV: paste any YouTube URL (watch, youtu.be, or shorts) — the ID is extracted automatically.',
      '   - Weekly schedule: enter each talent\'s stream times in UTC; Broadcast lists them in each visitor\'s local timezone.',
      '   - Live2D models: textures are converted to WebP and packed into .pak bundles automatically when you build.',
      ''
    );
  } else {
    lines.push(
      `${nextNum}. VIDEO PV, SCHEDULE & CONTACT`,
      '   - Video PV: paste any YouTube URL (watch, youtu.be, or shorts) — the ID is extracted automatically.',
      '   - Stream schedule: enter times in UTC; visitors see times converted to their local timezone.',
      '   - Business email (optional): add a link with "mailto:you@yourdomain.com" in Links (Cloudflare Email Routing forwards custom domains to Gmail for free).',
      contactLink ? `   - Configured contact: ${contactLink}` : '',
      '   - Live2D models: textures are converted to WebP and packed into .pak bundles automatically when you build.',
      ''
    );
  }

  return lines.filter((l, i, arr) => !(l === '' && arr[i - 1] === '')).join('\r\n');
}

function openFolderInExplorer(targetDir) {
  if (process.platform === 'win32') {
    spawn('explorer.exe', [path.resolve(targetDir)], { detached: true, stdio: 'ignore' }).unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [path.resolve(targetDir)], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [path.resolve(targetDir)], { detached: true, stdio: 'ignore' }).unref();
  }
}

let activeRootDir = ROOT_DIR;
let viteChild = null;
let viteChildRoot = '';
let viteBootPromise = null;

function getPaths() {
  const pubDir = path.join(activeRootDir, 'public');
  return {
    rootDir: activeRootDir,
    publicDir: pubDir,
    siteDataPath: path.join(pubDir, 'site-data.json'),
    viteBin: path.join(activeRootDir, 'node_modules', 'vite', 'bin', 'vite.js')
  };
}

/** Keeps an existing dist/ folder 100% synced with public/site-data.json and packed bundles on every save/edit. */
function syncDistIfPresent(rootDir, { copyPaks = false } = {}) {
  try {
    const distDir = path.join(rootDir, 'dist');
    if (!fs.existsSync(path.join(distDir, 'index.html'))) return;
    const pubDir = path.join(rootDir, 'public');
    const pubSiteData = path.join(pubDir, 'site-data.json');
    if (fs.existsSync(pubSiteData)) {
      fs.copyFileSync(pubSiteData, path.join(distDir, 'site-data.json'));
    }
    if (copyPaks) {
      const pubPaks = path.join(pubDir, 'paks');
      const distPaks = path.join(distDir, 'paks');
      if (fs.existsSync(pubPaks)) {
        fs.rmSync(distPaks, { recursive: true, force: true });
        fs.cpSync(pubPaks, distPaks, { recursive: true });
      }
    }
    pruneDistRawRigs({ rootDir });
  } catch (err) {
    console.warn('[setup-studio] dist sync warning:', err?.message || err);
  }
}

function isValidProjectDir(dir) {
  return (
    Boolean(dir) &&
    fs.existsSync(path.join(dir, 'package.json')) &&
    fs.existsSync(path.join(dir, 'public'))
  );
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg'
};

function sanitizeSegment(raw) {
  return String(raw || '')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
    .replace(/\.+$/g, '')
    .trim();
}

function clearReadOnlyRecursive(targetPath) {
  if (!fs.existsSync(targetPath)) return;
  try {
    const st = fs.lstatSync(targetPath);
    if (st.isDirectory()) {
      try { fs.chmodSync(targetPath, 0o777); } catch {}
      for (const entry of fs.readdirSync(targetPath)) {
        clearReadOnlyRecursive(path.join(targetPath, entry));
      }
    } else {
      try { fs.chmodSync(targetPath, 0o666); } catch {}
    }
  } catch {
    // Ignore transient stat errors
  }
}

async function safeRemovePath(targetPath) {
  if (!targetPath || !fs.existsSync(targetPath)) return;
  clearReadOnlyRecursive(targetPath);
  try {
    await fs.promises.rm(targetPath, { recursive: true, force: true, maxRetries: 6, retryDelay: 110 });
    return;
  } catch (err) {
    if (!err || (err.code !== 'EPERM' && err.code !== 'EBUSY' && err.code !== 'EACCES')) {
      throw err;
    }
  }

  // On Windows, the local Vite preview watcher or Explorer/Defender can briefly hold a handle to public/<model>.
  // Temporarily stop Vite preview to release directory handles, clear Windows read-only attributes, delete, then restore.
  const hadPreview = Boolean(viteChild && viteChild.exitCode === null);
  if (hadPreview) {
    stopPreviewServer();
    await new Promise((r) => setTimeout(r, 220));
  }

  if (process.platform === 'win32') {
    try {
      await runCommand('attrib', ['-R', '-H', '-S', '/S', '/D', targetPath], path.dirname(targetPath), true);
    } catch {
      // Ignore attrib fallback error
    }
  }
  clearReadOnlyRecursive(targetPath);

  try {
    await fs.promises.rm(targetPath, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 });
  } catch (finalErr) {
    // Last-resort Windows rd /s /q fallback
    if (process.platform === 'win32' && fs.existsSync(targetPath)) {
      await runCommand('cmd.exe', ['/c', 'rd', '/s', '/q', targetPath], path.dirname(targetPath), false).catch(() => {});
      if (fs.existsSync(targetPath)) throw finalErr;
    } else {
      throw finalErr;
    }
  } finally {
    if (hadPreview) {
      void ensurePreviewRunning().catch(() => {});
    }
  }
}

function safeJoin(base, rel) {
  const cleanRel = String(rel || '').replace(/^[/\\]+/, '');
  const resolved = path.resolve(base, cleanRel);
  const normBase = path.resolve(base);
  if (resolved !== normBase && !resolved.startsWith(normBase + path.sep)) {
    throw new Error('Blocked path outside target directory');
  }
  return resolved;
}

function readBodyBuffer(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJsonBody(req) {
  const buf = await readBodyBuffer(req);
  if (!buf.length) return {};
  return JSON.parse(buf.toString('utf8'));
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(payload));
}

function runCommand(cmd, args, cwd, useShell = false) {
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      { cwd, shell: useShell, windowsHide: true, maxBuffer: 1024 * 1024 * 8 },
      (err, stdout, stderr) => {
        if (err) reject(new Error(stderr || stdout || err.message));
        else resolve({ stdout, stderr });
      }
    );
  });
}

function openNativeFolderDialog(title) {
  if (process.platform !== 'win32') {
    return Promise.resolve({ cancelled: true, unsupported: true });
  }
  const safeTitle = String(title || 'Select Folder').replace(/"/g, '').replace(/'/g, "''");
  // Modern Windows 10/11 Explorer IFileOpenDialog (FOS_PICKFOLDERS) with Desktop, Quick Access & Address Bar
  const psScript = `
$code = @"
using System;
using System.Runtime.InteropServices;

public static class ModernFolderPicker {
  [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")]
  private class FileOpenDialog {}

  [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IFileOpenDialog {
    [PreserveSig] int Show(IntPtr parent);
    void SetFileTypes();
    void SetFileTypeIndex();
    void GetFileTypeIndex();
    void Advise();
    void Unadvise();
    void SetOptions(uint fos);
    void GetOptions(out uint pfos);
    void SetDefaultFolder(IShellItem psi);
    void SetFolder(IShellItem psi);
    void GetFolder(out IShellItem ppsi);
    void GetCurrentSelection(out IShellItem ppsi);
    void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
    void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string pszName);
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
    void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
    void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
    void GetResult(out IShellItem ppsi);
  }

  [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IShellItem {
    void BindToHandler();
    void GetParent();
    void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
    void GetAttributes();
    void Compare();
  }

  [DllImport("user32.dll")]
  private static extern IntPtr GetForegroundWindow();

  public static string Pick(string title) {
    var dialog = (IFileOpenDialog)new FileOpenDialog();
    try {
      uint options;
      dialog.GetOptions(out options);
      dialog.SetOptions(options | 0x00000020 | 0x00000040 | 0x00000800);
      if (!string.IsNullOrEmpty(title)) dialog.SetTitle(title);
      dialog.SetOkButtonLabel("Select Folder");
      int hr = dialog.Show(GetForegroundWindow());
      if (hr != 0) return "";
      IShellItem item;
      dialog.GetResult(out item);
      string path;
      item.GetDisplayName(0x80058000, out path);
      return path ?? "";
    } finally {
      Marshal.ReleaseComObject(dialog);
    }
  }
}
"@
Add-Type -TypeDefinition $code -Language CSharp
$picked = [ModernFolderPicker]::Pick('${safeTitle}')
if ($picked) { Write-Output $picked }
`.trim();

  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-Sta', '-Command', psScript],
      { windowsHide: true, maxBuffer: 1024 * 1024 },
      (err, stdout) => {
        if (err) {
          reject(err);
          return;
        }
        const picked = String(stdout || '').trim();
        resolve(picked ? { cancelled: false, path: picked } : { cancelled: true });
      }
    );
  });
}

function isPortOpen(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    const done = (ok) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(350);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

async function findFreePort(startPort, maxTries = 50) {
  for (let i = 0; i < maxTries; i++) {
    const candidate = startPort + i;
    if (await isPortOpen(candidate)) continue;
    const canBind = await new Promise((resolve) => {
      const probe = net.createServer();
      probe.once('error', () => resolve(false));
      probe.once('listening', () => probe.close(() => resolve(true)));
      probe.listen(candidate, '127.0.0.1');
    });
    if (canBind) return candidate;
  }
  return 0;
}

function openBrowserUrl(targetUrl) {
  try {
    if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', targetUrl], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [targetUrl], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [targetUrl], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {
    // User can still open URL manually from terminal log
  }
}

function stopPreviewServer() {
  if (viteChild && viteChild.exitCode === null) {
    try {
      viteChild.kill();
    } catch {
      // Ignore exit race
    }
    viteChild = null;
    viteChildRoot = '';
  }
}

async function ensurePreviewRunning() {
  const { rootDir, viteBin } = getPaths();
  if (viteChild && viteChildRoot !== rootDir) {
    stopPreviewServer();
  }
  if (viteChild && viteChild.exitCode === null && viteChildRoot === rootDir && (await isPortOpen(activePreviewPort))) {
    return { ready: true, url: `http://localhost:${activePreviewPort}` };
  }
  if (!fs.existsSync(viteBin)) {
    throw new Error('Vite is not installed in this project folder. Run npm install first.');
  }
  if (!viteBootPromise) {
    viteBootPromise = (async () => {
      activePreviewPort = await findFreePort(BASE_PREVIEW_PORT);
      if (!activePreviewPort) {
        throw new Error('Could not find an available port for Live Preview.');
      }
      viteChildRoot = rootDir;
      viteChild = spawn(
        process.execPath,
        [viteBin, '--port', String(activePreviewPort), '--strictPort', '--host', '127.0.0.1'],
        { cwd: rootDir, stdio: 'pipe' }
      );
      viteChild.stdout?.resume();
      viteChild.stderr?.resume();
      viteChild.on('error', () => {
        viteChild = null;
        viteChildRoot = '';
      });
      viteChild.on('exit', () => {
        viteChild = null;
        viteChildRoot = '';
      });
      for (let i = 0; i < 60; i++) {
        if (await isPortOpen(activePreviewPort)) {
          return { ready: true, url: `http://localhost:${activePreviewPort}` };
        }
        await new Promise((r) => setTimeout(r, 250));
      }
      throw new Error(`Preview server did not respond on port ${activePreviewPort}`);
    })().finally(() => {
      viteBootPromise = null;
    });
  }
  return viteBootPromise;
}

process.on('uncaughtException', (err) => {
  console.warn('[setup-studio] Handled exception:', err?.message || err);
});
process.on('unhandledRejection', (err) => {
  console.warn('[setup-studio] Handled rejection:', err?.message || err);
});

process.on('exit', stopPreviewServer);
process.on('SIGINT', () => {
  stopPreviewServer();
  process.exit(0);
});
process.on('SIGTERM', () => {
  stopPreviewServer();
  process.exit(0);
});

function defaultSiteData(models) {
  const baseTalents = models.map((m, idx) => {
    const words = m.name.replace(/[^A-Za-z0-9\s]/g, ' ').trim().split(/\s+/).filter(Boolean);
    const firstName = (words[0] || 'TALENT').toUpperCase();
    const lastName = (words[1] || String.fromCharCode(65 + (idx % 26))).toUpperCase();
    return {
      id: m.id,
      folderMatch: m.folder,
      modelUrl: m.modelUrl,
      iconUrl: m.iconUrl,
      firstName,
      lastName,
      nativeFirst: m.name.slice(0, 1) || '星',
      nativeLast: m.name.slice(1, 2) || '月',
      unitTitle: 'OFFICIAL TALENT',
      debutTimestamp: new Date(Date.now() + (14 + idx * 3) * 86400000).toISOString().slice(0, 16) + ':00Z',
      accentA: idx % 3 === 0 ? '#c8c4d4' : idx % 3 === 1 ? '#7b829e' : '#c43a3e',
      accentB: idx % 3 === 0 ? '#c43a3e' : '#c8c4d4',
      shortBio: 'Live2D streamer covering games, chatting, and music.',
      bio: [
        'Live2D streamer covering variety games, chatting, and music.',
        'Edit this profile in the Setup Editor.'
      ],
      specs: [
        { label: 'DEBUT DATE', value: 'OCTOBER 31', revealPhase: 'always' },
        { label: 'SPECIES', value: 'HUMAN', revealPhase: 'always', featured: true },
        { label: 'OSHI MARK', value: '★', revealPhase: 'always', featured: true },
        { label: 'LANGUAGES', value: 'ENGLISH, JAPANESE', revealPhase: 'always' },
        { label: 'BIRTHDAY', value: 'OCTOBER 31', revealPhase: 'live' },
        { label: 'HEIGHT', value: '160 CM', revealPhase: 'live' },
        { label: 'STREAM FOCUS', value: 'GAMES, CHATTING', revealPhase: 'live' },
        { label: 'FAN NAME', value: 'CREW', revealPhase: 'live' },
        { label: 'CHARACTER DESIGN', value: 'OFFICIAL STUDIO', revealPhase: 'always' },
        { label: 'LIVE2D RIG', value: 'OFFICIAL STUDIO', revealPhase: 'always' }
      ],
      traits: [
        { label: 'LIKES', value: 'Tea, indie games, chatting, music', revealPhase: 'live' },
        { label: 'DISLIKES', value: 'Early mornings, slow internet', revealPhase: 'live' },
        { label: 'FAN GUIDELINES', value: 'Fan art and clips are welcome with stream credit', revealPhase: 'always' }
      ],
      hashtags: [
        { label: 'GENERAL', tag: `#${firstName}${lastName}` },
        { label: 'LIVE STREAM', tag: `#${firstName}Live` },
        { label: 'FAN ART', tag: `#${firstName}Art` },
        { label: 'CLIPS', tag: `#${firstName}Clips` }
      ],
      predebutLine: 'REVEALING AT DEBUT',
      media: {
        videoTitle: 'DEBUT TEASER',
        liveVideoTitle: 'ORIGIN PV',
        youtubeId: '',
        videoUrl: '',
        voiceCues: [
          { id: 'greet', label: 'GREETING', audioUrl: '' },
          { id: 'laugh', label: 'LAUGH', audioUrl: '' },
          { id: 'whisper', label: 'WHISPER', audioUrl: '' }
        ]
      },
      expressions: m.expressions.map((e) => ({
        id: e.id,
        label: '',
        category: 'auto',
        file: e.file
      })),
      schedule: [
        [
          { day: 'MON', utcHour: 13, utcMinute: 0, show: 'FREE TALK AND Q&A' },
          { day: 'THU', utcHour: 14, utcMinute: 0, show: 'INDIE HORROR NIGHT' },
          { day: 'SAT', utcHour: 12, utcMinute: 0, show: 'ACOUSTIC KARAOKE' }
        ],
        [
          { day: 'WED', utcHour: 15, utcMinute: 0, show: 'VARIETY CO-OP' },
          { day: 'FRI', utcHour: 16, utcMinute: 0, show: 'DRAWING AND ART REVIEW' },
          { day: 'SUN', utcHour: 13, utcMinute: 0, show: 'SUNDAY CHATTING' }
        ],
        [
          { day: 'THU', utcHour: 17, utcMinute: 0, show: 'RPG PLAYTHROUGH' },
          { day: 'SAT', utcHour: 18, utcMinute: 0, show: 'LATE NIGHT KARAOKE' },
          { day: 'SUN', utcHour: 15, utcMinute: 0, show: 'VIEWER WATCHALONG' }
        ],
        [
          { day: 'FRI', utcHour: 14, utcMinute: 0, show: 'RANKED FPS SESSION' },
          { day: 'SAT', utcHour: 15, utcMinute: 30, show: 'UNARCHIVED SINGING' },
          { day: 'SUN', utcHour: 12, utcMinute: 0, show: 'CHILL DRAWING STREAM' }
        ]
      ][idx % 4],
      credits: [
        { role: 'ARTWORK', creator: 'OFFICIAL STUDIO' },
        { role: 'LIVE2D RIG', creator: 'OFFICIAL STUDIO' }
      ],
      links: [
        { id: 'youtube', label: 'YOUTUBE', url: 'https://youtube.com' },
        { id: 'twitch', label: 'TWITCH', url: 'https://twitch.tv' },
        { id: 'x', label: 'X', url: 'https://x.com' },
        { id: 'discord', label: 'DISCORD', url: 'https://discord.com' },
        { id: 'booth', label: 'BOOTH', url: 'https://booth.pm' }
      ]
    };
  });

  const p0 = baseTalents[0]?.id || 'ling-shi';
  const p1 = baseTalents[1]?.id || p0;

  return {
    mode: 'solo',
    showModePreviewToggle: true,
    phase: 'live',
    showPhasePreviewToggle: true,
    debutTimestamp: '2026-12-20T13:00:00Z',
    materialTheme: 'obsidian-gold',
    customColors: {
      obsidian: '#07070a',
      porcelain: '#f2f0ec',
      gold: '#c8c4d4',
      cinnabar: '#c43a3e',
      wisteria: '#7b829e'
    },
    mobile: {
      quality: 'auto',
      expressionZoom: true,
      modelScale: 1.0,
      modelOffsetY: 0,
      deckSize: 'standard',
      duoFastLoad: true
    },
    talent: {
      introLabel: 'OFFICIAL TALENT PROFILE',
      affiliation: {
        type: 'independent',
        independentTitle: 'INDEPENDENT TALENT',
        predebutTitle: 'PRE-DEBUT',
        agencyName: 'V:UNIT',
        unitName: 'FIRST GENERATION'
      }
    },
    creator: {
      showCreatorNotch: true,
      creditPrefix: 'CONCEPT BY',
      nameFirst: 'YAKI',
      nameLast: 'FUYUMI',
      commissionKicker: '',
      commissionLabel: 'COMMISSION ON CONTRA',
      commissionUrl: 'https://contra.com/yakifuyumi/services?r=yakifuyumi',
      portfolioUrl: 'https://contra.com/yakifuyumi/services?r=yakifuyumi'
    },
    duo: {
      partnerIds: [p0, p1],
      unitFirst: 'SOLSTICE',
      unitLast: 'DUET',
      nativeFirst: '双',
      nativeLast: '月',
      unitTitle: 'OFFICIAL DUO',
      debutTimestamp: '2026-12-20T13:00:00Z',
      accentA: '#c8c4d4',
      accentB: '#7b829e',
      bio: [
        'Two Live2D streamers hosting co-op nights, music covers, and weekly talk streams together.'
      ],
      specs: [
        { label: 'UNIT DEBUT', value: 'NOVEMBER 02', revealPhase: 'always' },
        { label: 'UNIT TYPE', value: 'DUO UNIT', revealPhase: 'always', featured: true },
        { label: 'UNIT MARK', value: '双月', revealPhase: 'always', featured: true },
        { label: 'LANGUAGES', value: 'ENGLISH, JAPANESE', revealPhase: 'always' },
        { label: 'STREAM FOCUS', value: 'CO-OP, MUSIC', revealPhase: 'live' },
        { label: 'FAN NAME', value: 'ECLIPSE', revealPhase: 'live' }
      ],
      traits: [
        { label: 'STREAM STYLE', value: 'Co-op games, chatting, and duet covers', revealPhase: 'live' },
        { label: 'FAN GUIDELINES', value: 'Fan art and clips are welcome with stream credit', revealPhase: 'always' }
      ],
      hashtags: [
        { label: 'GENERAL', tag: '#SolsticeDuet' },
        { label: 'LIVE STREAM', tag: '#SolsticeLive' },
        { label: 'FAN ART', tag: '#SolsticeArt' },
        { label: 'CLIPS', tag: '#SolsticeClips' }
      ],
      predebutLine: 'REVEALING AT DEBUT',
      media: {
        videoTitle: 'DUO DEBUT TEASER',
        liveVideoTitle: 'DUO OFFICIAL PV',
        youtubeId: '',
        videoUrl: '',
        voiceCues: [
          { id: 'duo-greet', label: 'GREETING', audioUrl: '' },
          { id: 'duo-banter', label: 'BANTER', audioUrl: '' }
        ]
      },
      schedule: [
        { day: 'FRI', utcHour: 13, utcMinute: 30, show: 'DUO CO-OP NIGHT' },
        { day: 'SUN', utcHour: 12, utcMinute: 0, show: 'ACOUSTIC DUET NIGHT' }
      ],
      links: [
        { id: 'youtube', label: 'YOUTUBE', url: 'https://youtube.com' },
        { id: 'twitch', label: 'TWITCH', url: 'https://twitch.tv' },
        { id: 'x', label: 'X', url: 'https://x.com' },
        { id: 'discord', label: 'DISCORD', url: 'https://discord.com' }
      ]
    },
    agency: {
      name: 'V:UNIT',
      unit: 'FIRST GENERATION',
      introSubtitle: 'OFFICIAL VTUBER AGENCY',
      overviewHeading: 'ABOUT V:UNIT',
      introSummary: [
        'V:UNIT is an independent VTuber talent agency producing live broadcasts, original music, and events for international audiences.',
        'We handle character production, management, and studio support so our talents can focus on streaming and creative work.'
      ],
      pillars: [
        { label: 'MANAGEMENT', value: 'FULL TALENT SUPPORT AND SCHEDULING' },
        { label: 'MUSIC', value: 'ORIGINAL SINGLES, COVERS, AND LIVE SETS' },
        { label: 'EVENTS', value: 'GLOBAL STREAMS AND OFFICIAL MERCHANDISE' }
      ],
      overviewSpecs: [
        { label: 'FOUNDED', value: '2026', revealPhase: 'always' },
        { label: 'ROSTER', value: 'FIRST GENERATION', revealPhase: 'always', featured: true },
        { label: 'TALENTS', value: `${models.length} ACTIVE`, revealPhase: 'always', featured: true },
        { label: 'LANGUAGES', value: 'EN, JP, CN', revealPhase: 'always' },
        { label: 'HEADQUARTERS', value: 'TOKYO / REMOTE', revealPhase: 'always' },
        { label: 'AUDITIONS', value: 'OPEN FOR GEN II', revealPhase: 'always' }
      ],
      news: [
        { date: 'NOV 19', category: 'NEWS', headline: 'FIRST GENERATION OFFICIAL ROSTER ANNOUNCED' },
        { date: 'NOV 12', category: 'MUSIC', headline: 'DEBUT GROUP SINGLE NOW IN PRODUCTION' },
        { date: 'NOV 04', category: 'AUDITION', headline: 'SECOND GENERATION APPLICATIONS OPEN' }
      ],
      auditionTitle: 'SECOND GENERATION AUDITIONS',
      auditionBody: 'Applications are open for streamers, singers, and entertainers fluent in English or Japanese. Prior streaming experience is welcome.',
      auditionRoles: 'STREAMERS  /  VOCALISTS  /  BILINGUAL TALENT',
      auditionCtaLabel: 'SUBMIT APPLICATION',
      auditionUrl: 'mailto:auditions@v-unit.jp',
      inquiries: [
        {
          title: 'BUSINESS AND SPONSORSHIPS',
          body: 'For brand partnerships, event appearances, and commercial licensing.',
          contact: 'business@v-unit.jp',
          url: 'mailto:business@v-unit.jp'
        },
        {
          title: 'TALENT AUDITIONS',
          body: 'Second Generation applications are reviewed on a rolling basis.',
          contact: 'auditions@v-unit.jp',
          url: 'mailto:auditions@v-unit.jp'
        },
        {
          title: 'FAN WORKS AND PRESS',
          body: 'Non-commercial fan art, stream clips, and press coverage are welcome with talent credit.',
          contact: 'press@v-unit.jp',
          url: 'mailto:press@v-unit.jp'
        }
      ],
      media: {
        videoTitle: 'V:UNIT TEASER PV',
        liveVideoTitle: 'V:UNIT OFFICIAL PV',
        youtubeId: '',
        videoUrl: ''
      },
      officialLinks: [
        { id: 'youtube', label: 'OFFICIAL YOUTUBE', url: 'https://youtube.com' },
        { id: 'x', label: 'OFFICIAL X', url: 'https://x.com' },
        { id: 'bilibili', label: 'OFFICIAL BILIBILI', url: 'https://bilibili.com' },
        { id: 'discord', label: 'COMMUNITY DISCORD', url: 'https://discord.com' },
        { id: 'booth', label: 'OFFICIAL STORE', url: 'https://booth.pm' }
      ],
      ambientArtEchoes: true,
      hiddenModelIds: [],
      talents: baseTalents
    }
  };
}

function loadOrCreateSiteData(models) {
  const { siteDataPath } = getPaths();
  let data;
  if (fs.existsSync(siteDataPath)) {
    try {
      data = JSON.parse(fs.readFileSync(siteDataPath, 'utf8'));
    } catch {
      data = defaultSiteData(models);
    }
  } else {
    data = defaultSiteData(models);
  }

  const defaults = defaultSiteData(models);
  data.customColors = { ...defaults.customColors, ...(data.customColors || {}) };
  data.mobile = { ...defaults.mobile, ...(data.mobile || {}) };
  data.talent = {
    ...defaults.talent,
    ...(data.talent || {}),
    affiliation: {
      ...defaults.talent.affiliation,
      ...(data.talent?.affiliation || {})
    }
  };
  data.creator = { ...defaults.creator, ...(data.creator || {}) };
  data.duo = {
    ...defaults.duo,
    ...(data.duo || {}),
    debutTimestamp: data.duo?.debutTimestamp || data.debutTimestamp || defaults.debutTimestamp,
    media: { ...defaults.duo.media, ...(data.duo?.media || {}) }
  };
  data.agency = {
    ...defaults.agency,
    ...(data.agency || {}),
    media: { ...defaults.agency.media, ...(data.agency?.media || {}) }
  };
  if (!Array.isArray(data.agency.hiddenModelIds)) data.agency.hiddenModelIds = [];

  const existing = Array.isArray(data.agency.talents) ? data.agency.talents : [];
  const mergedTalents = [];

  for (const m of models) {
    const found =
      existing.find((t) => t.id === m.id) ||
      existing.find(
        (t) =>
          t.folderMatch &&
          m.folder.toLowerCase().includes(String(t.folderMatch).toLowerCase())
      );

    if (found) {
      const prevExpMap = new Map(
        (found.expressions || []).map((e) => [String(e.id).toLowerCase(), e])
      );
      const syncedExps = m.expressions.map((me) => {
        const prev = prevExpMap.get(me.id.toLowerCase());
        return {
          id: me.id,
          label: prev?.label || '',
          category: prev?.category || 'auto',
          file: me.file
        };
      });
      const fallbackDebut =
        defaults.agency.talents.find((t) => t.id === m.id)?.debutTimestamp ||
        new Date(Date.now() + (14 + mergedTalents.length * 3) * 86400000).toISOString().slice(0, 16) + ':00Z';
      mergedTalents.push({
        ...found,
        id: m.id,
        folderMatch: m.folder,
        modelUrl: m.modelUrl,
        iconUrl: m.iconUrl,
        shortBio: typeof found.shortBio === 'string' ? found.shortBio : (found.bio?.[0] || ''),
        debutTimestamp: found.debutTimestamp || fallbackDebut,
        expressions: syncedExps
      });
    } else {
      const synth = defaults.agency.talents.find((t) => t.id === m.id);
      if (synth) mergedTalents.push(synth);
    }
  }

  const orderMap = new Map(existing.map((t, i) => [t.id, i]));
  mergedTalents.sort((a, b) => {
    const oa = orderMap.has(a.id) ? orderMap.get(a.id) : 9999;
    const ob = orderMap.has(b.id) ? orderMap.get(b.id) : 9999;
    return oa - ob;
  });

  data.agency.talents = mergedTalents;

  const validIds = new Set(mergedTalents.map((t) => t.id));
  const fallbackA = mergedTalents[0]?.id || '';
  const fallbackB = mergedTalents[1]?.id || fallbackA;
  const pA = validIds.has(data.duo.partnerIds?.[0]) ? data.duo.partnerIds[0] : fallbackA;
  const pB = validIds.has(data.duo.partnerIds?.[1]) ? data.duo.partnerIds[1] : fallbackB;
  data.duo.partnerIds = [pA, pB];

  return enforceEditionRules(data);
}

/** Enforces tier lock, creator notch lock, and model slot bounds in client editions. */
function enforceEditionRules(data) {
  if (!data || typeof data !== 'object' || !EDITION.isClient) return data;

  data.mode = EDITION.tier;
  data.showModePreviewToggle = false;
  data.showPhasePreviewToggle = false;
  data.creator = {
    ...(data.creator || {}),
    ...(EDITION.creator || {}),
    showCreatorNotch: Boolean(EDITION.keepCreatorNotch)
  };
  if (!data.agency || typeof data.agency !== 'object') data.agency = { talents: [], hiddenModelIds: [] };
  if (!data.duo || typeof data.duo !== 'object') data.duo = { partnerIds: [] };

  if (EDITION.tier === 'solo') {
    data.agency.hiddenModelIds = [];
    data.agency.talents = (data.agency.talents || []).slice(0, 1);
    if (data.agency.talents[0]) {
      if (data.debutTimestamp && !data.agency.talents[0].debutTimestamp) {
        data.agency.talents[0].debutTimestamp = data.debutTimestamp;
      } else if (data.agency.talents[0].debutTimestamp && data.debutTimestamp) {
        data.agency.talents[0].debutTimestamp = data.debutTimestamp;
      }
    }
  } else if (EDITION.tier === 'duo') {
    data.agency.hiddenModelIds = [];
    data.agency.talents = (data.agency.talents || []).slice(0, 2);
    const validIds = data.agency.talents.map((t) => t.id);
    if (validIds.length > 0) {
      const cur0 = data.duo.partnerIds?.[0];
      const cur1 = data.duo.partnerIds?.[1];
      const p0 = validIds.includes(cur0) ? cur0 : validIds[0];
      const p1 = validIds.includes(cur1) && cur1 !== p0
        ? cur1
        : validIds.find((id) => id !== p0) || validIds[0];
      data.duo.partnerIds = [p0, p1];
    }
  }

  return data;
}

/** Preserves a talent's user-edited metadata when swapping out its Live2D model folder. */
function migrateTalentProfile(siteData, oldTalent, newModel) {
  if (!siteData?.agency?.talents || !oldTalent || !newModel) return;
  const prevExpMap = new Map(
    (oldTalent.expressions || []).map((e) => [String(e.id).toLowerCase(), e])
  );
  const syncedExps = newModel.expressions.map((me) => {
    const prev = prevExpMap.get(me.id.toLowerCase());
    return {
      id: me.id,
      label: prev?.label || '',
      category: prev?.category || 'auto',
      file: me.file
    };
  });

  const idx = siteData.agency.talents.findIndex(
    (t) => t.id === oldTalent.id || t.folderMatch === oldTalent.folderMatch
  );
  const updated = {
    ...oldTalent,
    id: newModel.id,
    folderMatch: newModel.folder,
    modelUrl: newModel.modelUrl,
    iconUrl: newModel.iconUrl,
    expressions: syncedExps
  };
  if (idx >= 0) {
    siteData.agency.talents[idx] = updated;
  } else {
    siteData.agency.talents.unshift(updated);
  }

  if (Array.isArray(siteData.duo?.partnerIds)) {
    siteData.duo.partnerIds = siteData.duo.partnerIds.map((pid) =>
      pid === oldTalent.id ? newModel.id : pid
    );
  }
  if (Array.isArray(siteData.agency.hiddenModelIds)) {
    siteData.agency.hiddenModelIds = siteData.agency.hiddenModelIds.map((hid) =>
      hid === oldTalent.id ? newModel.id : hid
    );
  }
}

function resolveReplaceFolder(models, explicitReplaceFolder) {
  if (!Array.isArray(models) || models.length === 0) return '';
  if (explicitReplaceFolder && models.some((m) => m.folder === explicitReplaceFolder)) {
    return explicitReplaceFolder;
  }
  if (EDITION.isClient && EDITION.tier === 'solo') {
    return models[0].folder;
  }
  if (EDITION.isClient && EDITION.tier === 'duo' && models.length >= 2) {
    return models[0].folder;
  }
  return '';
}

function listAgencyArtFiles(publicDir) {
  const dir = path.join(publicDir, 'agency-art');
  if (!fs.existsSync(dir)) return [];
  try {
    return fs
      .readdirSync(dir)
      .filter((f) => /\.(webp|png|jpe?g)$/i.test(f))
      .sort()
      .map((f) => `/agency-art/${encodeURIComponent(f)}`);
  } catch {
    return [];
  }
}

function getActiveFoldersForExport(siteData, mode) {
  const hidden = new Set(siteData.agency?.hiddenModelIds || []);
  const visible = (siteData.agency?.talents || []).filter((t) => !hidden.has(t.id));
  if (mode === 'solo') return visible.slice(0, 1).map((t) => t.folderMatch);
  if (mode === 'duo') {
    const ids = new Set(siteData.duo?.partnerIds || []);
    const picked = visible.filter((t) => ids.has(t.id));
    const list = picked.length >= 2 ? picked.slice(0, 2) : visible.slice(0, 2);
    return list.map((t) => t.folderMatch);
  }
  return visible.map((t) => t.folderMatch);
}

const server = http.createServer(async (req, res) => {
  try {
    const { rootDir, publicDir, siteDataPath, viteBin } = getPaths();
    const urlObj = new URL(req.url || '/', `http://localhost:${activePort}`);
    const pathname = decodeURIComponent(urlObj.pathname);

    if (req.method === 'GET' && (pathname === '/' || pathname === '/setup.html')) {
      const html = fs.readFileSync(UI_HTML_PATH, 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(html);
      return;
    }

    if (req.method === 'GET' && pathname.startsWith('/public/')) {
      const target = safeJoin(publicDir, pathname.slice('/public/'.length));
      if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(target).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(target).pipe(res);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/state') {
      const editionInfo = {
        isClient: EDITION.isClient,
        edition: EDITION.edition,
        tier: EDITION.tier,
        keepCreatorNotch: EDITION.keepCreatorNotch
      };
      const distExists = fs.existsSync(path.join(rootDir, 'dist', 'index.html'));
      const projectValid = isValidProjectDir(rootDir);
      if (!projectValid) {
        sendJson(res, 200, {
          ok: true,
          projectDir: rootDir,
          projectValid: false,
          edition: editionInfo,
          distExists,
          models: [],
          siteData: null,
          previewUrl: `http://localhost:${activePreviewPort}`
        });
        return;
      }
      const models = await scanModels({ writeManifest: true, rootDir });
      const siteData = loadOrCreateSiteData(models);
      sendJson(res, 200, {
        ok: true,
        projectDir: rootDir,
        projectValid: true,
        edition: editionInfo,
        distExists,
        models,
        siteData,
        agencyArt: listAgencyArtFiles(publicDir),
        previewUrl: `http://localhost:${activePreviewPort}`
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/browse-project') {
      if (EDITION.isClient) {
        sendJson(res, 403, {
          ok: false,
          error: 'Switching project folders is disabled in this client edition.'
        });
        return;
      }
      const picked = await openNativeFolderDialog('Select your Live2D Stage project folder (containing package.json and public)');
      if (picked.cancelled) {
        sendJson(res, 200, { ok: true, cancelled: true, unsupported: Boolean(picked.unsupported) });
        return;
      }
      if (!isValidProjectDir(picked.path)) {
        sendJson(res, 400, {
          ok: false,
          error: 'That folder is missing package.json or public/. Please select the main project folder.'
        });
        return;
      }
      activeRootDir = picked.path;
      stopPreviewServer();
      const models = await scanModels({ writeManifest: true, rootDir: activeRootDir });
      const siteData = loadOrCreateSiteData(models);
      sendJson(res, 200, {
        ok: true,
        cancelled: false,
        projectDir: activeRootDir,
        projectValid: true,
        models,
        siteData
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/set-project-dir') {
      if (EDITION.isClient) {
        sendJson(res, 403, {
          ok: false,
          error: 'Switching project folders is disabled in this client edition.'
        });
        return;
      }
      const { projectDir } = await readJsonBody(req);
      const clean = String(projectDir || '').replace(/^"+|"+$/g, '').trim();
      if (!isValidProjectDir(clean)) {
        sendJson(res, 400, {
          ok: false,
          error: 'Folder not valid (must contain package.json and public/).'
        });
        return;
      }
      activeRootDir = clean;
      stopPreviewServer();
      const models = await scanModels({ writeManifest: true, rootDir: activeRootDir });
      const siteData = loadOrCreateSiteData(models);
      sendJson(res, 200, {
        ok: true,
        projectDir: activeRootDir,
        projectValid: true,
        models,
        siteData
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/open-dist') {
      const distDir = path.join(rootDir, 'dist');
      const targetDir = fs.existsSync(distDir) ? distDir : rootDir;
      openFolderInExplorer(targetDir);
      sendJson(res, 200, {
        ok: true,
        path: targetDir,
        distExists: fs.existsSync(path.join(distDir, 'index.html'))
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/import-model-browse') {
      const reqBody = await readJsonBody(req).catch(() => ({}));
      const picked = await openNativeFolderDialog('Select a Live2D model folder from any drive');
      if (picked.cancelled) {
        sendJson(res, 200, { ok: true, cancelled: true, unsupported: Boolean(picked.unsupported) });
        return;
      }
      if (!hasLive2DModel(picked.path)) {
        sendJson(res, 400, {
          ok: false,
          error: 'No .model3.json Live2D file was found inside the selected folder.'
        });
        return;
      }
      const folderName = sanitizeSegment(path.basename(picked.path));
      if (!folderName) {
        sendJson(res, 400, { ok: false, error: 'Invalid folder name' });
        return;
      }

      const existingModels = await scanModels({ writeManifest: false, rootDir });
      const prevData = loadOrCreateSiteData(existingModels);
      const replaceFolder = resolveReplaceFolder(existingModels, reqBody.replaceFolder);
      const oldTalent = replaceFolder
        ? prevData.agency.talents.find(
            (t) => t.folderMatch === replaceFolder || (reqBody.replaceTalentId && t.id === reqBody.replaceTalentId)
          )
        : null;

      const destDir = safeJoin(publicDir, folderName);
      const oldDir = replaceFolder ? safeJoin(publicDir, replaceFolder) : '';
      if (path.resolve(picked.path) !== path.resolve(destDir)) {
        if (oldDir && path.resolve(oldDir) === path.resolve(destDir) && fs.existsSync(destDir)) {
          await safeRemovePath(destDir);
        }
        fs.cpSync(picked.path, destDir, { recursive: true, force: true });
      }
      if (oldDir && path.resolve(oldDir) !== path.resolve(destDir) && fs.existsSync(oldDir)) {
        await safeRemovePath(oldDir);
      }

      const comp = await compressAndSyncModels({ rootDir });
      const newModel = comp.models.find((m) => m.folder === folderName);
      if (oldTalent && newModel) {
        migrateTalentProfile(prevData, oldTalent, newModel);
        atomicWriteJson(siteDataPath, enforceEditionRules(prevData));
      }
      const siteData = loadOrCreateSiteData(comp.models);
      atomicWriteJson(siteDataPath, siteData);
      syncDistIfPresent(rootDir, { copyPaks: true });
      sendJson(res, 200, {
        ok: true,
        cancelled: false,
        folderName,
        replaced: Boolean(oldTalent),
        savedMB: comp.savedMB,
        filesOptimized: comp.filesOptimized,
        models: comp.models,
        siteData
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/ensure-preview') {
      const info = await ensurePreviewRunning();
      sendJson(res, 200, { ok: true, ...info });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/save') {
      const body = await readJsonBody(req);
      if (!body.siteData || typeof body.siteData !== 'object') {
        sendJson(res, 400, { ok: false, error: 'Missing siteData payload' });
        return;
      }
      const enforced = enforceEditionRules(JSON.parse(JSON.stringify(body.siteData)));
      atomicWriteJson(siteDataPath, enforced);
      syncDistIfPresent(rootDir);
      const models = await scanModels({ writeManifest: false, rootDir });
      sendJson(res, 200, { ok: true, models, siteData: loadOrCreateSiteData(models) });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/import-start') {
      const { folderName, replaceFolder: explicitReplace } = await readJsonBody(req);
      const cleanName = sanitizeSegment(folderName);
      if (!cleanName) {
        sendJson(res, 400, { ok: false, error: 'Invalid folder name' });
        return;
      }
      const existingModels = await scanModels({ writeManifest: false, rootDir });
      const replaceFolder = resolveReplaceFolder(existingModels, explicitReplace);
      const stageFolder =
        replaceFolder && replaceFolder.toLowerCase() === cleanName.toLowerCase()
          ? `${cleanName}.__incoming_${Date.now()}`
          : cleanName;

      pendingFallbackImport = {
        stageFolder,
        finalFolder: cleanName,
        replaceFolder
      };

      const targetDir = safeJoin(publicDir, stageFolder);
      if (fs.existsSync(targetDir)) {
        await safeRemovePath(targetDir);
      }
      fs.mkdirSync(targetDir, { recursive: true });
      sendJson(res, 200, { ok: true, folderName: stageFolder, finalFolder: cleanName });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/import-file') {
      const folder = sanitizeSegment(urlObj.searchParams.get('folder') || '');
      const rel = String(urlObj.searchParams.get('rel') || '').replace(/\\/g, '/');
      if (!folder || !rel) {
        sendJson(res, 400, { ok: false, error: 'Missing folder or rel path' });
        return;
      }
      const targetDir = safeJoin(publicDir, folder);
      const targetFile = safeJoin(targetDir, rel);
      fs.mkdirSync(path.dirname(targetFile), { recursive: true });
      const buf = await readBodyBuffer(req);
      fs.writeFileSync(targetFile, buf);
      sendJson(res, 200, { ok: true, bytes: buf.length });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/upload-icon') {
      const folder = String(urlObj.searchParams.get('folder') || '');
      const targetDir = safeJoin(publicDir, folder);
      if (!fs.existsSync(targetDir)) {
        sendJson(res, 404, { ok: false, error: 'Model folder not found' });
        return;
      }
      const buf = await readBodyBuffer(req);
      const outPath = path.join(targetDir, 'icon.webp');
      await sharp(buf).resize(512, 512, { fit: 'cover' }).webp({ quality: 88 }).toFile(outPath);
      const models = await scanModels({ writeManifest: true, rootDir });
      const siteData = loadOrCreateSiteData(models);
      atomicWriteJson(siteDataPath, siteData);
      await packAllModels({ rootDir });
      syncDistIfPresent(rootDir, { copyPaks: true });
      sendJson(res, 200, { ok: true, models, siteData });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/upload-audio') {
      const rawName = sanitizeSegment(urlObj.searchParams.get('name') || `cue_${Date.now()}.mp3`);
      const audioDir = path.join(publicDir, 'audio');
      fs.mkdirSync(audioDir, { recursive: true });
      const outPath = safeJoin(audioDir, rawName);
      const buf = await readBodyBuffer(req);
      fs.writeFileSync(outPath, buf);
      const distDir = path.join(rootDir, 'dist');
      if (fs.existsSync(path.join(distDir, 'index.html'))) {
        const distAudioDir = path.join(distDir, 'audio');
        fs.mkdirSync(distAudioDir, { recursive: true });
        fs.writeFileSync(safeJoin(distAudioDir, rawName), buf);
      }
      sendJson(res, 200, { ok: true, audioUrl: `/audio/${encodeURIComponent(rawName)}` });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/upload-agency-art') {
      const rawName = sanitizeSegment(urlObj.searchParams.get('name') || `backdrop_${Date.now()}.webp`);
      const baseName = rawName.replace(/\.[^.]+$/, '') || `backdrop_${Date.now()}`;
      const artDir = path.join(publicDir, 'agency-art');
      fs.mkdirSync(artDir, { recursive: true });
      const fileName = `${baseName}.webp`;
      const outPath = safeJoin(artDir, fileName);
      const buf = await readBodyBuffer(req);
      await sharp(buf)
        .resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 86 })
        .toFile(outPath);
      await packAllModels({ rootDir });
      syncDistIfPresent(rootDir, { copyPaks: true });
      sendJson(res, 200, {
        ok: true,
        url: `/agency-art/${encodeURIComponent(fileName)}`,
        agencyArt: listAgencyArtFiles(publicDir)
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/delete-agency-art') {
      const { file } = await readJsonBody(req);
      const decoded = decodeURIComponent(String(file || '')).replace(/^\/agency-art\//, '');
      const clean = sanitizeSegment(decoded);
      if (clean) {
        const target = safeJoin(path.join(publicDir, 'agency-art'), clean);
        if (fs.existsSync(target)) await safeRemovePath(target);
        await packAllModels({ rootDir });
        syncDistIfPresent(rootDir, { copyPaks: true });
      }
      sendJson(res, 200, { ok: true, agencyArt: listAgencyArtFiles(publicDir) });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/delete-model') {
      const existingModels = await scanModels({ writeManifest: false, rootDir });
      if (EDITION.isClient && EDITION.tier === 'solo') {
        sendJson(res, 403, {
          ok: false,
          error: 'Solo Edition keeps 1 active VTuber. Use Replace Live2D Model to swap rigs.'
        });
        return;
      }
      if (EDITION.isClient && EDITION.tier === 'duo' && existingModels.length <= 2) {
        sendJson(res, 403, {
          ok: false,
          error: 'Duo Edition requires 2 partner models. Use Replace Model to swap a partner rig.'
        });
        return;
      }
      if (existingModels.length <= 1) {
        sendJson(res, 400, {
          ok: false,
          error: 'At least 1 Live2D model must remain on the site.'
        });
        return;
      }

      const { folder } = await readJsonBody(req);
      if (!folder) {
        sendJson(res, 400, { ok: false, error: 'Missing folder' });
        return;
      }
      const targetDir = safeJoin(publicDir, folder);
      if (targetDir === path.resolve(publicDir)) {
        sendJson(res, 400, { ok: false, error: 'Cannot delete public root' });
        return;
      }
      if (fs.existsSync(targetDir)) {
        await safeRemovePath(targetDir);
      }
      const models = await scanModels({ writeManifest: true, rootDir });
      const siteData = loadOrCreateSiteData(models);
      atomicWriteJson(siteDataPath, siteData);
      await packAllModels({ rootDir });
      syncDistIfPresent(rootDir, { copyPaks: true });
      sendJson(res, 200, { ok: true, models, siteData });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/compress-all') {
      let pending = pendingFallbackImport;
      pendingFallbackImport = null;

      let prevData = null;
      let oldTalent = null;
      let finalFolderName = '';
      if (pending) {
        const stageDir = safeJoin(publicDir, pending.stageFolder);
        if (!hasLive2DModel(stageDir)) {
          if (fs.existsSync(stageDir)) await safeRemovePath(stageDir);
          sendJson(res, 400, {
            ok: false,
            error: 'No .model3.json Live2D file was found inside the uploaded folder.'
          });
          return;
        }
        const existingModels = await scanModels({ writeManifest: false, rootDir });
        prevData = loadOrCreateSiteData(existingModels);
        if (pending.replaceFolder) {
          oldTalent = prevData.agency.talents.find((t) => t.folderMatch === pending.replaceFolder) || null;
          const oldDir = safeJoin(publicDir, pending.replaceFolder);
          if (fs.existsSync(oldDir) && path.resolve(oldDir) !== path.resolve(stageDir)) {
            await safeRemovePath(oldDir);
          }
        }
        finalFolderName = pending.finalFolder;
        const finalDir = safeJoin(publicDir, finalFolderName);
        if (path.resolve(stageDir) !== path.resolve(finalDir)) {
          if (fs.existsSync(finalDir)) await safeRemovePath(finalDir);
          fs.renameSync(stageDir, finalDir);
        }
      }

      const result = await compressAndSyncModels({ rootDir });
      if (oldTalent && prevData && finalFolderName) {
        const newModel = result.models.find((m) => m.folder === finalFolderName);
        if (newModel) {
          migrateTalentProfile(prevData, oldTalent, newModel);
          atomicWriteJson(siteDataPath, enforceEditionRules(prevData));
        }
      }
      const siteData = loadOrCreateSiteData(result.models);
      atomicWriteJson(siteDataPath, siteData);
      syncDistIfPresent(rootDir, { copyPaks: true });
      sendJson(res, 200, { ok: true, ...result, siteData });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/build-sync') {
      const body = await readJsonBody(req);
      if (body.siteData) {
        atomicWriteJson(siteDataPath, enforceEditionRules(JSON.parse(JSON.stringify(body.siteData))));
      }
      const comp = await compressAndSyncModels({ rootDir });
      const siteData = loadOrCreateSiteData(comp.models);
      atomicWriteJson(siteDataPath, siteData);
      if (fs.existsSync(viteBin)) {
        await runCommand(process.execPath, [viteBin, 'build', '--emptyOutDir'], rootDir, false);
        pruneDistRawRigs({ rootDir });
      } else {
        await runCommand('npm', ['run', 'build'], rootDir, process.platform === 'win32');
      }
      sendJson(res, 200, {
        ok: true,
        filesOptimized: comp.filesOptimized,
        savedMB: comp.savedMB,
        distExists: fs.existsSync(path.join(rootDir, 'dist', 'index.html')),
        models: comp.models,
        siteData
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/export-client') {
      if (EDITION.isClient) {
        sendJson(res, 403, {
          ok: false,
          error: 'Exporting client builds is only available in Master Studio.'
        });
        return;
      }

      const {
        clientName,
        lockMode,
        lockPhase,
        hideDemoToggles,
        keepCreatorNotch,
        ambientArtEchoes,
        includeSetupEditor,
        includeClientGuide,
        overrideBusinessEmail,
        overrideAuditionTarget,
        overrideContactLink,
        clientDomainNote,
        clientCustomNote,
        siteData
      } = await readJsonBody(req);
      const slug = sanitizeSegment(clientName || 'production').replace(/\s+/g, '') || 'production';
      const exportDir = safeJoin(path.join(rootDir, 'exports'), slug);

      if (fs.existsSync(exportDir)) {
        await safeRemovePath(exportDir);
      }
      fs.mkdirSync(exportDir, { recursive: true });

      const lockedData = JSON.parse(JSON.stringify(siteData));
      const tier = ['solo', 'duo', 'agency'].includes(lockMode) ? lockMode : lockedData.mode || 'solo';
      lockedData.mode = tier;
      lockedData.phase = lockPhase || lockedData.phase || 'live';
      if (hideDemoToggles !== false) {
        lockedData.showModePreviewToggle = false;
        lockedData.showPhasePreviewToggle = false;
      }
      lockedData.creator = {
        ...(lockedData.creator || {}),
        showCreatorNotch: Boolean(keepCreatorNotch)
      };
      if (tier === 'agency' && typeof ambientArtEchoes === 'boolean') {
        lockedData.agency.ambientArtEchoes = ambientArtEchoes;
      }
      const cleanBizEmail = String(overrideBusinessEmail || '').trim();
      if (tier === 'agency' && cleanBizEmail && Array.isArray(lockedData.agency?.inquiries) && lockedData.agency.inquiries[0]) {
        lockedData.agency.inquiries[0].contact = cleanBizEmail;
        lockedData.agency.inquiries[0].url = /^https?:\/\/|^mailto:/i.test(cleanBizEmail)
          ? cleanBizEmail
          : `mailto:${cleanBizEmail}`;
      }
      const cleanAudTarget = String(overrideAuditionTarget || '').trim();
      if (tier === 'agency' && cleanAudTarget) {
        lockedData.agency.auditionUrl = /^https?:\/\/|^mailto:/i.test(cleanAudTarget)
          ? cleanAudTarget
          : `mailto:${cleanAudTarget}`;
        if (Array.isArray(lockedData.agency?.inquiries) && lockedData.agency.inquiries[1]) {
          lockedData.agency.inquiries[1].contact = cleanAudTarget.replace(/^mailto:/i, '');
          lockedData.agency.inquiries[1].url = lockedData.agency.auditionUrl;
        }
      }
      const cleanContact = String(overrideContactLink || '').trim();

      const wantEditor = includeSetupEditor !== false;
      const rootItems = wantEditor
        ? ['index.html', 'package.json', 'package-lock.json', 'tsconfig.json', 'vite.config.ts', 'src', 'scripts']
        : [];
      for (const item of rootItems) {
        const srcItem = path.join(rootDir, item);
        if (fs.existsSync(srcItem)) {
          fs.cpSync(srcItem, path.join(exportDir, item), { recursive: true });
        }
      }

      const exportPublic = path.join(exportDir, 'public');
      fs.mkdirSync(exportPublic, { recursive: true });
      for (const coreFile of ['live2dcubismcore.min.js', 'schedule.json']) {
        const sf = path.join(publicDir, coreFile);
        if (fs.existsSync(sf)) fs.copyFileSync(sf, path.join(exportPublic, coreFile));
      }
      const audioSrc = path.join(publicDir, 'audio');
      if (fs.existsSync(audioSrc)) {
        fs.cpSync(audioSrc, path.join(exportPublic, 'audio'), { recursive: true });
      }
      if (tier === 'agency') {
        const artSrc = path.join(publicDir, 'agency-art');
        if (fs.existsSync(artSrc)) {
          fs.cpSync(artSrc, path.join(exportPublic, 'agency-art'), { recursive: true });
        }
      }

      const activeFolders = new Set(getActiveFoldersForExport(lockedData, tier).filter(Boolean));
      for (const relFolder of activeFolders) {
        const srcModel = safeJoin(publicDir, relFolder);
        if (fs.existsSync(srcModel)) {
          fs.cpSync(srcModel, safeJoin(exportPublic, relFolder), { recursive: true });
        }
      }

      const activeList = (lockedData.agency?.talents || []).filter((t) => activeFolders.has(t.folderMatch));
      lockedData.agency.talents = activeList;
      lockedData.agency.hiddenModelIds = [];
      const upsertContactLink = (linksArr) => {
        if (!cleanContact || !Array.isArray(linksArr)) return;
        const isEmail = cleanContact.includes('@') && !/^https?:\/\//i.test(cleanContact);
        const url = /^https?:\/\/|^mailto:/i.test(cleanContact) ? cleanContact : isEmail ? `mailto:${cleanContact}` : cleanContact;
        const label = isEmail ? 'BUSINESS EMAIL' : 'CONTACT';
        const existingIdx = linksArr.findIndex(
          (l) => /CONTACT|EMAIL|INQUIR/i.test(l.label || '') || /^mailto:/i.test(l.url || '')
        );
        if (existingIdx >= 0) {
          linksArr[existingIdx] = { ...linksArr[existingIdx], label, url };
        } else {
          linksArr.push({ id: 'email', label, url });
        }
      };
      if (tier === 'solo' && activeList[0]) {
        if (lockedData.debutTimestamp) activeList[0].debutTimestamp = lockedData.debutTimestamp;
        upsertContactLink(activeList[0].links);
      }
      if (tier === 'duo' && activeList.length > 0) {
        const p0 = activeList[0].id;
        const p1 = activeList[1]?.id || p0;
        lockedData.duo.partnerIds = [p0, p1];
        if (lockedData.duo.debutTimestamp) {
          lockedData.debutTimestamp = lockedData.duo.debutTimestamp;
        } else if (lockedData.debutTimestamp) {
          lockedData.duo.debutTimestamp = lockedData.debutTimestamp;
        }
        upsertContactLink(lockedData.duo.links);
      }
      atomicWriteJson(path.join(exportPublic, 'site-data.json'), lockedData);

      if (wantEditor) {
        // Bake the locked tier & phase directly into exported src/site.config.ts so zero Solo flash occurs before site-data.json arrives
        const exportedCfgPath = path.join(exportDir, 'src', 'site.config.ts');
        if (fs.existsSync(exportedCfgPath)) {
          let cfgSrc = fs.readFileSync(exportedCfgPath, 'utf8');
          cfgSrc = cfgSrc.replace(/(\bmode:\s*)'(?:solo|duo|agency)'/, `$1'${tier}'`);
          cfgSrc = cfgSrc.replace(/(\bphase:\s*)'(?:live|predebut|auto)'/, `$1'${lockedData.phase || 'live'}'`);
          if (hideDemoToggles !== false) {
            cfgSrc = cfgSrc.replace(/(\bshowModePreviewToggle:\s*)(?:true|false)/, '$1false');
            cfgSrc = cfgSrc.replace(/(\bshowPhasePreviewToggle:\s*)(?:true|false)/, '$1false');
          }
          fs.writeFileSync(exportedCfgPath, cfgSrc, 'utf8');
        }
        // Lock client package scripts/studio-edition.json to its exported tier
        atomicWriteJson(path.join(exportDir, 'scripts', 'studio-edition.json'), {
          edition: 'client',
          tier,
          keepCreatorNotch: Boolean(keepCreatorNotch),
          creator: lockedData.creator,
          exportedAt: new Date().toISOString()
        });
      }

      const allModels = await scanModels({ writeManifest: false, rootDir });
      const exportedModels = allModels
        .filter((m) => activeFolders.has(m.folder))
        .map(({ health: _h, ...pub }) => pub);
      atomicWriteJson(path.join(exportPublic, 'models-manifest.json'), {
        generatedAt: new Date().toISOString(),
        models: exportedModels
      });

      await packAllModels({ rootDir: exportDir });

      const exportDist = path.join(exportDir, 'dist');
      const rootDistAssets = path.join(rootDir, 'dist', 'assets');
      const rootDistHtml = path.join(rootDir, 'dist', 'index.html');
      if (fs.existsSync(rootDistAssets) && fs.existsSync(rootDistHtml)) {
        fs.mkdirSync(exportDist, { recursive: true });
        fs.cpSync(rootDistAssets, path.join(exportDist, 'assets'), { recursive: true });
        fs.copyFileSync(rootDistHtml, path.join(exportDist, 'index.html'));
        fs.cpSync(exportPublic, exportDist, { recursive: true });
        pruneDistRawRigs({ rootDir: exportDir });
      }

      if (!wantEditor && fs.existsSync(exportPublic)) {
        await safeRemovePath(exportPublic);
      }

      if (wantEditor) {
        fs.writeFileSync(path.join(exportDir, 'Setup.bat'), buildStartStudioBat(tier), 'utf8');
      }
      if (includeClientGuide !== false) {
        fs.writeFileSync(
          path.join(exportDir, 'Guide.txt'),
          buildClientGuide({
            tier,
            includeSetupEditor: wantEditor,
            clientDomainNote,
            clientCustomNote,
            businessEmail: tier === 'agency' ? (cleanBizEmail || lockedData.agency?.inquiries?.[0]?.contact || '') : '',
            auditionTarget: tier === 'agency' ? (cleanAudTarget || lockedData.agency?.auditionUrl || '') : '',
            contactLink: tier !== 'agency' ? cleanContact : ''
          }),
          'utf8'
        );
      }

      sendJson(res, 200, {
        ok: true,
        tier,
        exportPath: toPosix(path.relative(rootDir, exportDir)),
        absolutePath: exportDir,
        modelCount: exportedModels.length
      });
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  } catch (err) {
    console.error('[setup-studio]', err?.message || err);
    sendJson(res, 500, { ok: false, error: err?.message || 'Unexpected server error' });
  }
});

server.on('error', (err) => {
  console.warn('[setup-studio] Server notice:', err?.message || err);
});

async function startStudioServer() {
  activePort = await findFreePort(BASE_PORT);
  server.listen(activePort, '127.0.0.1', () => {
    const addr = server.address();
    if (addr && typeof addr === 'object') activePort = addr.port;
    const studioUrl = `http://localhost:${activePort}`;
    console.log('');
    if (EDITION.isClient) {
      const tLabel = EDITION.tier.charAt(0).toUpperCase() + EDITION.tier.slice(1);
      console.log(`  Live2D Stage (${tLabel} Edition)`);
    } else {
      console.log(`  Live2D Stage Editor (Master)`);
      console.log(`  Project   ${activeRootDir}`);
    }
    console.log(`  Editor    ${studioUrl}`);
    console.log('');
    if (process.argv.includes('--open')) {
      openBrowserUrl(studioUrl);
    }
    if (isValidProjectDir(activeRootDir)) {
      ensurePreviewRunning()
        .then((info) => console.log(`  Preview   ${info.url}`))
        .catch((err) => console.warn(`  Preview unavailable: ${err.message}`));
    }
  });
}

void startStudioServer();
