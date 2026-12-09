const { test } = require('node:test')
const assert = require('node:assert/strict')
const express = require('express')
const { settlementRouter } = require('../routes/settlement')

const handles = [1, 2, 3].map(n => `0x${String(n).repeat(64)}`)
const hash = `0x${'a'.repeat(64)}`
const body = { world: 'v2', kind: 'battle', id: 7, handles }

async function withServer(sponsor, exercise) {
  const app = express()
  app.use('/api/settlement', settlementRouter(sponsor))
  const server = await new Promise(resolve => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener))
  })
  const url = `http://127.0.0.1:${server.address().port}/api/settlement`
  const submit = data => fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  })
  submit.status = data => fetch(url+'?'+new URLSearchParams({...data,handles:data.handles.join(',')}))
  try { await exercise(submit) } finally { await new Promise(resolve => server.close(resolve)) }
}

test('an unfunded server returns an explicit disabled response', async () => {
  await withServer(null, async submit => assert.equal((await submit(body)).status, 501))
})

test('uses only the deployed contract and chain handles, and shares a single in-flight submission', async () => {
  let reads = 0
  let proofs = 0
  let writes = 0
  await withServer({
    read: async call => {
      reads++
      assert.equal(call.address, require('./chimera.v2.json').addresses.ChimeraColosseum)
      assert.deepEqual(call.args, [7n])
      return [{ status: 1 }, handles]
    },
    prove: async values => {
      proofs++
      assert.deepEqual(values, handles)
      return { abiEncodedClearValues: '0x01', decryptionProof: '0x02' }
    },
    send: async call => {
      writes++
      assert.equal(call.functionName, 'settle')
      assert.deepEqual(call.args, [7n, '0x01', '0x02'])
      await new Promise(resolve => setTimeout(resolve, 30))
      return hash
    },
  }, async submit => {
    const otherHandles = [hash, ...handles.slice(1)]
    assert.equal((await submit({ ...body, handles: otherHandles })).status, 409)
    assert.equal(proofs, 0)
    const response = await Promise.all([submit(body), submit(body)])
    for (const r of response) assert.deepEqual(await r.json(), { hash })
    assert.equal((await submit({ ...body, address: hash })).status, 400)
    assert.equal(proofs, 1)
    assert.equal(writes, 1)
    assert.ok(reads >= 2)
  })
})

test('a stale training round cannot spend the sponsor budget after a new round starts', async () => {
  let reads = 0
  let writes = 0
  await withServer({
    read: async () => [{ pending: true }, 0, reads++ === 0 ? handles[0] : handles[1]],
    prove: async () => ({ abiEncodedClearValues: '0x01', decryptionProof: '0x02' }),
    send: async () => { writes++; return hash },
  }, async submit => {
    assert.equal((await submit({ ...body, kind: 'training', handles: handles.slice(0, 1) })).status, 409)
    assert.equal(writes, 0)
  })
})

test('a temporary proof failure can recover without a second signed transaction', async () => {
  let requests = 0
  let writes = 0
  await withServer({
    read: async () => [{ status: 1 }, handles],
    prove: async () => {
      if (++requests === 1) throw Object.assign(new Error('Proof temporarily unavailable'), { status: 503 })
      return { abiEncodedClearValues: '0x01', decryptionProof: '0x02' }
    },
    send: async () => { writes++; return hash },
  }, async submit => {
    const result = await submit(body)
    assert.equal(result.status, 200)
    assert.deepEqual(await result.json(), { hash })
    assert.equal(requests, 2)
    assert.equal(writes, 1)
  })
})

test('a typed pre-signing sponsor refusal is safely retryable, and is not cached', async () => {
  const { SponsorBusyError } = require('./sponsor-lane')
  let calls = 0
  await withServer({
    read: async () => [{ status: 1 }, handles],
    prove: async () => ({ abiEncodedClearValues: '0x01', decryptionProof: '0x02' }),
    send: async () => { if (++calls === 1) throw new SponsorBusyError(); return hash },
  }, async submit => {
    const first = await submit(body)
    assert.equal(first.status, 429)
    assert.equal(first.headers.get('retry-after'), '15')
    assert.deepEqual(await first.json(), { code: 'SPONSOR_BUSY' })
    const second = await submit(body)
    assert.equal(second.status, 200)
    assert.deepEqual(await second.json(), { hash })
    assert.equal(calls, 2)
  })
})
test('an ambiguous send failure stays unavailable and never masquerades as a pre-signing refusal', async () => {
  await withServer({
    read: async () => [{ status: 1 }, handles],
    prove: async () => ({ abiEncodedClearValues: '0x01', decryptionProof: '0x02' }),
    send: async () => { throw Object.assign(new Error('private provider payload'), { code: 'SPONSOR_BUSY' }) },
  }, async submit => {
    const result = await submit(body)
    assert.equal(result.status, 503)
    assert.deepEqual(await result.json(), { code: 'UNAVAILABLE' })
  })
})

test('a persisted settlement hash is recovered after restart without recomputing proof or signing again',async()=>{
 let lookups=0
 await withServer({getJob:async key=>{lookups++;assert.match(key,/battle:7:/);return{hash,state:'signed'}},read:async()=>{throw Error('Must recover journal before chain/proof work')},prove:async()=>{throw Error('No second proof')}},async submit=>{const result=await submit(body);assert.equal(result.status,200);assert.deepEqual(await result.json(),{hash});assert.equal(lookups,1)})
})

test('read-only status recovers a journal hash even if the original response was lost',async()=>{
 let reads=0,writes=0
 await withServer({getJob:async()=>({hash,state:'signed'}),read:async()=>{reads++},send:async()=>{writes++}},async submit=>{
  const response=await submit.status(body);assert.equal(response.status,200);assert.deepEqual(await response.json(),{hash,state:'signed'});assert.equal(reads,0);assert.equal(writes,0)
 })
 await withServer({getJob:async()=>null},async submit=>{const response=await submit.status(body);assert.deepEqual(await response.json(),{hash:null,state:'unknown'})})
});


test('only a durable idempotent sponsor explicitly permits replay of a missing job', async () => {
  await withServer({getJob: async () => null, idempotent: true}, async submit => {
    const response = await submit.status(body)
    assert.deepEqual(await response.json(), {hash: null, state: 'unknown', retryable: true})
  })
  await withServer({getJob: async () => null}, async submit => {
    const response = await submit.status(body)
    assert.deepEqual(await response.json(), {hash: null, state: 'unknown'})
  })
})

test('an active proof is reported as preparing without inviting another request', async () => {
  let started, release
  const entered = new Promise(resolve => { started = resolve })
  const blocked = new Promise(resolve => { release = resolve })
  await withServer({
    idempotent: true, getJob: async () => null,
    read: async () => [{status: 1}, handles],
    prove: async () => { started(); await blocked; return {abiEncodedClearValues:'0x01',decryptionProof:'0x02'} },
    send: async () => hash,
  }, async submit => {
    const pending = submit(body)
    await entered
    try {
      const response = await submit.status(body)
      assert.deepEqual(await response.json(), {hash: null, state: 'preparing'})
    } finally { release(); await pending }
  })
})

test('read-only settlement status preserves durable replacement lineage without exposing signed bytes',async()=>{
 const replacement={hash,state:'signed',replaces:['0x'+'b'.repeat(64)],signer:'0x'+'1'.repeat(40),nonce:9,calldataHash:'0x'+'c'.repeat(64)};
 await withServer({getJob:async()=>replacement},async submit=>{
  const res=await submit.status(body);assert.deepEqual(await res.json(),replacement);
 });
});
