# Third-Party Notices

LiteCanvas incorporates and bundles the following third-party open-source software components. Each component remains subject to its own respective license terms.

## Core Runtime & UI Dependencies

- **React / React DOM** (`react`, `react-dom`) — MIT License
- **Vite** (`vite`, `@vitejs/plugin-react`) — MIT License
- **Tailwind CSS** (`tailwindcss`, `@tailwindcss/vite`, `autoprefixer`) — MIT License
- **Lucide React** (`lucide-react`) — ISC License
- **Motion** (`motion`) — MIT License

## Camera RAW Decoding & Native Addon Tooling

- **LibRaw** — LGPL-2.1-only / CDDL-1.0 dual license
  - Used via `libraw-wasm-nothread` in the browser Worker fallback and optionally compiled via `electron/native/litecanvas_libraw.cc` or invoked via bundled `dcraw` / `dcraw_emu` binaries (`electron/bin/`).
  - Source and license notices for LibRaw are available at https://www.libraw.org/.
- **libraw-wasm-nothread** — MIT / LGPL-2.1 (wrapping LibRaw)
- **dcraw** (Dave Coffin) — Public Domain / Free-to-use permissive notice retained in binary distribution.
- **node-addon-api** (`electron/native`) — MIT License (optional dev/build dependency for native Node-API compilation).

## Build & Desktop Packaging Tooling

- **Electron** (when installed via `npm run electron:setup`) — MIT License
- **esbuild** — MIT License
- **TypeScript** — Apache License 2.0
