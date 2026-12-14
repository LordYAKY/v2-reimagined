/**
 * VTuber Stage v2 — Free Global News Reactions Worker (Cloudflare Workers + KV)
 * ----------------------------------------------------------------------------
 * Works with ANY static host: Cloudflare Pages, Vercel, Netlify, GitHub Pages, S3.
 * Free Cloudflare tier includes 100,000 requests/day!
 *
 * SETUP (2 MINUTES):
 * 1. Go to https://dash.cloudflare.com -> Workers & Pages -> KV -> Create namespace: REACTIONS_KV
 * 2. Create a new Worker -> paste this entire file -> Deploy.
 * 3. In Worker Settings -> Bindings -> Add KV Namespace binding:
 *      Variable name: REACTIONS_KV
 *      KV namespace:  REACTIONS_KV
 * 4. Copy your Worker URL (e.g. https://vunit-reactions.yourname.workers.dev)
 *    and paste it into VTuber Studio -> Agency Brand / News -> "Reactions Backend Endpoint".
 *
 * (Tip: If hosting on Cloudflare Pages, you can also place this file at
 *  /functions/api/news-react.js and export onRequest = (ctx) => handle(ctx.request, ctx.env).)
 */

const VALID = new Set(['fire', 'heart', 'sparkle', 'party', 'eyes']);

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '*';
  return {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin'
  };
}

function jsonResp(data, request, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: corsHeaders(request) });
}

function emptyCounts() {
  return { fire: 0, heart: 0, sparkle: 0, party: 0, eyes: 0 };
}

async function getVisitorHash(request, salt, clientVid = '') {
  const ip = request.headers.get('CF-Connecting-IP') || '0.0.0.0';
  const ua = request.headers.get('User-Agent') || '';
  const vid = String(clientVid || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  const raw = new TextEncoder().encode(`${salt}|${ip}|${vid || ua}`);
  const digest = await crypto.subtle.digest('SHA-256', raw);
  return Array.from(new Uint8Array(digest))
    .slice(0, 12)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function loadDb(kv) {
  const raw = await kv.get('reactions_db', 'json');
  if (raw && typeof raw === 'object') {
    return {
      salt: typeof raw.salt === 'string' && raw.salt ? raw.salt : crypto.randomUUID(),
      voters: raw.voters && typeof raw.voters === 'object' ? raw.voters : {},
      totals: raw.totals && typeof raw.totals === 'object' ? raw.totals : {}
    };
  }
  return { salt: crypto.randomUUID(), voters: {}, totals: {} };
}

async function handle(request, env) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(request) });
  }
  const kv = env && env.REACTIONS_KV;
  if (!kv) {
    return jsonResp({ ok: false, error: 'Missing REACTIONS_KV binding.' }, request, 500);
  }

  if (request.method === 'GET') {
    const url = new URL(request.url);
    const db = await loadDb(kv);
    const vHash = await getVisitorHash(request, db.salt, url.searchParams.get('vid') || '');
    const mine = {};
    for (const [aid, map] of Object.entries(db.voters)) {
      if (map && typeof map[vHash] === 'string') mine[aid] = map[vHash];
    }
    return jsonResp({ ok: true, totals: db.totals, mine }, request);
  }

  if (request.method === 'POST') {
    let body = null;
    try {
      body = await request.json();
    } catch {
      return jsonResp({ ok: false, error: 'Invalid JSON.' }, request, 400);
    }
    const articleId = String(body?.articleId || '').trim();
    if (!articleId || !/^[a-zA-Z0-9._-]{1,80}$/.test(articleId)) {
      return jsonResp({ ok: false, error: 'Invalid articleId.' }, request, 400);
    }
    const rxRaw = typeof body?.reaction === 'string' ? body.reaction.trim().toLowerCase() : '';
    const nextRx = VALID.has(rxRaw) ? rxRaw : '';

    const db = await loadDb(kv);
    const vHash = await getVisitorHash(request, db.salt, body?.visitorId || '');
    if (!db.voters[articleId] || typeof db.voters[articleId] !== 'object') db.voters[articleId] = {};
    if (!db.totals[articleId] || typeof db.totals[articleId] !== 'object') db.totals[articleId] = emptyCounts();

    const prevRx = db.voters[articleId][vHash] || '';
    if (prevRx && typeof db.totals[articleId][prevRx] === 'number') {
      db.totals[articleId][prevRx] = Math.max(0, db.totals[articleId][prevRx] - 1);
    }
    if (nextRx) {
      db.voters[articleId][vHash] = nextRx;
      db.totals[articleId][nextRx] = Math.max(0, Number(db.totals[articleId][nextRx] || 0)) + 1;
    } else {
      delete db.voters[articleId][vHash];
    }

    await kv.put('reactions_db', JSON.stringify(db));
    return jsonResp({
      ok: true,
      articleId,
      mine: nextRx || null,
      counts: db.totals[articleId]
    }, request);
  }

  return jsonResp({ ok: false, error: 'Method not allowed.' }, request, 405);
}

export default {
  async fetch(request, env) {
    return handle(request, env);
  }
};
