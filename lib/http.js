// Petit client HTTP : JSON, nouvelles tentatives sur 429/5xx, et limiteur de débit.

const sleep = ms => new Promise(r => setTimeout(r, ms));

class ApiError extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

async function request(url, { method = 'GET', headers = {}, body, form, retries = 3 } = {}) {
  const opts = { method, headers: { Accept: 'application/json', ...headers } };
  if (form) {
    opts.body = new URLSearchParams(form).toString();
    opts.headers['Content-Type'] = 'application/x-www-form-urlencoded';
  } else if (body !== undefined) {
    opts.body = JSON.stringify(body);
    opts.headers['Content-Type'] = 'application/json';
  }

  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, opts);
    if ((res.status === 429 || res.status >= 500) && attempt < retries) {
      const retryAfter = Number(res.headers.get('retry-after'));
      await sleep(retryAfter > 0 ? Math.min(retryAfter, 30) * 1000 : 1000 * 2 ** attempt);
      continue;
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!res.ok) {
      const msg =
        (data && data.error && (data.error.message || data.error_description || data.error)) ||
        `HTTP ${res.status}`;
      throw new ApiError(typeof msg === 'string' ? msg : JSON.stringify(msg), res.status, data);
    }
    // Deezer renvoie les erreurs avec un code 200
    if (data && data.error && typeof data.error === 'object' && data.error.code !== undefined) {
      if (data.error.code === 4 && attempt < retries) { await sleep(2000 * (attempt + 1)); continue; }
      throw new ApiError(data.error.message || 'Erreur API', 400, data);
    }
    return data;
  }
}

// Garantit un intervalle minimal entre deux appels (ex. iTunes ≈ 20 requêtes/minute).
function rateLimiter(minIntervalMs) {
  let next = 0;
  return async function wait() {
    const now = Date.now();
    const at = Math.max(now, next);
    next = at + minIntervalMs;
    if (at > now) await sleep(at - now);
  };
}

module.exports = { request, rateLimiter, sleep, ApiError };
