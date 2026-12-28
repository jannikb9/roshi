# Contributing

Bugs and ideas are welcome as [issues](https://github.com/jannikb9/roshi/issues). For anything larger than a small fix, open one first, so we can agree on it before you write it.

## Run it

You need macOS, [Node.js](https://nodejs.org) 22 or later, [pnpm](https://pnpm.io) 10.16 or later, [Rust](https://rustup.rs) and Xcode's command line tools (`xcode-select --install`).

```sh
pnpm install
ROSHI_DATA_DIR=/tmp/roshi-dev pnpm tauri dev
```

`ROSHI_DATA_DIR` keeps your own board out of it. Quit an installed Roshi first, since only one can be open.

`pnpm dev` shows the interface in a browser with invented data. It also has agent controls that the app doesn't have yet.

## Check it

```sh
pnpm build
cd src-tauri && cargo test
```

## Where things are

- `src/`: the interface, in React. `store.ts` has its state, `lib/api.ts` what it asks of the app, and `mock.ts` the browser's sample.
- `src/lib/agent.ts`: the prompts you paste into an agent.
- `src-tauri/src/cli.rs`: the `roshi` command, and what an agent reads.
- `src-tauri/src/due.rs`: which routine comes next.
- `src-tauri/src/board.rs`: the database. Change it only by adding to `UPGRADES`.
