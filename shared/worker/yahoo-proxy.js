/**
 * Cloudflare Worker — CORS Proxy Khusus Yahoo Finance (v8/finance/chart & v10/finance/quoteSummary)
 *
 * Cara Deploy Gratis (tanpa kartu kredit, kuota gratis 100.000 request/hari):
 * 1. Buka https://dash.cloudflare.com -> Workers & Pages -> Create -> Create Worker
 * 2. Beri nama (misal: dti-yahoo-proxy) -> Deploy -> Edit code
 * 3. Hapus kode default, tempel seluruh isi file ini -> Save and Deploy
 * 4. Salin URL worker Anda (misal: https://dti-yahoo-proxy.username.workers.dev)
 * 5. Tempel URL tersebut ke YAHOO_PROXY_URL di file js/config.js
 *
 * Keamanan: Proxy ini HANYA mengizinkan GET ke:
 * - /v8/finance/chart/ milik query1/query2.finance.yahoo.com (?symbol=...)
 * - /v10/finance/quoteSummary/ milik query1/query2.finance.yahoo.com (?summary=...)
 * - /logos/companies/<TICKER>.png milik assets.stockbit.com (?logo=...)
 * (bukan open proxy).
 */

const ALLOWED_ORIGIN = '*'; // Bisa diganti ke 'https://username.github.io' agar lebih ketat
const ALLOWED_RANGES = new Set(['1d', '5d', '1mo', '3mo', '6mo', '1y', '2y', '5y', 'ytd', 'max']);
const ALLOWED_INTERVALS = new Set(['1m', '2m', '5m', '15m', '30m', '60m', '90m', '1h', '1d', '5d', '1wk', '1mo', '3mo']);
const SYMBOL_REGEX = /^[A-Z0-9^._=-]{1,20}$/;
const LOGO_CODE_REGEX = /^[A-Z0-9]{1,10}$/;
const STOCKBIT_LOGO_BASE = 'https://assets.stockbit.com/logos/companies/';
const SUMMARY_MODULES = [
  'price',
  'summaryDetail',
  'defaultKeyStatistics',
  'financialData',
  'assetProfile',
  'earnings',
  'earningsTrend',
  'earningsHistory',
  'recommendationTrend',
  'incomeStatementHistory',
  'incomeStatementHistoryQuarterly'
].join(',');

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Cache session cookie + crumb Yahoo Finance per isolate (30 menit)
let yahooSessionCache = { cookie: '', crumb: '', expiresAt: 0 };
const SESSION_TTL_MS = 30 * 60 * 1000;

function corsHeaders(extra = {}) {
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    ...extra
  };
}

function jsonResponse(body, status = 200, cacheSeconds = 0) {
  return new Response(JSON.stringify(body), {
    status,
    headers: corsHeaders({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheSeconds > 0 ? `public, max-age=${cacheSeconds}` : 'no-store'
    })
  });
}

const UPSTREAM_TIMEOUT_MS = 6000;

async function fetchWithTimeout(url, options = {}, timeoutMs = UPSTREAM_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function extractSetCookieHeader(res) {
  try {
    if (typeof res.headers.getSetCookie === 'function') {
      const list = res.headers.getSetCookie();
      if (list && list.length) {
        return list.map((c) => String(c).split(';')[0]).filter(Boolean).join('; ');
      }
    }
  } catch {}
  const raw = res.headers.get('set-cookie') || '';
  if (!raw) return '';
  return raw
    .split(/,(?=[^;]+=[^;]+)/)
    .map((c) => c.trim().split(';')[0])
    .filter(Boolean)
    .join('; ');
}

async function getYahooCrumb(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && yahooSessionCache.cookie && yahooSessionCache.crumb && now < yahooSessionCache.expiresAt) {
    return yahooSessionCache;
  }

  // Langkah 1: ambil session cookie dari fc.yahoo.com (biasanya balas 404 tapi membawa Set-Cookie)
  const cookieRes = await fetchWithTimeout('https://fc.yahoo.com/', {
    headers: {
      'User-Agent': BROWSER_UA,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
    },
    redirect: 'manual'
  }, 6000);
  const cookie = extractSetCookieHeader(cookieRes);
  if (cookieRes.body) {
    try { await cookieRes.body.cancel(); } catch {}
  }

  if (!cookie) {
    throw new Error('Tidak dapat mengambil session cookie Yahoo Finance');
  }

  // Langkah 2: tukar cookie dengan crumb
  const crumbRes = await fetchWithTimeout('https://query1.finance.yahoo.com/v1/test/getcrumb', {
    headers: {
      'User-Agent': BROWSER_UA,
      'Cookie': cookie,
      'Accept': 'text/plain,*/*'
    }
  }, 6000);

  if (!crumbRes.ok) {
    if (crumbRes.body) {
      try { await crumbRes.body.cancel(); } catch {}
    }
    throw new Error(`Gagal mengambil crumb Yahoo Finance (HTTP ${crumbRes.status})`);
  }

  const crumb = (await crumbRes.text()).trim();
  if (!crumb || crumb.startsWith('<')) {
    throw new Error('Crumb Yahoo Finance tidak valid');
  }

  yahooSessionCache = { cookie, crumb, expiresAt: now + SESSION_TTL_MS };
  return yahooSessionCache;
}

