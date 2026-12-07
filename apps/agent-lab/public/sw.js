const CACHE = 'agentlab-v1'
const ASSET_RE = /\.(?:js|css|png|woff2?|webmanifest)$/

self.addEventListener('install', e => {
  self.skipWaiting()
  e.waitUntil(caches.open(CACHE))
})

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET') return
  // 导航与 HTML：网络优先，保证版本回滚/更新即时生效
  if (e.request.mode === 'navigate' || url.pathname.endsWith('.html')) {
    e.respondWith(fetch(e.request).catch(() => caches.match(e.request)))
    return
  }
  // 静态资源：缓存优先，回源后写入缓存
  if (ASSET_RE.test(url.pathname)) {
    e.respondWith(
      caches.match(e.request).then(hit => {
        const net = fetch(e.request).then(res => {
          if (res.ok) {
            const clone = res.clone()
            caches.open(CACHE).then(c => c.put(e.request, clone))
          }
          return res
        })
        return hit || net
      })
    )
  }
})
