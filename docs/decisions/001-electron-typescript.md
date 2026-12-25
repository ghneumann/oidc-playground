# ADR 001: Electron + TypeScript End-to-End Desktop Stack

- **Status**: Accepted
- **Date**: 2026-12-25

## Context

We need a lightweight desktop OAuth 2.0 / OIDC client playground that avoids browser CORS restrictions, captures raw wire-level HTTP traces, supports per-server self-signed TLS certs for local IdPs, binds a loopback callback listener (`http://127.0.0.1:<port>/callback`), and is easy to launch and maintain on Linux (with Node.js 22 already available).

## Decision

- Use **Electron** with **TypeScript end-to-end** (`electron-vite` + `electron-builder` + React + Vite + Tailwind CSS).
- Handle interactive login via the **system browser + loopback callback listener**, paired with a **"Run & Copy URL"** option for incognito/private browser sessions.
- Keep all protocol logic (`oauth-core`), callback handling (`callback-server`), and persistence (`storage`) strictly **Electron-free and React-free** so they can be tested and reused independently (e.g. from a CLI).
- Enforce Electron security defaults: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, strict CSP, and a typed `contextBridge` API (`window.oidcApi`).

## Alternatives Considered

- **Tauri v2 (Rust + React)**: Smaller binary and lower RAM, but requires installing Rust + WebKitGTK dev libs and splitting development across two languages.
- **Wails (Go + React)**: Smaller binary, but requires installing Go + WebKitGTK dev libs and has a smaller desktop plugin ecosystem.
- **Local Node daemon + app-mode browser window**: Tiny footprint, but depends on a Chromium installation and offers weaker native desktop integration and OS keychain access.

## Consequences

- Single language (TypeScript) across core, main, preload, renderer, and tests.
- First-class `jose` support for JWT/JWK cryptographic operations.
- Larger distributed binary (~100–150 MB) than Tauri/Wails, accepted for developer velocity and zero extra toolchain prerequisites.
