/**
 * Loaded with `node --import` in the processes that run the examples: rejects any
 * connection outside this machine, and notes it in the file NETWORK_LOG. The note
 * is needed because an example may catch the error.
 */
import {appendFileSync} from 'node:fs'
import {Socket} from 'node:net'

const LOCAL = new Set(['127.0.0.1', '::1', 'localhost'])
const {connect} = Socket.prototype

Socket.prototype.connect = function (...args) {
  const [first, second] = Array.isArray(args[0]) ? args[0] : args
  const options = typeof first === 'object' ? first : {host: typeof second === 'string' ? second : undefined}
  const host = options.host ?? 'localhost'
  if (!options.path && !LOCAL.has(host)) {
    appendFileSync(process.env.NETWORK_LOG, `${host}\n`)
    throw new Error(`Connection to ${host} blocked: the tests only use the simulated API`)
  }

  return connect.apply(this, args)
}
