# Building the add-on's one bundled file

Everything in `firefox-extension/` is plain source that Firefox runs as it is, with one exception: `firefox-extension/vendor/anthropic-sdk.js`. That file is Anthropic's official TypeScript SDK, [`@anthropic-ai/sdk`](https://github.com/anthropics/anthropic-sdk-typescript) from npm, put into a single file by [esbuild](https://esbuild.github.io). It is unmodified and not minified. The add-on needs it for the chat in the sidebar.

To rebuild it you need Node.js 18 or later on any system; the file here was built with Node.js 22.14 and npm 10.9 on macOS 14. The exact versions of all packages are in `package-lock.json`.

```bash
cd addon-build
npm ci
npm run build    # writes anthropic-sdk.js and LICENSES.txt to firefox-extension/vendor/
npm run check    # says whether the files there are exactly what this build produces
```

`entry.mjs` lists what the add-on uses from the SDK, and `build.mjs` has the esbuild settings. `LICENSES.txt` holds the licences of the packages in the bundle. One of them, `standardwebhooks`, comes without its licence text, so that is kept in `licenses/`.
