// Patched copy of webtorrent 3.0.21's lib/worker-server.js.
//
// Upstream WebTorrent fans out every /webtorrent/ request to ALL open windows
// and races them (whoever responds first wins). In this app each tab runs its
// own WebTorrent client and only warms the torrent for the album it is
// viewing, so a tab that does NOT have the requested torrent answers 404
// before the tab that does has time to stream — breaking P2P playback when
// multiple tabs are open.
//
// Fix: forward each request ONLY to the window that initiated it (the fetch
// event's clientId), so the request is handled by the client that owns the
// torrent. Fall back to all windows when the initiating client is unknown
// (e.g. a keep-alive or a fetch from a non-window context).
//
// Build with `esbuild scripts/sw-worker-server.js --bundle --minify --format=iife --outfile=public/sw.min.js`.

const portTimeoutDuration = 5000
let cancellable = false

const listener = event => {
  const { url } = event.request
  if (!url.includes(self.registration.scope + 'webtorrent/')) return null
  if (url.includes(self.registration.scope + 'webtorrent/keepalive/')) return new Response()
  if (url.includes(self.registration.scope + 'webtorrent/cancel/')) {
    return new Response(new ReadableStream({
      cancel () {
        cancellable = true
      }
    }))
  }
  return serve(event)
}

export default listener

async function serve (event) {
  const { request } = event
  const { url, method, headers, destination } = request
  let clientlist = await clients.matchAll({ type: 'window', includeUncontrolled: true })

  // Route to the initiating window only: a tab viewing a different album has a
  // client without this torrent and would win the upstream race with a 404.
  const origin = event.clientId ? await clients.get(event.clientId) : null
  if (origin && clientlist.some(client => client.id === origin.id)) {
    clientlist = [origin]
  }

  const [data, port] = await new Promise(resolve => {
    for (const client of clientlist) {
      const messageChannel = new MessageChannel()
      const { port1, port2 } = messageChannel
      port1.onmessage = ({ data }) => {
        resolve([data, port1])
      }
      client.postMessage({
        url,
        method,
        headers: Object.fromEntries(headers.entries()),
        scope: self.registration.scope,
        destination,
        type: 'webtorrent'
      }, [port2])
    }
  })

  let timeOut = null
  const cleanup = () => {
    port.postMessage(false) // send a cancel request
    clearTimeout(timeOut)
    port.onmessage = null
  }

  if (data.body !== 'STREAM') {
    cleanup()
    return new Response(data.body, data)
  }

  return new Response(new ReadableStream({
    pull (controller) {
      return new Promise(resolve => {
        port.onmessage = ({ data }) => {
          if (data) {
            controller.enqueue(data) // data is Uint8Array
          } else {
            cleanup()
            controller.close() // data is null, means the stream ended
          }
          resolve()
        }
        if (!cancellable) {
          // firefox doesn't support cancelling of Readable Streams in service workers,
          // so we just empty it after 5s of inactivity, the browser will request another port anyways
          clearTimeout(timeOut)
          if (destination !== 'document') {
            timeOut = setTimeout(() => {
              cleanup()
              resolve()
            }, portTimeoutDuration)
          }
        }
        port.postMessage(true) // send a pull request
      })
    },
    cancel () {
      cleanup()
    }
  }), data)
}
