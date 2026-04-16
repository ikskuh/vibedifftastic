# vibedifftastic

Acknowledgement: This project stands on two very good ideas. It uses [difftastic](https://github.com/wilfred/difftastic) as the structural diff engine, and it exists because [vibediff](https://github.com/malvex/vibediff/) already proved that a local, browser-based review workflow is useful.

## Disclaimer

This repository is 100% vibecoded. Treat it like an aggressively practical prototype: inspect the output, verify the behavior on real repositories, and assume there may still be sharp edges.

## What It Does

vibedifftastic is a local Git diff viewer that runs inside your repository, shells out to difftastic, and renders the result in a browser as a structural side-by-side diff instead of a traditional hunk view. You can browse changed files, inspect full-file context, leave review comments, and export those comments as text or JSON for AI-assisted review workflows.

![vibedifftastic screenshot](./docs/screenshot.png)

Place your screenshot at `docs/screenshot.png` and the README preview will pick it up.

## Usage

Prerequisites:

- `difft` must be installed and available on your `PATH`
- the command must be run inside a Git repository

Run the server in the repository you want to review:

```bash
vibedifftastic
```

Useful examples:

```bash
# Review everything against the default target
vibedifftastic

# Review changes relative to a specific commit or ref
vibedifftastic HEAD~1

# Keep the browser closed and emit JSON review output
vibedifftastic --no-open --format json

# Bind to a custom interface and port
vibedifftastic --host 0.0.0.0 --port 9999
```

Supported flags:

- `--host`: host to bind the server to, default `localhost`
- `--port`: port to bind the server to, default `8888`
- `--debug`: enable debug logging
- `--format`: review export format, `text` or `json`
- `--no-open`: disable automatic browser opening
- positional `target`: diff target such as `main`, `HEAD~1`, or a commit hash

## Build Instructions

Prerequisites:

- Rust toolchain
- Node.js and npm
- `difft`

Install frontend dependencies, build the embedded web app, then compile the Rust binary:

```bash
cd web
npm install
npm run build

cd ..
cargo build --release
```

The binary will be available at `target/release/vibedifftastic`.

If you use Task, the equivalent shortcuts are:

```bash
task build
task run
task test
task lint
```