async function fetchFromYahoo(pathAndQuery, extraHeaders = {}, cacheTtl = 30) {
  const hosts = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
  let lastResponse = null;
  let lastError = null;

  for (const host of hosts) {
    const targetUrl = `https://${host}${pathAndQuery}`;
    let res;
    try {
      res = await fetchWithTimeout(targetUrl, {
        headers: {
          'User-Agent': BROWSER_UA,
          'Accept': 'application/json, text/plain, */*',
          'Accept-Language': 'en-US,en;q=0.9',
          ...extraHeaders
        },
        cf: {
          cacheEverything: cacheTtl > 0,
          cacheTtlByStatus: cacheTtl > 0 ? { '200-299': cacheTtl, '400-599': -1 } : undefined
        }
      });
    } catch (err) {
      lastError = err;
      continue;
    }

    if (res.ok || (res.status < 500 && res.status !== 429 && res.status !== 403)) {
      if (lastResponse?.body) {
        try { await lastResponse.body.cancel(); } catch {}
      }
      return res;
    }
    if (lastResponse?.body) {
      try { await lastResponse.body.cancel(); } catch {}
    }
    lastResponse = res;
  }

  if (!lastResponse && lastError) {
    throw lastError;
  }
  return lastResponse;
}

async function handleYahooSummary(symbolRaw) {
  const symbol = (symbolRaw || '').trim().toUpperCase();
  if (!SYMBOL_REGEX.test(symbol)) {
    return jsonResponse({ error: 'Invalid summary symbol format' }, 400);
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    const session = await getYahooCrumb(attempt === 1);
    const params = new URLSearchParams({
      modules: SUMMARY_MODULES,
      formatted: 'false',
      crumb: session.crumb
    });
    const pathAndQuery = `/v10/finance/quoteSummary/${encodeURIComponent(symbol)}?${params.toString()}`;
    const yahooRes = await fetchFromYahoo(pathAndQuery, { Cookie: session.cookie }, 300);

    if (!yahooRes) {
      return jsonResponse({ error: 'Upstream Yahoo Finance unavailable' }, 502);
    }

    if ((yahooRes.status === 401 || yahooRes.status === 403) && attempt === 0) {
      if (yahooRes.body) {
        try { await yahooRes.body.cancel(); } catch {}
      }
      yahooSessionCache = { cookie: '', crumb: '', expiresAt: 0 };
      continue;
    }

    const upstreamType = (yahooRes.headers.get('Content-Type') || '').toLowerCase();
    if (!upstreamType.includes('json')) {
      if (yahooRes.body) {
        try { await yahooRes.body.cancel(); } catch {}
      }
      return jsonResponse(
        { error: `Upstream quoteSummary returned non-JSON (HTTP ${yahooRes.status})` },
        yahooRes.status >= 400 ? yahooRes.status : 502
      );
    }

    const body = await yahooRes.text();
    return new Response(body, {
      status: yahooRes.status,
      headers: corsHeaders({
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': yahooRes.ok ? 'public, max-age=300, s-maxage=300' : 'no-store'
      })
    });
  }

  return jsonResponse({ error: 'Gagal memuat quoteSummary Yahoo Finance' }, 502);
}

async function handleStockbitLogo(codeRaw) {
  const code = (codeRaw || '').trim().toUpperCase();
  if (!LOGO_CODE_REGEX.test(code)) {
    return jsonResponse({ error: 'Invalid logo code format' }, 400);
  }

  const targetUrl = `${STOCKBIT_LOGO_BASE}${encodeURIComponent(code)}.png`;
  const res = await fetchWithTimeout(targetUrl, {
    headers: {
      'User-Agent': BROWSER_UA,
      'Accept': 'image/png,image/webp,image/avif,image/*,*/*;q=0.8'
    },
    cf: {
      cacheEverything: true,
      cacheTtlByStatus: { '200-299': 86400, '400-599': -1 }
    }
  });

  if (!res.ok) {
    if (res.body) {
      try { await res.body.cancel(); } catch {}
    }
    return jsonResponse({ error: `Logo upstream HTTP ${res.status}` }, res.status === 404 ? 404 : 502);
  }

  const contentType = (res.headers.get('Content-Type') || '').toLowerCase();
  if (!contentType.startsWith('image/')) {
    if (res.body) {
      try { await res.body.cancel(); } catch {}
    }
    return jsonResponse({ error: 'Upstream response is not an image' }, 502);
  }

  return new Response(res.body, {
    status: 200,
    headers: corsHeaders({
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=86400, s-maxage=86400'
    })
  });
}

