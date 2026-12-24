#!/usr/bin/env node
// Full benchmark: llama-bench throughput, then three coding repairs graded in Docker.
import {randomBytes} from 'node:crypto';
import {realpathSync, statSync} from 'node:fs';
import http from 'node:http';
import {createServer} from 'node:net';
import {constants} from 'node:os';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {checked, dockerArgs, grade, launch, locate, prepareDocker, readRepoFile, stopTree, tasks} from './grader.mjs';
import {ensureModel, reference, sha256} from './model.mjs';
import {checkBuild, cleanEnv, release, usePinned, withRuntime} from './runtime.mjs';

export {dockerArgs, tasks};

const usage = `Usage: node run.mjs [MODEL.gguf] [--system | --bin-dir DIR]

Measures a GGUF with llama-bench, then scores three coding repairs.
Without MODEL.gguf, uses the reference model, downloading it once
(${(reference.size / 2 ** 30).toFixed(1)} GiB) to ~/.cache/strix-halo-bench.
Needs Node.js 20+ and Docker. On Linux x64, llama.cpp is the pinned
${release.label} build (${(release.size / 2 ** 20).toFixed(1)} MiB, downloaded once to the same folder).
Other systems use llama-bench and llama-server from PATH.
  --system       use llama-bench and llama-server from PATH
  --bin-dir DIR  use llama-bench and llama-server from DIR
The report goes to stdout as Markdown; progress goes to stderr.`;

const benchFlags = ['-ngl', '99', '-b', '2048', '-ub', '2048', '-p', '2048', '-n', '128', '-d', '0,8192', '-r', '5', '-o', 'md'];
const benchTests = ['pp2048', 'tg128', 'pp2048 @ d8192', 'tg128 @ d8192'];
const serverFlags = ['-c', '8192', '-np', '1', '-ngl', '99', '-b', '2048', '-ub', '2048', '--jinja'];
const benchTimeout = 3_600_000;
const loadTimeout = 600_000;
const chatTimeout = 180_000;

class DeadlineError extends Error {}

const progress = message => console.error(message);

export function promptFor(task) {
  // A Windows checkout may use CRLF; every system should send the same prompt.
  const source = readRepoFile(task.file).replaceAll('\r\n', '\n');
  return `${task.instruction}\nReturn only the complete replacement file.\n\n${source}`;
}

