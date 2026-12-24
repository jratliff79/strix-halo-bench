import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, mkdirSync, symlinkSync, writeFileSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync,execFileSync} from 'node:child_process';

test('default release and explicit runtime selection', async () => {
  assert.ok(existsSync('runtime.mjs'), 'missing automatic runtime selection');
  const {release,usePinned} = await import('./runtime.mjs');
  assert.equal(release.url,'https://github.com/Nathanw1014/strix-halo-llamacpp/releases/download/v0.7.8/strix-halo-llamacpp-vulkan-portable.tar.gz');
  assert.equal(release.size,39731782);
  assert.equal(release.sha256,'86b2bf46100132077089d1f0e8c62a7c12cb6ba7e89bb5c2e5f0de01bea5725e');
  assert.equal(usePinned({platform:'linux',arch:'x64'}),true);
  for(const override of [{platform:'win32'},{platform:'darwin'},{arch:'arm64'},{system:true},{binDir:'manual'}])
    assert.equal(usePinned({platform:'linux',arch:'x64',...override}),false);
  const cli=(...args)=>spawnSync(process.execPath,['run.mjs',...args],{encoding:'utf8'});
  assert.match(cli('--help').stdout,/--system/);
  assert.equal(cli('--system','--bin-dir','test').status,2);
  assert.equal(cli('--bin-dir','').status,2);
});

test('only verified archive bytes are extracted, fresh per run', {skip:process.platform==='win32'}, async t => {
  assert.ok(existsSync('runtime.mjs'), 'missing runtime extraction');
  const {withRuntime} = await import('./runtime.mjs');
  const root=mkdtempSync(join(tmpdir(),'benchmark fixture '));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const cache=join(root,'cache');
  const dir=join(root,'vulkan');
  mkdirSync(dir);
  writeFileSync(join(dir,'_run'),'original',{mode:0o755});
  for(const exe of ['llama-bench','llama-server']) symlinkSync('_run',join(dir,exe));
  const bytes=execFileSync('tar',['-czf','-','-C',root,'vulkan']);
  const spec={name:'fixture.tar.gz',url:'https://example.invalid/fixture.tar.gz',size:bytes.length,
    sha256:createHash('sha256').update(bytes).digest('hex')};
  let downloads=0;
  const options={cache,spec,signal:new AbortController().signal,progress:()=>{},
    fetchImpl:async()=>{downloads++;return new Response(bytes)}};
  let first;
  await assert.rejects(withRuntime(options,async bin=>{
    first=bin;
    assert.equal(readFileSync(join(bin,'llama-bench'),'utf8'),'original');
    writeFileSync(join(bin,'_run'),'changed');
    throw new Error('intentional interruption');
  }),/intentional interruption/);
  assert.ok(first && !existsSync(first));
  const value=await withRuntime(options,async bin=>{
    assert.notEqual(bin,first);
    return readFileSync(join(bin,'llama-server'),'utf8');
  });
  assert.equal(value,'original');
  assert.equal(downloads,1);
  writeFileSync(join(cache,spec.name),Buffer.alloc(bytes.length));
  let ran=false;
  await assert.rejects(withRuntime(options,async()=>{ran=true}),/SHA-256|checksum/i);
  assert.equal(ran,false);
});
