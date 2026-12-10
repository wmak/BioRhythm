// A minimal WebSocket server (RFC 6455) for the local demo and test server: text messages,
// ping/pong and close. Enough to run the sync server's room code (server/room-core.js) on this
// machine without Cloudflare and without adding a package. Not for production use: the real
// server is the Cloudflare Worker.
import {createHash} from 'node:crypto'

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
const MAX_FRAME = 1024 * 1024

// Upgrade one HTTP request. Returns a socket-like {send(text), close(code, reason), onmessage,
// onclose}, or null if it wasn't a WebSocket request.
export function accept(req, socket) {
  const key = req.headers['sec-websocket-key']
  if (!key || req.headers.upgrade?.toLowerCase() !== 'websocket') return null
  const acceptKey = createHash('sha1').update(key + GUID).digest('base64')
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${acceptKey}\r\n\r\n`)
  socket.setNoDelay(true)

  let buf = Buffer.alloc(0), parts = [], closed = false
  const ws = {
    onmessage: null, onclose: null,
    send(text) { if (!closed) socket.write(frame(0x1, Buffer.from(text))) },
    close(code = 1000, reason = '') {
      if (closed) return
      const body = Buffer.alloc(2 + Buffer.byteLength(reason))
      body.writeUInt16BE(code, 0); body.write(reason, 2)
      try { socket.write(frame(0x8, body)) } catch {}
      finish()
      socket.end()
    },
  }
  function finish() { if (closed) return; closed = true; ws.onclose?.() }

  socket.on('data', chunk => {
    buf = Buffer.concat([buf, chunk])
    for (;;) {
      if (buf.length < 2) return
      const fin = buf[0] & 0x80, op = buf[0] & 0x0f, masked = buf[1] & 0x80
      let len = buf[1] & 0x7f, at = 2
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); at = 4 }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); at = 10 }
      if (len > MAX_FRAME) { ws.close(1009, 'too big'); return }
      if (buf.length < at + (masked ? 4 : 0) + len) return
      let data = buf.subarray(at + (masked ? 4 : 0), at + (masked ? 4 : 0) + len)
      if (masked) { const mask = buf.subarray(at, at + 4); data = Buffer.from(data.map((b, i) => b ^ mask[i % 4])) }
      buf = buf.subarray(at + (masked ? 4 : 0) + len)
      if (op === 0x8) { ws.close(); return }
      if (op === 0x9) { socket.write(frame(0xA, data)); continue }
      if (op === 0xA) continue
      if (op === 0x1 || op === 0x0) {
        parts.push(data)
        if (fin) { const text = Buffer.concat(parts).toString('utf8'); parts = []; ws.onmessage?.(text) }
      }
    }
  })
  socket.on('close', finish)
  socket.on('error', finish)
  return ws
}

function frame(op, data) {
  const len = data.length
  const head = len < 126 ? Buffer.from([0x80 | op, len])
    : len < 65536 ? Buffer.from([0x80 | op, 126, len >> 8, len & 255])
    : Buffer.concat([Buffer.from([0x80 | op, 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(len)); return b })()])
  return Buffer.concat([head, data])
}
