# Strix Halo Bench

Compare local LLM performance on AMD Ryzen AI Max+ 395 systems with Radeon 8060S graphics. Measure prompt processing and generation separately, then try three optional JavaScript repairs.

[Download ZIP](https://github.com/jratliff79/strix-halo-bench/archive/refs/heads/main.zip) · [Results template](RESULTS.md)

## Run everything with one command

On **Linux x86-64 with Strix Halo**, install Node.js 20+ and start Docker with Linux containers. Run this from the extracted folder. No separate llama.cpp or npm installation is required.

```sh
node run.mjs
```

The first run downloads and runs the [Strix Vulkan v0.7.8 release](https://github.com/Nathanw1014/strix-halo-llamacpp/releases/tag/v0.7.8) used for our baseline. Both llama-bench and llama-server come from build **10814** (`9e21f2e5`), with bundled Mesa RADV 26.2.4. The runner verifies the 39.7 MB archive against the pinned SHA-256 before extraction. It caches the archive and uses a fresh temporary copy of the runtime on each run. Nothing is installed system-wide.

It also downloads [Qwen3.8-27B-Q4_K_M.gguf](https://huggingface.co/ggml-org/Qwen3.8-27B-GGUF/tree/71bc7b627595dc8a91039addd9c791ae548d6747) from Hugging Face. It is **17.66 GiB** (about 19 GB). Allow at least 20 GB of free space. The runner verifies the file size and SHA-256 against the [reference run](#measured-baseline--december-23-2026) before benchmarking. Later runs verify and reuse the file in `~/.cache/strix-halo-bench/` under your home directory. A cancelled download starts over next time. If a cached file fails verification, move it out of the cache and rerun the command.

### Runtime choices

- **Linux x86-64** uses the reference package even when another llama.cpp is on PATH. Use a compatible Linux system with Bash, tar, gzip, glibc 2.38 or newer and access to the Radeon GPU. Close competing GPU workloads and record your power profile.
- **Windows, macOS and other architectures** use your installed `llama-bench` and `llama-server`. The reference package only includes Linux x86-64 binaries. Use a recent build with context depth and reasoning controls. Docker must run Linux containers.
- **Use an installed build** with `node run.mjs --system` for PATH or `--bin-dir` for a single folder. Neither option downloads the runtime. For example, in PowerShell:

```powershell
node run.mjs --bin-dir "C:\llama.cpp"
```

Already have the file or want a different model? Run `node run.mjs "/path/to/model.gguf"` to skip the model download. Compare the SHA-256 and llama.cpp build in the report with the reference before comparing speeds. The reference uses build 10814 with speculative decoding off. A newer build or a draft model can change generation speed.

The runner measures all four throughput cases, then starts a temporary local server for three fresh chats. Each answer gets one attempt and a 180-second deadline. Grading uses the original tests inside separate disposable Node containers with no network or host folder mounts. Docker downloads the pinned Node image on first use. Use a trusted model and an up-to-date local Docker installation. Containers share a kernel with their Linux host.

Copy the final report into Discord and add your hardware, OS, driver and power mode. Check it before sharing. To save it instead, append `> report.md` to the command. The runner does not upload results.

## 1. Measure inference manually

Use a Vulkan build of llama.cpp with llama-bench on your PATH. Close other GPU workloads, plug in and record the power profile. Keep the GGUF outside the checkout. From the repository root on Linux, run the following with your model path.

```sh
llama-bench --list-devices
./bench.sh "/path/to/model.gguf"
```

The wrapper runs five repetitions at each depth. It prints results locally and does not download weights.

Our reference was ggml-org/Qwen3.8-27B-GGUF, revision 71bc7b627595dc8a91039addd9c791ae548d6747, main file SHA-256 c600de0300ae8a0eb3a6c0b8b5561b8b96f16bd2c863c2a66c42de29d391a747. Use any local GGUF for a first run, replacing the filename. Compare builds using identical weights. Leave speculative decoding off. To run manually, use the following command from the model directory.

```sh
llama-bench --list-devices
llama-bench -m Qwen3.8-27B-Q4_K_M.gguf -ngl 99 -b 2048 -ub 2048 -p 2048 -n 128 -d 0,8192 -r 5 -o md
```

In PowerShell, use `.\llama-bench.exe` if running from its folder and quote "0,8192". Check that the output shows Vulkan on the Radeon. If your build lacks -d, omit it and report only the empty-context run. See [llama-bench options](https://github.com/ggml-org/llama.cpp/blob/master/tools/llama-bench/README.md).

Read pp as prompt processing and tg as generation, both in tokens per second. Depth 8192 starts with 8K tokens already cached. Save the full table including build and variation. For two builds run A, B, B, A to check for warm-up or thermal effects.

### Measured baseline · December 23, 2026

Use this run for comparisons with the default [bench.sh](bench.sh). Each cell shows tokens per second with the variation printed by llama-bench over five repetitions.

| Test | Empty context | 8,192 tokens cached |
|---|---:|---:|
| Prompt processing (pp2048) | 397.18 ± 9.94 | 296.57 ± 0.34 |
| Generation (tg128) | 10.92 ± 0.03 | 10.59 ± 0.00 |

- **System** — Ryzen AI Max+ 395, Radeon 8060S, 128 GB RAM, balanced power profile, Linux 6.18.44+rex+5-amd64.
- **Runtime** — Strix Vulkan v0.7.8, Mesa RADV 26.2.4, llama-bench build 10814 (`9e21f2e5`).
- **Weights** — Qwen3.8-27B-Q4_K_M.gguf, 17.66 GiB. SHA-256 matched the reference above. The runtime labels the architecture `qwen35`.
- **Method** — Unmodified script from [c65e413](https://github.com/jratliff79/strix-halo-bench/blob/c65e413b9129c5052ab88f0e90a1ae10dd3c34a5/bench.sh), no speculative decoding. The run took 3 min 44 s. An earlier run overlapped another inference workload and was excluded. The repeat started with an idle GPU and no competing inference activity was detected during sampling.

At 8K depth, prompt throughput fell about 25% while generation fell about 3%. Compare each column separately. The displayed ± 0.00 reflects rounding.

### Automatic runtime verification · December 23, 2026

A second run on the same system used `node run.mjs` with a freshly downloaded Strix Vulkan v0.7.8 archive and the verified cached GGUF. The report confirmed Vulkan build 10814 (`9e21f2e5`). The three repairs again scored 2/3 (9/10 tests).

| Test | Empty context | 8,192 tokens cached |
|---|---:|---:|
| Prompt processing (pp2048) | 402.21 ± 5.13 | 374.28 ± 0.69 |
| Generation (tg128) | 11.08 ± 0.01 | 10.75 ± 0.00 |

The two runs differed most at 8K prompt depth. The ± values describe repetitions within each run. The cause of the difference between runs is unknown.

### Historical reference · October 8, 2026 · tokens per second

| Strix Vulkan build | Prompt, empty | Prompt, 8K | Plain generation |
|---|---:|---:|---:|
| v0.7.6.1 | 241.41 | 220.91 | ~11 |
| v0.7.8 | 386.22 | 360.46 | ~11 |

These measurements came from a Linux system with a Ryzen AI Max+ 395, Radeon 8060S and 128 GB RAM. The newer build processed prompts about 60% faster while generation stayed flat. The command above is a new comparison recipe. The original notes omit some flags, so treat the numbers as context only.

## 2. Score three coding repairs

Use Node.js 22 or newer. Keep an untouched copy. For each task start a fresh chat, paste only the named source file with the prompt below and ask for the complete replacement file only. Keep tests out of the chat. Time from submit to complete answer. Use the same settings for each model.

1. **clamp-window/window.mjs** — Return the intersection of two closed intervals, or null when disjoint. Preserve touching endpoints and existing validation.
2. **stable-dedupe/dedupe.mjs** — Trim and collapse all whitespace, skip blanks and deduplicate case-insensitively. Keep the first normalized display spelling and order. Preserve input and type checks.
3. **retry-after/retry-after.mjs** — Return milliseconds for trimmed unsigned integer seconds or a future HTTP date relative to nowMs. Cap at one day. Return zero for invalid, fractional, negative, past or non-string input.

Review the returned code before running it in a disposable environment. Replace only the named files. From the repository root run

```sh
node --test clamp-window/evaluator.test.mjs stable-dedupe/evaluator.test.mjs retry-after/public.test.mjs retry-after/evaluator.test.mjs
```

The starting files intentionally fail six of ten tests (0/3 tasks). Award one point per task when all its tests pass on the first answer. Count a timeout at 180 seconds as a miss. Report the score out of three and time for each task. This is a quick smoke test.

Use the [results template](RESULTS.md) to compare runs without sharing raw logs.

### Coding baseline · December 23, 2026

**2/3 repairs passed on the first answer (9/10 tests).** The untouched files passed 4/10 tests and scored 0/3.

| Task | Time to complete answer | Output tokens | Tests passed | Result |
|---|---:|---:|---:|---|
| clamp-window | 12.11 s | 123 | 3/3 | Pass |
| stable-dedupe | 14.36 s | 148 | 3/3 | Pass |
| retry-after | 21.17 s | 222 | 3/4 | Fail |

The retry parser tried JavaScript date parsing before checking for integer seconds. Node interpreted `"12"` as a date in 2001, so the answer returned 0 instead of 12,000 ms. All three evaluator tests passed, but the public test caught the regression.

**Reproduce the run.** Use the same Ryzen AI Max+ 395, balanced profile, Qwen3.8-27B Q4_K_M weights and Strix Vulkan v0.7.8 build 10814 as the inference baseline. This run used a warmed llama-server with one slot, 8,192-token context, 99 GPU layers, batch and microbatch 2,048, Jinja enabled and reasoning off. No speculative decoding.

For each [original exercise](https://github.com/jratliff79/strix-halo-bench/tree/6b8d154c79eab8fca3e6b00775d041bb48a8d313), send one user message with the task sentence above, a newline, `Return only the complete replacement file.`, a blank line and the unmodified source. Use a fresh chat without tests, tools or prior messages. Set temperature 0, seed 42, maximum output 1,536 tokens, prompt caching off and streaming off.

Times cover the local chat request through the complete response, excluding model startup and testing. Only Markdown fences were stripped. Node.js 24.22.0 ran the unchanged tests. Each timing is a single observation.
