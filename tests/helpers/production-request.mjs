// Controlled ingress fixture: only tests construct platform-owned routing headers.
// Never set browser Origin or Referer here; each caller controls its CSRF evidence.
export function productionRequest(url, init = {}) {
  const address = new URL(url)
  const headers = new Headers({host:address.host,'x-forwarded-host':address.host,'x-forwarded-proto':address.protocol.slice(0,-1)})
  for(const [name,value] of new Headers(init.headers)) headers.set(name,value)
  return new Request(address,{...init,headers})
}