/** Strips one enclosing Markdown fence. Returns null when the answer is not a single file. */
export function extractCode(answer) {
  const lines = answer.trim().split(/\r?\n/);
  const fences = lines.flatMap((line, index) => /^\s*```/.test(line) ? [index] : []);
  if (!fences.length) return answer;
  const enclosed = fences.length === 2 && fences[0] === 0 && fences[1] === lines.length - 1;
  return enclosed ? `${lines.slice(1, -1).join('\n')}\n` : null;
}

/** Reads the llama-bench table, requiring each expected test exactly once. Omits the model name. */
export function parseBench(markdown) {
  const found = new Map();
  for (const line of markdown.split(/\r?\n/)) {
    if (!line.startsWith('|')) continue;
    const cells = line.split('|').slice(1, -1).map(cell => cell.trim());
    const speed = /^(\d+(?:\.\d+)?) ± (\d+(?:\.\d+)?)$/.exec(cells.at(-1) ?? '');
    if (!speed) continue;
    const test = cells.at(-2);
    if (!benchTests.includes(test) || found.has(test)) throw new Error('llama-bench printed an unexpected row');
    const backend = /^[\w+, ]{1,40}$/.test(cells[3]) ? cells[3] : 'unknown';
    found.set(test, {test, rate: Number(speed[1]), deviation: Number(speed[2]), backend});
  }
  return benchTests.map(test => {
    const row = found.get(test);
    if (!row || !(row.rate > 0)) throw new Error(`llama-bench did not report a valid ${test} result`);
    return row;
  });
}

/** One loopback request on a fresh connection. node:http never follows redirects or retries. */
async function request(url, {signal, timeout, key, body}) {
  signal.throwIfAborted();
  const controller = new AbortController();
  const onAbort = () => controller.abort(signal.reason);
  const timer = setTimeout(() => controller.abort(new DeadlineError('Request timed out')), timeout);
  signal.addEventListener('abort', onAbort, {once: true});
  try {
    const payload = body && JSON.stringify(body);
    const headers = {
      ...(key && {authorization: `Bearer ${key}`}),
      ...(payload && {'content-type': 'application/json', 'content-length': Buffer.byteLength(payload)}),
    };
    const response = await new Promise((done, reject) => {
      http.request(url, {method: payload ? 'POST' : 'GET', agent: false, headers, signal: controller.signal}, done)
        .on('error', reject).end(payload);
    });
    const chunks = [];
    let size = 0;
    for await (const chunk of response) {
      size += chunk.length;
      if (size > 1 << 20) throw new Error('llama-server response was too large');
      chunks.push(chunk);
    }
    return {status: response.statusCode, text: Buffer.concat(chunks).toString()};
  } catch (error) {
    throw controller.signal.aborted ? controller.signal.reason : error;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
  }
}

function freePort() {
  return new Promise((done, reject) => {
    const probe = createServer().once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const {port} = probe.address();
      probe.close(() => done(port));
    });
  });
}

async function startServer({binary, model, reasoning, env, signal}) {
  const key = randomBytes(32).toString('hex');
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  signal.throwIfAborted();
  // The key travels in the environment so it never appears in a process listing.
  const child = launch(binary, ['-m', model, '--host', '127.0.0.1', '--port', String(port), ...serverFlags, ...reasoning],
    {env: {...env, LLAMA_API_KEY: key}});
  child.stdout?.resume();
  const get = (path, secret) => request(url + path, {signal, timeout: 5000, key: secret});
  try {
    const deadline = performance.now() + loadTimeout;
    for (let ready = false; !ready;) {
      if (child.failure) throw child.failure;
      if (child.exitCode !== null || child.signalCode !== null) throw new Error('llama-server exited during startup');
      if (performance.now() > deadline) throw new Error('llama-server was not ready in time');
      ready = await get('/health').then(({status}) => status === 200, () => false);
      if (!ready) await delay(250, undefined, {signal});
    }
    // Only our own server accepts this key and refuses requests without it.
    if ((await get('/props', key)).status !== 200 || (await get('/props')).status !== 401) {
      throw new Error('llama-server did not enforce its private key');
    }
  } catch (error) {
    await stopTree(child);
    signal.throwIfAborted();
    throw new Error(`${error.message}\n${child.errorTail}`.trim());
  }
  return {url, key, stop: () => stopTree(child)};
}

/** Sends one fresh chat. A missed deadline is a scored miss; any other failure is an infrastructure error. */
async function ask(server, task, signal) {
  const body = {
    messages: [{role: 'user', content: promptFor(task)}],
    temperature: 0, seed: 42, max_tokens: 1536, cache_prompt: false, stream: false,
  };
  const start = performance.now();
  let response;
  try {
    response = await request(`${server.url}/v1/chat/completions`, {signal, timeout: chatTimeout, key: server.key, body});
  } catch (error) {
    if (error instanceof DeadlineError) return {task, timedOut: true, seconds: chatTimeout / 1000};
    throw error;
  }
  const seconds = (performance.now() - start) / 1000;
  if (response.status !== 200) throw new Error(`llama-server returned HTTP ${response.status}`);
  let reply;
  try { reply = JSON.parse(response.text); } catch { /* reported below */ }
  const message = reply?.choices?.[0]?.message;
  const tokens = reply?.usage?.completion_tokens;
  if (!message || !Number.isInteger(tokens)) throw new Error('llama-server returned an invalid chat response');
  return {task, seconds, tokens, code: extractCode(typeof message.content === 'string' ? message.content : '')};
}

async function collectAnswers(options) {
  const answers = [];
  let server;
  try {
    for (const task of tasks) {
      if (!server) {
        progress('Starting llama-server');
        server = await startServer(options);
      }
      progress(`Asking for ${task.id}`);
      const answer = await ask(server, task, options.signal);
      answers.push(answer);
      if (answer.timedOut) { // Do not let abandoned work slow the next task.
        await server.stop();
        server = undefined;
      }
    }
  } finally {
    await server?.stop();
  }
  return answers;
}

function report({hash, runtime, build, rows, results}) {
  const sum = field => results.reduce((total, result) => total + result[field], 0);
  const solved = results.filter(result => result.passed === result.total).length;
  return [
    '# Strix Halo Bench', '',
    `- **Model SHA-256:** \`${hash}\``,
    `- **Runtime:** ${runtime}`,
    `- **Backend:** ${[...new Set(rows.map(row => row.backend))].join(', ')}`,
    `- **llama.cpp build:** ${build ?? 'unknown'}`, '',
    '| Test | Tokens per second |', '|---|---:|',
    ...rows.map(row => `| ${row.test} | ${row.rate.toFixed(2)} ± ${row.deviation.toFixed(2)} |`), '',
    '| Task | Time to complete answer | Output tokens | Tests passed | Result |', '|---|---:|---:|---:|---|',
    ...results.map(({task, seconds, tokens, passed, total, timedOut}) =>
      `| ${task.id} | ${seconds.toFixed(2)} s | ${tokens ?? 'n/a'} | ${passed}/${total} | ${
        timedOut ? 'Timeout' : passed === total ? 'Pass' : 'Fail'} |`), '',
    `**Score: ${solved}/${results.length} repairs (${sum('passed')}/${sum('total')} tests)**`,
  ].join('\n');
}

