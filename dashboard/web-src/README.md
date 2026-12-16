# Status page source

The control-center status page: Vue 3, Vite, TypeScript, Tailwind, and
shadcn-vue. No build is committed. The dashboard server
(`dashboard/server/main.ts`) runs Vite inside itself through
`dev-server.ts` and serves the page from this source, with live reload
on the server's own port.

Edit the page:

```sh
bin/dashboard           # installs node modules if needed, starts the server, opens the page
```

Save a file and the open page updates. `bin/dashboard` runs
`dashboard/ensure-deps.sh` before each start. That script runs `npm ci`
when `node_modules` is missing or older than `package-lock.json`.

Each checkout runs its own server on the first free port from 7480, so
you can run the page from several worktrees at once. To show a real
center's projects with a worktree's code, pass `--root`:

```sh
bin/dashboard start --root /path/to/your/center
```

Check types before you commit:

```sh
npm run typecheck
```

Theme: every color, radius, and font comes from the CSS variables in
`src/style.css` (shadcn's tokens plus the control-center state and track
tokens next to them). Replace that theme block to restyle the page; no
component hard-codes a color.
