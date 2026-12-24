// Grades generated code in a disposable container, and owns the bounded subprocess helpers.
import {spawn, spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {accessSync, constants, readFileSync, statSync} from 'node:fs';
import {basename, delimiter, join, resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

const windows = process.platform === 'win32';
// Official node:24-alpine, pinned by digest.
const image = 'node@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f';
const testTimeout = 30_000;
const containerTimeout = 90_000;

export const tasks = [
  {
    id: 'clamp-window',
    file: 'clamp-window/window.mjs',
    instruction: 'Return the intersection of two closed intervals, or null when disjoint. Preserve touching endpoints and existing validation.',
    tests: ['clamp-window/evaluator.test.mjs'],
    total: 3,
  },
  {
    id: 'stable-dedupe',
    file: 'stable-dedupe/dedupe.mjs',
    instruction: 'Trim and collapse all whitespace, skip blanks and deduplicate case-insensitively. Keep the first normalized display spelling and order. Preserve input and type checks.',
    tests: ['stable-dedupe/evaluator.test.mjs'],
    total: 3,
  },
  {
    id: 'retry-after',
    file: 'retry-after/retry-after.mjs',
    instruction: 'Return milliseconds for trimmed unsigned integer seconds or a future HTTP date relative to nowMs. Cap at one day. Return zero for invalid, fractional, negative, past or non-string input.',
    tests: ['retry-after/public.test.mjs', 'retry-after/evaluator.test.mjs'],
    total: 4,
  },
];

export const readRepoFile = path => readFileSync(new URL(path, import.meta.url), 'utf8');

/** Finds an executable in one directory, or on PATH when no directory is given. */
export function locate(name, directory) {
  const file = windows ? `${name}.exe` : name;
  const directories = directory ? [directory] : (process.env.PATH ?? '').split(delimiter).filter(Boolean);
  for (const candidate of directories.map(dir => resolve(dir, file))) {
    try {
      accessSync(candidate, constants.X_OK);
      if (statSync(candidate).isFile()) return candidate;
    } catch { /* keep looking */ }
  }
  throw new Error(`${file} was not found ${directory ? 'in --bin-dir' : 'on PATH'}`);
}

/** Starts a shell-free child. On POSIX it leads a process group so wrapped commands can be stopped too. */
export function launch(command, args, {env = process.env, input} = {}) {
  const child = spawn(command, args, {
    env, detached: !windows, windowsHide: true, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  });
  child.closed = new Promise(done => child.once('close', done));
  child.errorTail = '';
  child.once('error', error => { child.failure = error; });
  child.stderr?.on('data', chunk => { child.errorTail = (child.errorTail + chunk).slice(-2000); });
  child.stdin?.on('error', () => {}); // The child may exit before reading its input.
  child.stdin?.end(input);
  return child;
}

export async function stopTree(child) {
  if (!child.pid) return;
  if (windows) {
    if (child.exitCode === null && child.signalCode === null) {
      const taskkill = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
      spawnSync(taskkill, ['/PID', String(child.pid), '/T', '/F'], {windowsHide: true, stdio: 'ignore', timeout: 10_000});
    }
  } else {
    const signalGroup = signal => {
      try { return process.kill(-child.pid, signal); } catch { return false; }
    };
    if (signalGroup('SIGTERM')) {
      for (let i = 0; i < 30 && signalGroup(0); i++) await delay(100);
      signalGroup('SIGKILL');
    }
  }
  await Promise.race([child.closed, delay(1000)]);
  child.stdout.destroy();
  child.stderr.destroy();
}

/** Runs a child to completion with time and output bounds. `reason` is set when we stopped it. */
export async function execute(command, args, {timeout, signal, limit = 1 << 20, ...options}) {
  signal?.throwIfAborted();
  const child = launch(command, args, options);
  const chunks = [];
  let size = 0, reason, code, timer, onAbort;
  try {
    code = await new Promise((done, reject) => {
      const halt = why => { reason ??= why; done(null); };
      child.once('error', reject);
      child.once('exit', done);
      child.stdout.on('data', chunk => {
        size += chunk.length;
        if (size > limit) halt('exceeded its output limit');
        else chunks.push(chunk);
      });
      timer = setTimeout(halt, timeout, 'timed out');
      onAbort = () => halt('was interrupted');
      signal?.addEventListener('abort', onAbort, {once: true});
    });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
    await stopTree(child);
  }
  signal?.throwIfAborted();
  return {code: reason ? null : code, reason, stdout: Buffer.concat(chunks).toString(), stderr: child.errorTail};
}

/** Like execute, but anything except a clean exit is an infrastructure error. */
export async function checked(label, command, args, options) {
  const {code, reason, stdout, stderr} = await execute(command, args, options);
  if (code !== 0) throw new Error(`${label} ${reason ?? `failed (exit ${code ?? 'by signal'})`}\n${stderr}`.trim());
  return stdout;
}

export async function prepareDocker({signal, progress = () => {}} = {}) {
  const docker = locate('docker');
  const os = await checked('Docker check', docker, ['version', '--format', '{{.Server.Os}}'], {timeout: 30_000, signal});
  if (os.trim() !== 'linux') throw new Error('Docker must be running Linux containers');
  const found = await execute(docker, ['image', 'inspect', '--format', '{{.Id}}', image], {timeout: 30_000, signal});
  if (found.code === 0) return;
  progress('Pulling the pinned node:24-alpine image');
  await checked('Docker image pull', docker, ['pull', '--quiet', image], {timeout: 900_000, signal});
}

// Runs as PID 1, so exiting also ends anything the generated code left behind.
const harness = `
import {spawn} from 'node:child_process';
import {writeFileSync, writeSync} from 'node:fs';
let input = '';
for await (const chunk of process.stdin.setEncoding('utf8')) input += chunk;
const {files, tests, timeout} = JSON.parse(input);
for (const [name, text] of Object.entries(files)) writeFileSync(name, text, {flag: 'wx'});
writeSync(1, 'ready\\n');
const child = spawn(process.execPath, ['--test', '--test-reporter=tap', ...tests], {stdio: ['ignore', 'inherit', 'ignore']});
child.on('error', () => process.exit(1));
child.on('close', code => process.exit(code ?? 1));
setTimeout(() => process.exit(124), timeout);
`;

export function dockerArgs(name) {
  return [
    'run', '--rm', '--interactive', '--pull', 'never', '--name', name,
    '--network', 'none', '--ipc', 'none', '--read-only', '--log-driver', 'none',
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--user', '65534:65534',
    '--pids-limit', '128', '--memory', '512m', '--memory-swap', '512m', '--cpus', '1',
    '--ulimit', 'nofile=1024:1024', '--ulimit', 'core=0:0',
    '--tmpfs', '/tmp:rw,noexec,nosuid,nodev,size=16m,mode=1777', '--workdir', '/tmp',
    '--entrypoint', 'node', image, '--input-type=module', '--eval', harness,
  ];
}

async function removeContainer(docker, name) {
  const {code, stderr} = await execute(docker, ['rm', '--force', name], {timeout: 30_000});
  if (code !== 0 && !/no such container|already in progress/i.test(stderr)) {
    throw new Error(`Could not remove container ${name}\n${stderr}`.trim());
  }
}

/** Returns {passed, total} test counts. Throws only when the container itself could not run. */
export async function grade(task, code, {signal} = {}) {
  const {total} = task;
  const testFiles = task.tests.map(path => [basename(path), readRepoFile(path)]);
  const names = testFiles.flatMap(([, text]) => [...text.matchAll(/^test\("([^"]+)"/gm)].map(match => match[1]));
  if (new Set(names).size !== total || names.length !== total) throw new Error(`Unexpected test files for ${task.id}`);
  if (typeof code !== 'string' || !code.trim()) return {passed: 0, total};

  const docker = locate('docker');
  const name = `halo-bench-${randomUUID()}`;
  const input = JSON.stringify({
    files: Object.fromEntries([[basename(task.file), code], ...testFiles]),
    tests: testFiles.map(([file]) => file),
    timeout: testTimeout,
  });
  let result, started = false;
  try {
    result = await execute(docker, dockerArgs(name), {input, timeout: containerTimeout, signal});
    started = result.stdout.startsWith('ready\n');
  } finally {
    // --rm covers a normal exit; every other path removes the container explicitly.
    if (!started || result.code === null) await removeContainer(docker, name);
  }
  if (!started) throw new Error(`Grading container did not start\n${result.stderr}`.trim());

  // Count only the expected tests by name. An early exit reports the file, not its tests.
  const lines = result.stdout.split('\n').map(line => /^(not ok|ok) \d+ - (.*)$/.exec(line)).filter(Boolean);
  const passed = names.filter(expected => {
    const reports = lines.filter(line => line[2] === expected);
    return reports.length === 1 && reports[0][1] === 'ok';
  }).length;
  // All tests passing in a run that still failed or hung (a late crash, a leaked timer) earns nothing.
  return {passed: passed === total && result.code !== 0 ? 0 : passed, total};
}
