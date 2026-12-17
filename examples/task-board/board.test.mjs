import test from 'node:test'
import assert from 'node:assert/strict'
import { BACKUP, CONTRACT, PAGE, RPC, USDC, ZERO, batch, decodeTask, endpoint, posted, snapshot, usdc } from './chain.js'

const word = n => BigInt(n).toString(16).padStart(64, '0')
const pack = (...values) => '0x' + values.map(word).join('')
const raw = (status = 5, amount = 0) => pack(1, status === 1 ? 0 : 2, amount, 2000, 1000, 0, 50, status, 51, 0, 0)
const version = pack(32, 15) + Buffer.from('SICEscrow-0.3.0').toString('hex').padEnd(64, '0')
const log = {
  address: CONTRACT, blockNumber: '0x1f4', transactionHash: pack(20),
  topics: ['0x07de8ee6900cae3cc430b65d983b76e725019e9352ace666ad09cfbafe5c0c96',pack(1),pack(1)],
  data: pack(1000000, 2000, 51, 50)
}
const response = value => ({ok:true, json:async()=>value})

test('format keeps all six USDC decimals when needed', () => {
  assert.equal(usdc(null),'—')
  assert.equal(usdc(0),'0.00')
  assert.equal(usdc(1),'0.000001')
  assert.equal(usdc(5500000),'5.50')
  assert.equal(usdc(1079000),'1.079')
})
test('decode an unassigned open task and reject malformed responses', () => {
  const t = decodeTask(3,raw(1,1000000))
  assert.equal(t.worker,ZERO)
  assert.equal(t.status,'Open')
  assert.equal(t.remaining,1000000)
  assert.throws(()=>decodeTask(3,raw(1,0)))
  assert.throws(()=>decodeTask(3,raw(9,0)))
  assert.throws(()=>decodeTask(3,raw().slice(1)))
  assert.throws(()=>decodeTask(3,'<html>'))
})
test('a closed task needs a matching posting log to recover its original amount', () => {
  const t = decodeTask(1,raw())
  assert.equal(t.amount,null)
  assert.equal(t.remaining,0)
  assert.equal(t.status,'Accepted')
  assert.equal(posted(t,log,501).amount,1000000)
  assert.equal(posted(t,{...log,removed:true},501),null)
  assert.equal(posted(t,{...log,address:ZERO},501),null)
  assert.equal(posted(t,{...log,data:pack(1000000,2000,52,50)},501),null)
  assert.equal(posted(t,log,499),null)
})
test('endpoint is public HTTPS and sends only supported read calls', async () => {
  for (const bad of ['http://example.invalid','https://name@example.invalid','https://example.invalid/?query=1','javascript:void(0)']) {
    assert.throws(()=>endpoint(bad))
  }
  await assert.rejects(batch(RPC,[['unrecognized',[]]],undefined,async()=>assert.fail()))
  const duplicate = {jsonrpc:'2.0',id:1,result:'0x0'}
  await assert.rejects(batch(RPC,[['eth_chainId',[]],['eth_chainId',[]]],undefined,async()=>response([duplicate,duplicate])))
})
function rpc({fail = '', omitLog = false, total = 1} = {}) {
  const trace = []
  const transport = async (url, opts) => {
    assert.equal(opts.credentials,'omit')
    const calls = JSON.parse(opts.body)
    trace.push(calls.length)
    assert.ok(calls.length <= 8)
    const primary = url === endpoint(RPC)
    if (fail==='rate' && primary) return {ok:false,status:429}
    if (fail==='all') return {ok:false,status:503}
    assert.ok(primary || url===endpoint(BACKUP))
    return response(calls.map(({id,method,params}) => {
      let result
      if (method==='eth_chainId') result = primary && fail==='chain' ? '0x1' : '0x2105'
      else if (method==='eth_getBlockByNumber') result = {number:'0x3e8',timestamp:'0x44c'}
      else if (method==='eth_getLogs') result = omitLog ? [] : [log]
      else {
        assert.equal(method,'eth_call')
        assert.equal(params[1],'0x3e8')
        assert.equal(params[0].to,CONTRACT)
        const data = params[0].data
        if (data==='0xffa1ad74') result = primary && fail==='version' ? pack(0) : version
        else if (data==='0xfdc3d8d7') result = pack(total+1)
        else if (data==='0x3e413bee') result = pack(USDC)
        else { assert.match(data,/^0x1d65e77e[0-9a-f]{64}$/);result=raw() }
      }
      return {jsonrpc:'2.0',id,result}
    }).reverse())
  }
  return {transport,trace}
}
test('one pinned block, unordered results, bounded pages, and merged event ranges', async () => {
  const {transport,trace}=rpc({total:10})
  const data=await snapshot(RPC,0,transport)
  assert.equal(data.tasks[0].id,10)
  assert.equal(data.tasks[9].amount,1000000)
  assert.deepEqual(trace,[2,3,8,2,1])
  const older=await snapshot(RPC,1,rpc({total:97}).transport)
  assert.equal(older.tasks.length,1)
  assert.equal(older.tasks[0].id,1)
})
test('rate limits, wrong chain and wrong ABI use a fresh fallback snapshot', async () => {
  for(const fail of ['rate','chain','version']) {
    const data=await snapshot(RPC,0,rpc({fail}).transport)
    assert.equal(data.fallback,true)
    assert.equal(data.host,'mainnet.base.org')
  }
  await assert.rejects(snapshot(RPC,0,rpc({fail:'all'}).transport),/either endpoint/)
})
test('an empty contract differs from unavailable history', async () => {
  assert.equal((await snapshot(RPC,0,rpc({total:0}).transport)).total,0)
  const data=await snapshot(RPC,0,rpc({omitLog:true}).transport)
  assert.equal(data.missing,1)
  assert.equal(data.tasks[0].amount,null)
})

if (process.argv.includes('--live')) {
  test('Base deployment and first four tasks at one block',async()=>{
    const data=await snapshot()
    assert.ok(data.total>=4)
    const first=data.tasks.filter(t=>t.id<=4)
    const lastPage=Math.ceil(data.total / PAGE)-1
    for (let page=lastPage; page>0 && first.length<4; page--) {
      const older=await snapshot(RPC,page)
      first.push(...older.tasks.filter(t=>t.id<=4))
    }
    first.sort((a,b)=>a.id-b.id)
    assert.deepEqual(first.map(t=>t.id),[1,2,3,4])
    assert.deepEqual(first.map(t=>t.amount),[1000000,5000000,5000000,5000000])
    assert.ok(first.every(t=>t.status==='Accepted' && t.tx))
    console.log({block:data.block,total:data.total,provider:data.host,missing:data.missing})
  })
}
