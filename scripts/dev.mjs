import { spawn, execFileSync } from 'node:child_process'
import { createServer, createConnection } from 'node:net'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const socket = `${root}tmp/dev.sock`
const restart = process.argv[2] === 'restart'

function start() {
  execFileSync('bash', ['scripts/local-mysql.sh', 'start'], { stdio: 'inherit' })
  const server = createServer(client => {
    client.once('data', data => {
      if (data.toString() === 'restart') stop(0, client)
      else client.end()
    })
  })
  let children = []
  let stopping = false
  function stop(code, client) {
    if (stopping) return client?.end('busy')
    stopping = true
    process.exitCode = code
    server.close()
    const signal = name => {
      for (const child of children) {
        if (!child.pid) continue
        try { process.kill(-child.pid, name) }
        catch (err) { if (err.code !== 'ESRCH') throw err }
      }
    }
    signal('SIGTERM')
    const timer = setTimeout(() => signal('SIGKILL'), 5000)
    Promise.all(children.map(child => child.done)).then(() => {
      clearTimeout(timer)
      client?.end('stopped')
    })
  }
  server.listen(socket, () => {
    children = ['backend', 'frontend'].map(dir => {
      const child = spawn('npm', ['run', 'dev'], {
        cwd: `${root}${dir}`, detached: true, stdio: 'inherit'
      })
      child.done = new Promise(resolve => child.once('close', resolve))
      child.on('error', console.error)
      child.done.then(code => stop(code ?? 1))
      return child
    })
    process.on('SIGINT', () => stop(0))
    process.on('SIGTERM', () => stop(0))
  })
}

const client = createConnection(socket, () => {
  if (!restart) {
    console.log('应用已启动，请使用 npm restart 重启。')
    client.end()
    return
  }
  client.write('restart')
  client.once('data', data => {
    if (data.toString() === 'stopped') start()
  })
})
client.on('error', err => {
  if (err.code !== 'ENOENT' && err.code !== 'ECONNREFUSED') throw err
  start()
})
