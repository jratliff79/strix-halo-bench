import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';

test('suite supports offline checks without a model', async () => {
  assert.ok(existsSync('run.mjs'), 'missing full benchmark runner');
  const help = spawnSync(process.execPath, ['run.mjs', '--help'], {encoding:'utf8'});
  assert.equal(help.status, 0);
  assert.match(help.stdout, /gguf/i);
  const {tasks, promptFor, extractCode, parseBench, dockerArgs} = await import('./run.mjs');
  const instructions = readFileSync('README.md','utf8');
  assert.deepEqual(tasks.map(t => t.file), ['clamp-window/window.mjs','stable-dedupe/dedupe.mjs','retry-after/retry-after.mjs']);
  for (const t of tasks) {
    const line = instructions.split('\n').find(l => l.includes('**'+t.file+'** — '));
    assert.equal(promptFor(t), line.split(' — ')[1]+'\nReturn only the complete replacement file.\n\n'+readFileSync(t.file,'utf8'));
  }
  assert.equal(extractCode('```typescript\nlet a;\n```').trim(),'let a;');
  assert.equal(extractCode('let a;').trim(),'let a;');
  assert.ok(!extractCode('```js\na\n```\n```js\nb\n```'));
  const sample = ['pp2048','tg128','pp2048 @ d8192','tg128 @ d8192'].map((n,i)=>
    '| private-name | 1 GiB | 1 B | Vulkan | 99 | 2048 | '+n+' | '+(10+i)+'.12 ± 0.01 |').join('\n');
  const rows = parseBench(sample);
  assert.deepEqual(rows.map(r=>r.rate),[10.12,11.12,12.12,13.12]);
  assert.ok(!JSON.stringify(rows).includes('private-name'));
  assert.throws(()=>parseBench(sample.split('\n')[0]));
  const args = dockerArgs('bench-check').join(' ').replaceAll('=', ' ');
  for (const flag of ['--network none','--read-only','--cap-drop ALL','--security-opt no-new-privileges','--pids-limit','--memory','--cpus','--tmpfs','--user 65534:65534','--name bench-check','node@sha256:']) assert.ok(args.includes(flag),flag);
  assert.doesNotMatch(args, /--privileged|--mount|--volume| -v /);
});

test('Docker grading reproduces the original baseline and rejects incomplete runs',
  {skip: process.env.TEST_DOCKER !== '1'}, async () => {
    const {grade, tasks, prepareDocker, readRepoFile} = await import('./grader.mjs');
    await prepareDocker();
    const baseline = [{passed:2,total:3}, {passed:0,total:3}, {passed:2,total:4}];
    for (const [i, task] of tasks.entries()) {
      assert.deepEqual(await grade(task, readRepoFile(task.file)), baseline[i]);
    }
    for (const answer of ['process.exit(0)', 'invalid syntax', '']) {
      assert.deepEqual(await grade(tasks[0], answer), {passed:0,total:3});
    }
    const fixed = readRepoFile(tasks[0].file).replace('return [Math.max',
      'if (end < minimum || start > maximum) return null; return [Math.max');
    assert.deepEqual(await grade(tasks[0], fixed), {passed:3,total:3});
  });
