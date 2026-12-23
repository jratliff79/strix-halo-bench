#!/bin/sh
set -eu
if [ "$#" -ne 1 ] || [ ! -f "$1" ]; then
    echo 'Usage: ./bench.sh path/to/model.gguf' >&2
    exit 2
fi
exec llama-bench -m "$1" -ngl 99 -b 2048 -ub 2048 -p 2048 -n 128 -d 0,8192 -r 5 -o md