const findTools = binDir => ({bench: locate('llama-bench', binDir), binary: locate('llama-server', binDir)});

async function benchmark({model, binDir, system}, signal) {
  // Inherited llama.cpp settings would silently change the recipe.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^LLAMA_(ARG_|API_KEY)/i.test(name)));
  const pinned = usePinned({system, binDir});
  const tools = pinned ? undefined : findTools(binDir); // Fails before Docker is contacted.

  progress('Checking Docker and llama.cpp');
  await prepareDocker({signal, progress});
  if (!pinned) {
    return measure({...tools, model, env, signal, runtime: `User-supplied (${binDir === undefined ? 'PATH' : '--bin-dir'})`});
  }
  return withRuntime({signal, progress}, async dir => {
    const options = {...findTools(dir), model, env: cleanEnv(env), signal};
    await checkBuild(options.binary, options);
    return measure({...options, runtime: `${release.label}, pinned archive SHA-256 \`${release.sha256}\``});
  });
}

async function measure({bench, binary, model, env, signal, runtime}) {
  const help = await checked('llama-server', binary, ['--help'], {timeout: 60_000, signal, env});
  // Older builds only have the budget flag for turning reasoning off.
  const reasoning = /--reasoning[ ,]/.test(help) ? ['--reasoning', 'off'] : ['--reasoning-budget', '0'];

  let hash;
  if (model) {
    progress('Hashing the model');
    hash = await sha256(model, signal);
  } else {
    model = await ensureModel({signal, progress});
    hash = reference.sha256; // ensureModel just verified it.
  }

  progress('Measuring inference (this takes several minutes)');
  const output = await checked('llama-bench', bench, ['-m', model, ...benchFlags], {timeout: benchTimeout, signal, env});
  const rows = parseBench(output);
  const build = /^build: ([0-9a-f]+ \(\d+\))\s*$/m.exec(output)?.[1];
  for (const row of rows) progress(`  ${row.test}: ${row.rate} ± ${row.deviation} tokens/s`);

  const results = [];
  for (const answer of await collectAnswers({binary, model, reasoning, env, signal})) {
    progress(`Testing ${answer.task.id}`);
    results.push({...answer, ...await grade(answer.task, answer.code, {signal})});
  }
  return report({hash, runtime, build, rows, results});
}

async function main() {
  let model, binDir, system;
  try {
    const {values, positionals} = parseArgs({
      allowPositionals: true,
      options: {help: {type: 'boolean', short: 'h'}, system: {type: 'boolean'}, 'bin-dir': {type: 'string'}},
    });
    if (values.help) return console.log(usage);
    if (positionals.length > 1) throw new Error('Expected at most one GGUF model');
    ({system, 'bin-dir': binDir} = values);
    if (system && binDir !== undefined) throw new Error('Use either --system or --bin-dir, not both');
    if (binDir !== undefined && !binDir.trim()) throw new Error('--bin-dir must not be empty');
    if (positionals.length) {
      model = resolve(positionals[0]);
      if (!/\.gguf$/i.test(model) || !statSync(model, {throwIfNoEntry: false})?.isFile()) throw new Error('Model must be an existing .gguf file');
    }
  } catch (error) {
    console.error(`${error.message}\n\n${usage}`);
    process.exitCode = 2;
    return;
  }

  const controller = new AbortController();
  let interrupted;
  for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP', ...(process.platform === 'win32' ? ['SIGBREAK'] : [])]) {
    process.on(name, () => {
      interrupted ??= 128 + constants.signals[name];
      controller.abort(new Error('Interrupted; cleaning up'));
    });
  }
  try {
    console.log(await benchmark({model, binDir, system}, controller.signal));
  } catch (error) {
    console.error(`Benchmark failed: ${error.message}`);
    process.exitCode = interrupted ?? 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await main();
