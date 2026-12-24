// Finds or downloads the reference GGUF, always checking its size and SHA-256.
import {createHash, randomUUID} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {link, lstat, mkdir, open, rm, stat} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';

const name = 'Qwen3.8-27B-Q4_K_M.gguf';
export const reference = {
  name,
  url: `https://huggingface.co/ggml-org/Qwen3.8-27B-GGUF/resolve/71bc7b627595dc8a91039addd9c791ae548d6747/${name}`,
  size: 18_973_870_528,
  sha256: 'c600de0300ae8a0eb3a6c0b8b5561b8b96f16bd2c863c2a66c42de29d391a747',
};

const idleTimeout = 60_000;
const gib = bytes => (bytes / 2 ** 30).toFixed(1);

export async function sha256(file, signal) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file, {signal, highWaterMark: 1 << 20})) hash.update(chunk);
  return hash.digest('hex');
}

async function verifyCached({file, spec, signal, progress}) {
  const advice = `Move or delete ${file}, then run again to download a fresh copy.`;
  const info = await stat(file);
  if (!info.isFile() || info.size !== spec.size) throw new Error(`Cached model is not a ${spec.size}-byte file. ${advice}`);
  progress(`Checking the cached reference model (${gib(spec.size)} GiB)`);
  if (await sha256(file, signal) !== spec.sha256) throw new Error(`Cached model has the wrong SHA-256. ${advice}`);
}

/** Streams the model into an open file, hashing as it goes. Errors never include the redirected URL. */
async function download({handle, spec, signal, progress, fetchImpl}) {
  signal.throwIfAborted();
  const controller = new AbortController();
  const onAbort = () => controller.abort(signal.reason);
  const idle = setTimeout(() => controller.abort(new Error(`no data for ${idleTimeout / 1000} seconds`)), idleTimeout);
  signal.addEventListener('abort', onAbort, {once: true});

  const hash = createHash('sha256');
  let size = 0, nextPercent = 5;
  async function* check(source) {
    for await (const chunk of source) {
      idle.refresh();
      size += chunk.length;
      if (size > spec.size) throw new Error(`received more than the expected ${spec.size} bytes`);
      hash.update(chunk);
      const percent = Math.floor(size / spec.size * 100);
      if (percent >= nextPercent) {
        progress(`  ${percent}% (${gib(size)} of ${gib(spec.size)} GiB)`);
        nextPercent = percent + 5;
      }
      yield chunk;
    }
  }

  try {
    const response = await fetchImpl(spec.url, {signal: controller.signal});
    controller.signal.throwIfAborted();
    if (response.status !== 200) throw new Error(`server returned HTTP ${response.status}`);
    await pipeline(Readable.fromWeb(response.body), check, handle.createWriteStream(), {signal: controller.signal});
    if (size !== spec.size) throw new Error(`received ${size} of ${spec.size} bytes`);
    if (hash.digest('hex') !== spec.sha256) throw new Error('SHA-256 did not match');
  } catch (error) {
    signal.throwIfAborted();
    const cause = controller.signal.aborted ? controller.signal.reason : error;
    throw new Error(`Model download failed: ${cause.cause?.code ?? cause.message}`);
  } finally {
    clearTimeout(idle);
    signal.removeEventListener('abort', onAbort);
    controller.abort(); // Drops the connection if the body was not fully read.
  }
}

/** Returns the path of a verified model, downloading it only when the cache has no file by that name. */
export async function ensureModel({
  cache = join(homedir(), '.cache', 'strix-halo-bench'),
  spec = reference,
  signal = new AbortController().signal,
  progress = () => {},
  fetchImpl = fetch,
} = {}) {
  const file = join(cache, spec.name);
  const cached = await lstat(file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (cached) {
    await verifyCached({file, spec, signal, progress});
    return file;
  }

  await mkdir(cache, {recursive: true});
  const temp = `${file}.${randomUUID()}.part`;
  const handle = await open(temp, 'wx');
  try {
    progress(`Downloading ${spec.name} (${gib(spec.size)} GiB) to ${cache}`);
    await download({handle, spec, signal, progress, fetchImpl});
    await handle.close();
    try {
      await link(temp, file); // Unlike rename, link never replaces an existing file.
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      await verifyCached({file, spec, signal, progress}); // Another run finished first.
    }
    return file;
  } finally {
    await handle.close().catch(() => {});
    await rm(temp, {force: true});
  }
}