export default {
  async fetch(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }

    if (request.method !== 'GET') {
      return jsonResponse({ error: 'Method not allowed' }, 405);
    }

    const reqUrl = new URL(request.url);
    const logoParam = reqUrl.searchParams.get('logo');
    if (logoParam !== null) {
      try {
        return await handleStockbitLogo(logoParam);
      } catch (err) {
        return jsonResponse({ error: 'Logo proxy fetch failed', detail: String(err?.message || err) }, 502);
      }
    }

    const summaryParam = reqUrl.searchParams.get('summary');
    if (summaryParam !== null) {
      try {
        return await handleYahooSummary(summaryParam);
      } catch (err) {
        return jsonResponse({ error: 'Summary proxy fetch failed', detail: String(err?.message || err) }, 502);
      }
    }

    const symbolRaw = (reqUrl.searchParams.get('symbol') || '').trim().toUpperCase();

    if (!symbolRaw) {
      return jsonResponse(
        {
          ok: true,
          service: 'Folk Trader Yahoo Finance & Logo CORS Proxy',
          usage: '/?symbol=ADRO.JK&range=1mo&interval=1d',
          summary_usage: '/?summary=BBCA.JK',
          logo_usage: '/?logo=BBCA'
        },
        200,
        60
      );
    }

    if (!SYMBOL_REGEX.test(symbolRaw)) {
      return jsonResponse({ error: 'Invalid symbol format' }, 400);
    }

    const intervalRaw = (reqUrl.searchParams.get('interval') || '1d').trim();
    const interval = ALLOWED_INTERVALS.has(intervalRaw) ? intervalRaw : '1d';

    const params = new URLSearchParams({
      interval,
      includePrePost: 'false',
      events: 'div,splits'
    });

    const hasPeriod1 = reqUrl.searchParams.has('period1');
    const hasPeriod2 = reqUrl.searchParams.has('period2');
    const period1 = reqUrl.searchParams.get('period1');
    const period2 = reqUrl.searchParams.get('period2');

    if (hasPeriod1 || hasPeriod2) {
      const p1Trim = (period1 ?? '').trim();
      const p2Trim = (period2 ?? '').trim();
      if (!p1Trim || !p2Trim) {
        return jsonResponse(
          { error: 'Both period1 and period2 are required when either is provided' },
          400
        );
      }
      const p1Num = /^\d+$/.test(p1Trim) ? Number(p1Trim) : NaN;
      const p2Num = /^\d+$/.test(p2Trim) ? Number(p2Trim) : NaN;
      if (!Number.isSafeInteger(p1Num) || !Number.isSafeInteger(p2Num) || p1Num < 0 || p2Num <= p1Num) {
        return jsonResponse(
          { error: 'Invalid period1/period2: expected non-negative integer epoch seconds with period2 > period1' },
          400
        );
      }
      params.set('period1', String(p1Num));
      params.set('period2', String(p2Num));
    } else {
      const rangeRaw = (reqUrl.searchParams.get('range') || '1mo').trim();
      params.set('range', ALLOWED_RANGES.has(rangeRaw) ? rangeRaw : '1mo');
    }

    const pathAndQuery = `/v8/finance/chart/${encodeURIComponent(symbolRaw)}?${params.toString()}`;

    try {
      const yahooRes = await fetchFromYahoo(pathAndQuery);
      if (!yahooRes) {
        return jsonResponse({ error: 'Upstream Yahoo Finance unavailable' }, 502);
      }

      const upstreamType = (yahooRes.headers.get('Content-Type') || '').toLowerCase();
      if (!upstreamType.includes('json')) {
        if (yahooRes.body) {
          try { await yahooRes.body.cancel(); } catch {}
        }
        return jsonResponse(
          { error: `Upstream Yahoo Finance returned non-JSON response (HTTP ${yahooRes.status})` },
          yahooRes.status >= 400 ? yahooRes.status : 502,
          0
        );
      }

      const body = await yahooRes.text();
      return new Response(body, {
        status: yahooRes.status,
        headers: corsHeaders({
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': yahooRes.ok ? 'public, max-age=30, s-maxage=30' : 'no-store'
        })
      });
    } catch (err) {
      return jsonResponse({ error: 'Proxy fetch failed', detail: String(err?.message || err) }, 502);
    }
  }
};
