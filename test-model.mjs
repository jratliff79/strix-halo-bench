import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';

test('reference model defaults, integrity, offline reuse and cleanup', async t => {
  assert.ok(existsSync('model.mjs'), 'missing reference downloader');
  const {reference, ensureModel} = await import('./model.mjs');
  const name = 'Qwen3.8-27B-Q4_K_M.gguf';
  assert.equal(reference.name, name);
  assert.equal(reference.url, 'https://huggingface.co/ggml-org/Qwen3.8-27B-GGUF/resolve/71bc7b627595dc8a91039addd9c791ae548d6747/'+name);
  assert.equal(reference.size, 18973870528);
  assert.equal(reference.sha256,'c600de0300ae8a0eb3a6c0b8b5561b8b96f16bd2c863c2a66c42de29d391a747');
  const cache = mkdtempSync(join(tmpdir(),'bench test '));
  t.after(()=>rmSync(cache,{recursive:true,force:true}));
  const file = join(cache,name);
  const data = 'GGUF example';
  const spec = {...reference, size:data.length, sha256:createHash('sha256').update(data).digest('hex')};
  const options = {cache, spec, signal:new AbortController().signal, progress:()=>{}};
  for (const response of [new Response('missing',{status:404}),new Response('short'),new Response(data+'!'),new Response(data.toUpperCase())]) {
    await assert.rejects(ensureModel({...options,fetchImpl:async()=>response}));
    assert.deepEqual(readdirSync(cache),[]);
  }
  const controller = new AbortController();
  await assert.rejects(ensureModel({...options,signal:controller.signal,fetchImpl:async()=>{
    controller.abort();
    return new Response(data);
  }}));
  assert.deepEqual(readdirSync(cache),[]);
  let requests = 0;
  const load = () => ensureModel({...options,fetchImpl:async url=>{
    assert.equal(String(url),spec.url);
    requests++;
    return new Response(data);
  }});
  assert.equal(await load(),file);
  assert.equal(readFileSync(file,'utf8'),data);
  assert.equal(await load(),file);
  assert.equal(requests,1);
  writeFileSync(file,data.toUpperCase());
  await assert.rejects(load(),/hash|checksum|SHA-256/i);
  assert.equal(readFileSync(file,'utf8'),data.toUpperCase());
  assert.equal(requests,1);
});

test('no argument selects the reference after prerequisite checks', () => {
  const help=spawnSync(process.execPath,['run.mjs','--help'],{encoding:'utf8'});
  assert.match(help.stdout,/download/i);
  const result=spawnSync(process.execPath,['run.mjs','--bin-dir','does-not-exist'],{encoding:'utf8'});
  assert.equal(result.status,1);
  assert.match(result.stderr,/llama-bench/);
});

test('a broken stream leaves no partial file and a concurrent winner is preserved', async t => {
  const {reference, ensureModel} = await import('./model.mjs');
  const cache = mkdtempSync(join(tmpdir(),'bench-race-'));
  t.after(()=>rmSync(cache,{recursive:true,force:true}));
  const data = 'GGUF test';
  const spec = {...reference, size:data.length, sha256:createHash('sha256').update(data).digest('hex')};
  const file = join(cache,spec.name);
  const fetchImpl = async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('GGUF'));
      setTimeout(()=>controller.error(new Error('transfer interrupted')),10);
    }
  }));
  await assert.rejects(ensureModel({cache,spec,fetchImpl}),/transfer interrupted/);
  assert.deepEqual(readdirSync(cache),[]);
  await assert.rejects(ensureModel({cache,spec,fetchImpl:async()=>{
    writeFileSync(file,'preserved');
    return new Response(data);
  }}), /SHA-256/);
  assert.equal(readFileSync(file,'utf8'),'preserved');
  assert.deepEqual(readdirSync(cache),[spec.name]);
});
