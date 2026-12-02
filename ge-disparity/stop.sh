#!/usr/bin/env bash
# Stops the local web server for the GE Price Disparity finder.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
pkill -f "$DIR/serve.py 8659" && echo "Stopped." || echo "Server was not running."
