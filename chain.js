// ABI for the Base mainnet deployment of src/SICEscrow.sol (v0.3).
export const CONTRACT = '0x6a156bb17046cb941b79ac7691b242163f98a472'
export const VERSION = 'SICEscrow-0.3.0'
export const USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
export const RPC = 'https://base-rpc.publicnode.com'
export const BACKUP = 'https://mainnet.base.org'
export const SCAN = 'https://basescan.org'
export const ZERO = '0x' + '0'.repeat(40)
export const STATUS = ['None', 'Open', 'Assigned', 'Submitted', 'Disputed', 'Accepted', 'Refunded', 'Resolved', 'Cancelled']
export const PAGE = 96
const BATCH = 8
const POSTED = '0x07de8ee6900cae3cc430b65d983b76e725019e9352ace666ad09cfbafe5c0c96'
const call = (data, block) => ['eth_call', [{ to: CONTRACT, data }, block]]
const hex = n => '0x' + n.toString(16)
const word = n => n.toString(16).padStart(64, '0')
const digest = s => typeof s === 'string' && /^0x[\da-f]{64}$/i.test(s)

function check(ok, message = 'Malformed Base response') {
  if (!ok) throw new Error(message)
}

export function endpoint(value) {
  const url = new URL(value)
  check(url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash,
    'Use a public HTTPS URL without credentials, a query or a fragment.')
  return url.href
}

export function usdc(micros) {
  if (micros == null) return '—'
  const value = BigInt(micros)
  const fraction = (value % 1000000n).toString().padStart(6, '0').replace(/0{1,4}$/, '')
  return (value / 1000000n).toLocaleString('en-US') + '.' + fraction
}

function quantity(raw, max = Number.MAX_SAFE_INTEGER) {
  check(typeof raw === 'string' && /^0x[\da-f]{1,64}$/i.test(raw))
  const n = Number(BigInt(raw))
  check(Number.isSafeInteger(n) && n <= max)
  return n
}

function split(raw, size) {
  check(typeof raw === 'string' && raw.length === size * 64 + 2 && /^0x[\da-f]+$/i.test(raw))
  return raw.slice(2).toLowerCase().match(/.{64}/g).map(x => '0x' + x)
}

function account(raw) {
  check(/^0x0{24}[\da-f]{40}$/i.test(raw))
  return '0x' + raw.slice(-40).toLowerCase()
}

export function decodeTask(id, raw) {
  const [poster, worker, amount, deadline, posted, submitted, fee, state, specHash, resultHash, disputeHash] = split(raw, 11)
  const status = STATUS[quantity(state, 8)]
  const remaining = quantity(amount, 100000000)
  const task = {
    id, status, poster: account(poster), worker: account(worker), remaining,
    amount: remaining || null, deadline: quantity(deadline, 253402300799),
    posted: quantity(posted, 253402300799), submitted: quantity(submitted, 253402300799),
    fee: quantity(fee, 99), specHash, resultHash, disputeHash, tx: null
  }
  check(status !== 'None' && task.deadline > task.posted && task.poster !== ZERO)
  check((quantity(state) < 5) === (remaining > 0))
  return task
}

function verify(rawVersion, token) {
  const [offset, size, text] = split(rawVersion, 3)
  const literal = Array.from(VERSION, c => c.charCodeAt(0).toString(16)).join('')
  check(quantity(offset) === 32 && quantity(size) === VERSION.length &&
    text === '0x' + literal.padEnd(64, '0'), 'Unexpected escrow version')
  check(account(split(token, 1)[0]) === USDC, 'Unexpected settlement token')
}

// JSON-RPC batch replies can be reordered. Never concatenate partial snapshots.
export async function batch(url, calls, signal, transport = fetch) {
  check(calls.length > 0 && calls.length <= BATCH)
  const request = calls.map(([method, params], i) => {
    check(['eth_chainId', 'eth_getBlockByNumber', 'eth_call', 'eth_getLogs'].includes(method))
    return { jsonrpc: '2.0', id: i + 1, method, params }
  })
  const response = await transport(url, {
    method: 'POST', credentials: 'omit', mode: 'cors', redirect: 'error',
    cache: 'no-store', referrerPolicy: 'no-referrer', signal,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request)
  })
  check(response.ok, response.status === 429 ? 'RPC rate limit' : 'RPC unavailable')
  const body = await response.json()
  check(Array.isArray(body) && body.length === calls.length, 'Incomplete RPC batch')
  const rows = new Map()
  for (const reply of body) {
    check(reply?.jsonrpc === '2.0' && Number.isInteger(reply.id) &&
      reply.id > 0 && reply.id <= calls.length && !rows.has(reply.id))
    check(!reply.error && reply.result != null, 'RPC rejected a read')
    rows.set(reply.id, reply.result)
  }
  return request.map(r => rows.get(r.id))
}

