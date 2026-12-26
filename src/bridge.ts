// Shared by EnergyStorageLab and WattShift. No data travels in the page URL.
export type Peer = 'lab' | 'wattshift'

const sites = {
  lab: new URL('https://7iinny.github.io/EnergyStorageLab/#wattshift'),
  wattshift: new URL('https://7iinny.github.io/WattShift/'),
}
const channel = 'EnergyStorageLab.WattShift/v1'
const timeout = 25_000
const other = (peer: Peer): Peer => (peer === 'lab' ? 'wattshift' : 'lab')

// Pages shares an origin across projects. Check the project path too whenever
// the browser allows that access. Cross-origin windows use the exact origin
// and the WindowProxy from open()/opener, never a name or a message-supplied URL.
function atSite(source: Window, peer: Peer): boolean {
  const site = sites[peer]
  if (source !== window && window.location.origin !== site.origin) return true
  try {
    const { origin, pathname } = source.location
    return (
      origin === site.origin &&
      (pathname === site.pathname || pathname === site.pathname + 'index.html')
    )
  } catch {
    return false
  }
}

function from(event: MessageEvent, source: Window, peer: Peer): boolean {
  return (
    event.source === source &&
    event.origin === sites[peer].origin &&
    event.data?.channel === channel &&
    event.data?.from === peer &&
    atSite(source, peer)
  )
}

export async function sendProfile(target: Peer, profile: unknown): Promise<void> {
  if (typeof window === 'undefined') throw Error('unsupported')
  if (window.location.protocol === 'file:') throw Error('offline')
  const self = other(target)
  if (!atSite(window, self) || !window.open || !window.postMessage) throw Error('unsupported')
  const site = sites[target]
  let child: Window | null
  try {
    child = window.open(site.href, '_blank')
  } catch {
    throw Error('blocked')
  }
  if (!child) throw Error('blocked')
  const peer = child
  return new Promise<void>((resolve, reject) => {
    let sent = false
    const expiry = window.setTimeout(() => finish('timeout'), timeout)
    const poll = window.setInterval(() => {
      if (peer.closed) finish('closed')
    }, 500)
    function finish(error?: 'timeout' | 'closed' | 'unsupported') {
      window.clearTimeout(expiry)
      window.clearInterval(poll)
      window.removeEventListener('message', listen)
      if (error) reject(Error(error))
      else resolve()
    }
    function listen(event: MessageEvent) {
      if (!from(event, peer, target)) return
      if (event.data.type === 'READY' && !sent) {
        sent = true
        try {
          peer.postMessage({ channel, from: self, type: 'PROFILE', profile }, site.origin)
        } catch {
          finish('unsupported')
        }
      } else if (event.data.type === 'RECEIVED' && sent) {
        finish()
      }
    }
    window.addEventListener('message', listen)
  })
}

export function receiveProfile(self: Peer, onProfile: (profile: unknown) => void): () => void {
  const noop = () => {}
  if (typeof window === 'undefined' || !atSite(window, self)) return noop
  const peer: Window | null = window.opener
  const sender = other(self)
  if (!peer || peer.closed || !atSite(peer, sender)) return noop
  const origin = sites[sender].origin
  const expiry = window.setTimeout(stop, timeout)
  function stop() {
    window.clearTimeout(expiry)
    window.removeEventListener('message', listen)
  }
  function listen(event: MessageEvent) {
    if (
      !peer ||
      !from(event, peer, sender) ||
      event.data.type !== 'PROFILE' ||
      !('profile' in event.data)
    )
      return
    stop()
    // Receipt only acknowledges delivery. Validation and explicit confirmation
    // belong to the receiving app before any profile can be applied or saved.
    try {
      peer.postMessage({ channel, from: self, type: 'RECEIVED' }, origin)
    } catch {
      // The sender may have closed after posting the profile.
    }
    onProfile(event.data.profile)
  }
  window.addEventListener('message', listen)
  try {
    peer.postMessage({ channel, from: self, type: 'READY' }, origin)
  } catch {
    stop()
  }
  return stop
}
