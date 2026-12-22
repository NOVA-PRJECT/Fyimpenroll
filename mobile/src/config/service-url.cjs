// Keep release builds and the native runtime on the same transport policy.
function serviceUrl(key, value, allowLocalHttp = false) {
  let url
  try { url = new URL(value) } catch { throw new Error('Invalid ' + key) }
  const local = ['localhost', '127.0.0.1', '[::1]', '10.0.2.2'].includes(url.hostname)
  if (url.username || url.password || url.search || url.hash ||
      (url.protocol !== 'https:' && !(allowLocalHttp && local && url.protocol === 'http:'))) {
    throw new Error(key + ' requires HTTPS without credentials, query parameters or fragments')
  }
  return url.href.replace(/\/+$/, '')
}
module.exports = { serviceUrl }
