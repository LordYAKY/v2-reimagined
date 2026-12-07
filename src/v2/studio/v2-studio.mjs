import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { atomicWriteJson, scanModels, toPosix } from '../../../scripts/sync-models.mjs';
import { packAllModels } from '../../../scripts/pack-models.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../../..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const SITE_DATA_PATH = path.join(PUBLIC_DIR, 'site-data.json');
const REACTIONS_PATH = path.join(PUBLIC_DIR, 'news-reactions.json');
const UI_HTML_PATH = path.join(__dirname, 'v2-studio-ui.html');
const EDITION_PATH = path.join(__dirname, 'v2-edition.json');
const BASE_PORT = Number(process.env.V2_STUDIO_PORT || 4176);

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
    keepCreatorNotch: null,
    creator: null,
    permissions: normalizePermissions(DEFAULT_CLIENT_PERMS)
  };
}

const EDITION = loadEdition();

function sanitizeSlug(raw) {
  return String(raw || 'client')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'client';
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

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 8 * 1024 * 1024) {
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

function openBrowser(url) {
  if (process.platform === 'win32') {
    execFile('cmd.exe', ['/c', 'start', '', url], () => undefined);
  } else if (process.platform === 'darwin') {
    execFile('open', [url], () => undefined);
  } else {
    execFile('xdg-open', [url], () => undefined);
  }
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
    '  echo Installing packages ^(first run only^)...',
    '  call npm install --no-audit --no-fund --loglevel=error --no-progress',
    ')',
    'node src/v2/studio/v2-studio.mjs --open',
    'pause',
    ''
  ].join('\r\n');
}

