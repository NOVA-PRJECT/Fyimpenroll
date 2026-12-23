const RECOVERY_TOKEN_HASH_PATTERN = /^(?:pkce_)?[a-fA-F0-9]{40,128}$/

export function isValidRecoveryTokenFormat(tokenHash: string): boolean {
  return RECOVERY_TOKEN_HASH_PATTERN.test(tokenHash)
}

export async function requestRecoveryEmail(
  email: string,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  const response = await fetcher('/api/auth/recovery/request', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  })
  if (response.status === 429 || response.status >= 500) {
    const payload = await response.json().catch(() => ({}))
    const serverMessage = Array.isArray(payload?.message) ? payload.message[0] : payload?.message
    const retryHeader = Number(response.headers?.get?.('Retry-After'))
    const waitFallback = Number.isFinite(retryHeader) && retryHeader > 0
      ? `in ${retryHeader < 60 ? `${Math.ceil(retryHeader)} seconds` : `${Math.ceil(retryHeader / 60)} minute${Math.ceil(retryHeader / 60) === 1 ? '' : 's'}`}`
      : 'a moment'
    throw new Error(
      (typeof serverMessage === 'string' && serverMessage.trim()) ||
        (response.status === 429
          ? `Too many password reset requests. Please try again ${waitFallback}.`
          : 'Unable to contact authentication service right now. Please try again shortly.'),
    )
  }
  return response
}

export async function checkRecoverySession(
  fetcher: typeof fetch = fetch,
): Promise<{ authenticated: boolean }> {
  try {
    const response = await fetcher('/api/auth/recovery/session', {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
    })
    if (!response.ok) return { authenticated: false }
    const payload = await response.json().catch(() => ({}))
    return { authenticated: payload?.authenticated === true }
  } catch {
    return { authenticated: false }
  }
}

export async function confirmRecoveryToken(
  tokenHash: string,
  type: string = 'recovery',
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  if (!isValidRecoveryTokenFormat(tokenHash) || type !== 'recovery') {
    throw new Error('This link does not contain valid recovery proof.')
  }
  return fetcher('/api/auth/recovery/confirm', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token_hash: tokenHash, type: 'recovery' }),
  })
}

export async function submitRecoveredPassword(
  newPassword: string,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  return fetcher('/api/auth/recovery/update-password', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ newPassword }),
  })
}

export async function retryRecoveryProfileSync(
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  return fetcher('/api/auth/recovery/sync-status', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
  })
}
