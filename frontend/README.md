# my-dashboard-frontend

This folder contains the frontend application built with React and Vite.

## Structure

- src/: Application source code
- index.html: Entry point
- Dockerfile: Container build file

## Usage

Install dependencies and start development server:

```sh
npm install
npm run dev
```

## Notes

- Build and node_modules are ignored via .gitignore
- Environment variables are managed via .env files

## API types (OpenAPI)

Contract types are generated from the backend specs (`../docs/openapi/*.json`) into
`src/api/generated/<service>.d.ts` (committed). The app is JS, so they are used through JSDoc
(`@typedef {import("./generated/auth").components["schemas"]["UserView"]}` in `src/api/api.js`).

```
npm run gen:api                        # host checkout (specs in ../docs/openapi)
# in Docker (specs are outside the frontend build context), from the repo root:
docker compose run --rm --no-deps -v "$PWD/docs/openapi:/specs:ro" -e OPENAPI_DIR=/specs frontend npm run gen:api
```

`src/test/apiContract.test.js` checks that every endpoint used by `api.js` exists (path + method) in the
specs; it is skipped when the specs are not reachable (`OPENAPI_DIR`, `../docs/openapi` or `/specs`).
Run it in Docker by mounting the specs the same way: `... frontend npx vitest run`.
