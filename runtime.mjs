// Provides the pinned Strix Vulkan runtime, extracted fresh from a verified archive for each run.
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {mkdtemp, rm} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {buffer} from 'node:stream/consumers';
import {checked, execute, locate} from './grader.mjs';
import {ensureModel} from './model.mjs';

const version = 'v0.7.8';
const archive = 'strix-halo-llamacpp-vulkan-portable.tar.gz';
export const release = {
  label: `Strix Vulkan ${version}`,
  name: `strix-vulkan-${version}.tar.gz`,
  url: `https://github.com/Nathanw1014/strix-halo-llamacpp/releases/download/${version}/${archive}`,
  size: 39_731_782,
  sha256: '86b2bf46100132077089d1f0e8c62a7c12cb6ba7e89bb5c2e5f0de01bea5725e',
  build: 10814,
  commit: '9e21f2e5',
};

/** The pinned runtime is the default on Linux x64. Any explicit choice turns it off. */
export function usePinned({platform = process.platform, arch = process.arch, system = false, binDir} = {}) {
  return platform === 'linux' && arch === 'x64' && !system && binDir === undefined;
}

/** Drops variables that could load other code into the wrappers, or change how tar extracts. */
export function cleanEnv(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !/^(LD_|BASH_FUNC_|(BASH_ENV|TAR_OPTIONS)$)/.test(name)));
}

/** Reads at most one byte beyond the expected size, so the bytes checked are the bytes extracted. */
async function readVerified(file, spec, signal) {
  const bytes = await buffer(createReadStream(file, {end: spec.size, signal}));
  if (bytes.length !== spec.size) throw new Error(`Runtime archive is not ${spec.size} bytes`);
  if (createHash('sha256').update(bytes).digest('hex') !== spec.sha256) throw new Error('Runtime archive has the wrong SHA-256');
  return bytes;
}

/** Calls use(binDir) with a private copy of the runtime, which is removed afterwards. Only the archive is cached. */
export async function withRuntime({cache, spec = release, signal, progress, fetchImpl}, use) {
  const file = await ensureModel({cache, spec, signal, progress, fetchImpl, label: 'llama.cpp runtime'});
  const input = await readVerified(file, spec, signal);
  const root = await mkdtemp(join(dirname(file), 'runtime-'));
  try {
    await checked('Runtime extraction', locate('tar'), ['-xzf', '-', '-C', root], {input, env: cleanEnv(), timeout: 120_000, signal});
    return await use(join(root, 'vulkan'));
  } finally {
    await rm(root, {recursive: true, force: true});
  }
}

/** Confirms that the extracted llama-server runs here and is the pinned build. */
export async function checkBuild(server, {env, signal}) {
  const {code, reason, stdout, stderr} = await execute(server, ['--version'], {timeout: 60_000, env, signal});
  const expected = `build ${release.build}, commit ${release.commit}`;
  if (code !== 0 || !`${stdout}\n${stderr}`.includes(`(${expected})`)) {
    throw new Error(`Pinned llama-server ${reason ?? `did not report ${expected}`}\n${stderr}`.trim());
  }
}