async function grouped(calls, send) {
  const results = []
  for (let n = 0; n < calls.length; n += BATCH) {
    results.push(...await send(calls.slice(n, n + BATCH)))
  }
  return results
}

// Closed tasks zero their remaining escrow. A TaskPosted log gives the original
// amount and a direct explorer link. Never infer a worker payout from this amount.
export function posted(task, log, head) {
  if (log?.removed || log?.address?.toLowerCase() !== CONTRACT || !digest(log.transactionHash) ||
      log.topics?.length !== 3 || log.topics[0]?.toLowerCase() !== POSTED ||
      log.topics[1]?.toLowerCase() !== '0x' + word(task.id)) return null
  const [amount, deadline, spec, fee] = split(log.data, 4)
  const original = quantity(amount, 100000000)
  if (quantity(log.blockNumber) > head || account(log.topics[2]) !== task.poster ||
      quantity(deadline) !== task.deadline || spec !== task.specHash || quantity(fee) !== task.fee ||
      !original || (task.remaining && task.remaining !== original)) return null
  return { amount: original, tx: log.transactionHash.toLowerCase() }
}

function windows(tasks, block, timestamp) {
  // Base produces five blocks per second for this deployment. Timestamps
  // only locate narrow search windows. Events must still match task fields.
  const ranges = []
  for (const task of [...tasks].sort((a,b) => a.posted - b.posted)) {
    const center = block - (timestamp - task.posted) * 5
    if (center < 1 || center > block) continue
    const previous = ranges.at(-1)
    if (previous && center - previous.start < 256) previous.end = center + 10
    else ranges.push({ start: Math.max(0, center - 10), end: center + 10 })
  }
  return ranges.map(range => ['eth_getLogs', [{
    address: CONTRACT, topics: [POSTED], fromBlock: hex(range.start), toBlock: hex(Math.min(range.end, block))
  }]])
}

async function enrich(tasks, block, timestamp, url, transport) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 7000)
  try {
    const calls = windows(tasks, block, timestamp)
    for (let n = 0; n < calls.length; n += BATCH) {
      const responses = await batch(url, calls.slice(n,n+BATCH), controller.signal, transport)
      for (const logs of responses) {
        check(Array.isArray(logs))
        for (const log of logs) {
          const item = tasks.find(t => log.topics?.[1]?.toLowerCase() === '0x' + word(t.id))
          if (!item || item.tx) continue
          const details = posted(item, log, block)
          if (details) Object.assign(item, details)
        }
      }
    }
  } catch {
    // History can be restricted independently of eth_call. Retain verifiable state.
  } finally { clearTimeout(timeout) }
}

export async function snapshot(preferred = RPC, page = 0, transport = fetch) {
  check(Number.isSafeInteger(page) && page >= 0)
  const first = endpoint(preferred)
  const providers = [first, endpoint(first === endpoint(BACKUP) ? RPC : BACKUP)]
  const failures = []
  for (const url of providers) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 14000)
    try {
      const send = calls => batch(url, calls, controller.signal, transport)
      const [network, head] = await send([['eth_chainId', []], ['eth_getBlockByNumber', ['latest', false]]])
      check(quantity(network) === 8453, 'Wrong chain')
      const block = quantity(head.number), timestamp = quantity(head.timestamp, 253402300799)
      check(block > 0 && timestamp > 0)
      const [version, token, next] = await send(['0xffa1ad74', '0x3e413bee', '0xfdc3d8d7'].map(data => call(data, head.number)))
      verify(version, token)
      const total = quantity(split(next, 1)[0]) - 1
      check(total >= 0)
      const position = Math.min(page, Math.max(0, Math.ceil(total / PAGE) - 1))
      const top = total - position * PAGE
      const ids = Array.from({length: Math.min(top, PAGE)}, (_,i) => top - i)
      const results = await grouped(ids.map(id => call('0x1d65e77e' + word(id), head.number)), send)
      const tasks = results.map((raw,i) => decodeTask(ids[i], raw))
      clearTimeout(timeout)
      if (tasks.length) await enrich(tasks, block, timestamp, url, transport)
      return { block, timestamp, tasks, total, page: position, fallback: failures.length > 0,
        host: new URL(url).host, missing: tasks.filter(t => !t.tx).length }
    } catch (e) {
      failures.push(e.message === 'RPC rate limit' ? 'rate limit' : 'unavailable')
    } finally { clearTimeout(timeout) }
  }
  throw new Error(failures.includes('rate limit')
    ? 'The public RPC is rate limited. Wait a minute or change the RPC endpoint.'
    : 'Could not verify a Base snapshot on either endpoint. Check your connection or change the RPC endpoint.')
}
