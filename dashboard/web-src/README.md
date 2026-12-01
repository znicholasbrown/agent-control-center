# Status page source

The control-center status page: Vue 3, Vite, TypeScript, Tailwind, and
shadcn-vue. The built page is committed to `../web`, so running the page
(`bin/dashboard`) needs only Node, not npm.

Edit and rebuild:

```sh
npm install
npm run dev     # http://localhost:5180, proxies /api to a running bin/dashboard (CC_API to change)
npm run build   # writes ../web and ../web/source.sha; commit both
```

`tests/web-build.test.sh` fails when this source changed without a rebuild.

Theme: every color, radius, and font comes from the CSS variables in
`src/style.css` (shadcn's tokens plus the control-center state and track
tokens next to them). Replace that theme block to restyle the page; no
component hard-codes a color.
