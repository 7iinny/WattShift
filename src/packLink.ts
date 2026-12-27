// Shared by the three independently buildable sites. No payload, channel key or
// project path is taken from a query string, a hash, local storage or a referrer.
type Site = 'lab' | 'wattshift' | 'replay'
const routes = { lab: '/EnergyStorageLab/', wattshift: '/WattShift/', replay: '/PackReplay/' }
const channel = 'PackReplay/1'
const timeout = 25_000
const opened = new WeakSet<Window>()

function atSite(peer: Window, site: Site): boolean {
  try {
    const { origin, pathname, hostname, protocol } = peer.location
    const local =
      ['localhost', '127.0.0.1', '[::1]'].includes(hostname) &&
      (protocol === 'http:' || protocol === 'https:')
    const path = routes[site]
    return (
      !peer.closed &&
      origin === window.location.origin &&
      (origin === 'https://7iinny.github.io' || local) &&
      (pathname === path || pathname === path + 'index.html')
    )
  } catch {
    // A tab may have navigated off-site since it was opened.
    return false
  }
}

export function isHosted(site: Site): boolean {
  return (
    typeof window !== 'undefined' && typeof MessageChannel === 'function' && atSite(window, site)
  )
}

export function openSite(self: Site, target: Site): Window {
  if (!isHosted(self)) throw Error('offline')
  const href = new URL(routes[target] + (target === 'lab' ? '#pack' : ''), window.location.origin)
  const peer = window.open(href.href, '_blank')
  if (!peer) throw Error('blocked')
  opened.add(peer)
  return peer
}

/** Called only by an explicit send action. A replan always goes to a new tab. */
export async function transfer(self: Site, target: Site, payload: unknown): Promise<void> {
  if (!isHosted(self)) throw Error('offline')
  const opener: Window | null = window.opener
  const peer =
    target === 'replay' && opener && atSite(opener, target) ? opener : openSite(self, target)
  return new Promise<void>((resolve, reject) => {
    let port: MessagePort | undefined
    let sent = false
    let done = false
    const expiry = window.setTimeout(() => finish('timeout'), timeout)
    const retry = window.setInterval(connect, 350)
    function finish(error?: string) {
      if (done) return
      done = true
      window.clearTimeout(expiry)
      window.clearInterval(retry)
      port?.close()
      if (error) reject(Error(error))
      else {
        resolve()
        try {
          peer.focus()
        } catch {
          /* The receiver may have closed after acknowledging. */
        }
      }
    }
    function connect() {
      if (peer.closed) return finish('closed')
      if (sent || !atSite(peer, target)) return
      // The page may be loading. Retry only the empty handshake. A private
      // port binds the subsequent data to the document which answered it.
      port?.close()
      const { port1, port2 } = new MessageChannel()
      port = port1
      port1.onmessage = (event) => {
        if (done || port !== port1 || !atSite(peer, target) || !isHosted(self)) return
        if (event.data === 'ready' && !sent) {
          sent = true
          try {
            port1.postMessage(payload)
          } catch {
            finish('invalid')
          }
        } else if (sent && event.data === 'accepted') finish()
        else if (sent && event.data === 'rejected') finish('invalid')
      }
      try {
        peer.postMessage({ channel, from: self, to: target }, window.location.origin, [port2])
      } catch {
        finish('offline')
      }
    }
    connect()
  })
}

/** Only the actual opener or a tab created by this document may offer a port. */
export function listen(
  self: 'replay' | 'wattshift',
  accept: (from: Site, value: unknown) => void,
): () => void {
  if (!isHosted(self)) return () => {}
  const pending = new Set<() => void>()
  function handshake(event: MessageEvent) {
    if (
      !event.data ||
      event.data.channel !== channel ||
      event.data.to !== self ||
      event.origin !== window.location.origin ||
      event.ports.length !== 1
    )
      return
    const from: unknown = event.data.from
    if (from !== 'lab' && from !== 'wattshift' && from !== 'replay') return
    if (self === 'wattshift' ? from !== 'replay' : from === 'replay') return
    const peer = event.source as Window | null
    if (
      !peer ||
      peer === window ||
      (peer !== window.opener && !opened.has(peer)) ||
      !atSite(peer, from) ||
      !isHosted(self)
    )
      return
    const port = event.ports[0]
    const expiry = window.setTimeout(stop, timeout)
    function stop() {
      window.clearTimeout(expiry)
      pending.delete(stop)
      port.close()
    }
    pending.add(stop)
    port.onmessage = ({ data }) => {
      try {
        if (!atSite(peer, from) || !isHosted(self)) return
        accept(from, data)
        port.postMessage('accepted')
      } catch {
        port.postMessage('rejected')
      } finally {
        stop()
      }
    }
    port.postMessage('ready')
  }
  window.addEventListener('message', handshake)
  return () => {
    window.removeEventListener('message', handshake)
    for (const stop of pending) stop()
  }
}
