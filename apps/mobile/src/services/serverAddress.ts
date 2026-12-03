export function serverOrigin(value: string, debug: boolean): string {
  let url: URL
  try { url = new URL(value.trim()) }
  catch { throw new Error('Enter a full address starting with https:// or http://.') }
  if (url.username || url.password || url.pathname !== '/' || url.hash || (url.search && url.search !== '?connect=1')) {
    throw new Error('Use the server address or its Teacher Dashboard link.')
  }
  const local = /^(?:localhost|\[::1\]|(?:127|10)\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})$/.test(url.hostname)
  if (url.protocol !== 'https:' && !(debug && local && url.protocol === 'http:')) {
    throw new Error('Use HTTPS for a hosted server. Local test addresses can use HTTP.')
  }
  return url.origin
}
