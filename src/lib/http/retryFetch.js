const RETRY_DELAYS_MS = [500, 1500, 4000, 10000];
const JITTER_RATIO = 0.25;

function jittered(delayMs) {
  const spread = delayMs * JITTER_RATIO;
  return delayMs + (Math.random() * 2 - 1) * spread;
}

function isRetriableStatus(status) {
  return status >= 500 && status < 600;
}

function isRetriableError(err) {
  if (err?.name === 'AbortError') return false;
  return err instanceof TypeError || err?.name === 'FetchError';
}

export async function fetchWithRetry(url, init = {}, { onRetry, signal } = {}) {
  const totalAttempts = RETRY_DELAYS_MS.length + 1;
  let lastError;

  for (let attempt = 0; attempt < totalAttempts; attempt++) {
    if (signal?.aborted) {
      const err = new Error('Request aborted');
      err.name = 'AbortError';
      throw err;
    }

    let response;
    try {
      response = await fetch(url, { ...init, signal });
    } catch (err) {
      lastError = err;
      if (!isRetriableError(err) || attempt === totalAttempts - 1) throw err;
      const delay = jittered(RETRY_DELAYS_MS[attempt]);
      onRetry?.({ attempt: attempt + 1, totalAttempts, delayMs: delay, reason: err.message || 'network error' });
      await sleep(delay, signal);
      continue;
    }

    if (response.ok || !isRetriableStatus(response.status) || attempt === totalAttempts - 1) {
      return response;
    }

    lastError = new Error(`HTTP ${response.status}`);
    const delay = jittered(RETRY_DELAYS_MS[attempt]);
    onRetry?.({ attempt: attempt + 1, totalAttempts, delayMs: delay, reason: `HTTP ${response.status}` });
    await sleep(delay, signal);
  }

  throw lastError ?? new Error('fetchWithRetry exhausted attempts');
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    const timeoutId = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timeoutId);
      const err = new Error('Request aborted');
      err.name = 'AbortError';
      reject(err);
    };
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort);
  });
}