function buildClientReadme(tier, perms) {
  const label = tier.charAt(0).toUpperCase() + tier.slice(1);
  const p = normalizePermissions(perms);
  const lines = [
    `VTuber Stage v2 — ${label} Client Edition`,
    '================================================',
    '',
    '1. EDITING YOUR SITE (VISUAL STUDIO — NO CODING)',
    '   - Double-click Setup-v2.bat to launch your local VTuber Stage v2 Studio.',
    '   - Edit profile identity, specs/pills, traits, hashtags, credits, bio, PV trailer,',
    '     unlimited voice samples (with custom icons), weekly schedule, and official links.',
    ...(tier === 'duo'
      ? ['   - Edit Duo Unit profile, shared bio/specs, duo voice samples, duo schedule, and duo links.']
      : []),
    ...(tier === 'agency'
      ? [
          '   - Edit Agency overview, facts, 3 core pillars, direct inquiries, and official channels.',
          ...(p.allowNews ? ['   - Publish full news articles with full dates, cover images, body copy, and visitor emoji reactions.'] : []),
          ...(p.allowAuditions ? ['   - Update Second Generation Auditions copy, role pills, and application link.'] : []),
          ...(p.allowAddTalents ? ['   - Add, reorder, or remove talents on your agency roster.'] : [])
        ]
      : []),
    '   - Click "Save Changes" (or press Ctrl+S) to save public/site-data.json immediately.',
    '',
    '2. SCHEDULE & WORLDWIDE TIMEZONES',
    '   - Choose your default schedule timezone (e.g. Asia/Tokyo, America/New_York, UTC).',
    '   - Visitors worldwide automatically see streams converted to their own local day, clock, and DST.',
    ...(p.allowSpecialToggle
      ? ['   - Toggle Special Stream visual effects globally, per weekday, or per individual stream.']
      : []),
    '',
    '3. BUILDING & DEPLOYING',
    '   - Run: npm run build',
    '   - Upload the generated dist/ folder to Cloudflare Pages, Netlify, or Vercel.',
    ''
  ];
  return lines.join('\r\n');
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

  if (edition.tier === 'duo' && next.duo && nextTalents.length >= 2) {
    next.duo.partnerIds = [nextTalents[0].id, nextTalents[1].id];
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
        models: models.map((m) => ({ id: m.id, name: m.name, folder: m.folder, iconUrl: m.iconUrl }))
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
      const distSiteData = path.join(ROOT_DIR, 'dist', 'site-data.json');
      if (fs.existsSync(path.join(ROOT_DIR, 'dist'))) {
        fs.copyFileSync(SITE_DATA_PATH, distSiteData);
      }
      sendJson(res, 200, { ok: true, savedAt: new Date().toISOString() });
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

    if (req.method === 'POST' && pathname === '/api/export-v2-client') {
      if (EDITION.isClient) {
        sendJson(res, 403, { ok: false, error: 'Client exports are only available in Master Edition.' });
        return;
      }
      const {
        clientName,
        lockMode,
        lockPhase,
        hideDemoToggles,
        keepCreatorNotch,
        includeEditor,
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

      for (const item of ['package.json', 'package-lock.json', 'tsconfig.json', 'vite.config.ts', 'src']) {
        const srcItem = path.join(ROOT_DIR, item);
        if (fs.existsSync(srcItem)) fs.cpSync(srcItem, path.join(exportDir, item), { recursive: true });
      }
      fs.mkdirSync(path.join(exportDir, 'scripts'), { recursive: true });
      for (const sc of ['sync-models.mjs', 'pack-models.mjs']) {
        const scPath = path.join(ROOT_DIR, 'scripts', sc);
        if (fs.existsSync(scPath)) fs.copyFileSync(scPath, path.join(exportDir, 'scripts', sc));
      }

      let htmlOut = fs.readFileSync(path.join(ROOT_DIR, 'v2.html'), 'utf8');
      const schedCfg = locked.scheduleSettings || {};
      const spOn = schedCfg.enableSpecials === false ? 'off' : 'on';
      const spDays = Array.isArray(schedCfg.specialDays) ? schedCfg.specialDays.join(',') : '';
      htmlOut = htmlOut
        .replace(/data-special-streams="[^"]*"/, `data-special-streams="${spOn}"`)
        .replace(/data-special-days="[^"]*"/, `data-special-days="${spDays}"`);
      fs.writeFileSync(path.join(exportDir, 'index.html'), htmlOut, 'utf8');
      fs.writeFileSync(path.join(exportDir, 'v2.html'), htmlOut, 'utf8');

      const exportPublic = path.join(exportDir, 'public');
      fs.mkdirSync(exportPublic, { recursive: true });
      for (const f of ['live2dcubismcore.min.js', 'schedule.json']) {
        const sp = path.join(PUBLIC_DIR, f);
        if (fs.existsSync(sp)) fs.copyFileSync(sp, path.join(exportPublic, f));
      }
      const audioSrc = path.join(PUBLIC_DIR, 'audio');
      if (fs.existsSync(audioSrc)) fs.cpSync(audioSrc, path.join(exportPublic, 'audio'), { recursive: true });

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
      if (tier === 'duo' && activeTalents.length > 0 && locked.duo) {
        locked.duo.partnerIds = [activeTalents[0].id, activeTalents[1]?.id || activeTalents[0].id];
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

      if (includeEditor !== false) {
        atomicWriteJson(path.join(exportDir, 'src', 'v2', 'studio', 'v2-edition.json'), {
          edition: 'client',
          tier,
          keepCreatorNotch: Boolean(keepCreatorNotch),
          creator: locked.creator,
          permissions: perms,
          exportedAt: new Date().toISOString()
        });
        fs.writeFileSync(path.join(exportDir, 'Setup-v2.bat'), buildClientBat(tier), 'utf8');
      } else {
        fs.rmSync(path.join(exportDir, 'src', 'v2', 'studio'), { recursive: true, force: true });
      }

      fs.writeFileSync(path.join(exportDir, 'README-v2.txt'), buildClientReadme(tier, perms), 'utf8');

      sendJson(res, 200, {
        ok: true,
        tier,
        exportPath: toPosix(path.relative(ROOT_DIR, exportDir)),
        absolutePath: exportDir
      });
      return;
    }

    sendJson(res, 404, { ok: false, error: 'Not found' });
  } catch (err) {
    sendJson(res, 500, { ok: false, error: err?.message || 'Internal error' });
  }
});

const port = await findFreePort(BASE_PORT);
server.listen(port, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${port}/`;
  console.log(`[v2-studio] ${EDITION.isClient ? `Client (${EDITION.tier})` : 'Master'} Editor ready at ${url}`);
  if (process.argv.includes('--open')) openBrowser(url);
});
