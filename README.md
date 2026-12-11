<div align="center">

# 🎹 Noteloo

### **Turn MIDI & Live Piano Performances into Cinema-Grade 4K Music Videos — Directly in Your Browser.**

[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![Three.js](https://img.shields.io/badge/Three.js-WebGL_2.0-000000?style=flat-square&logo=threedotjs&logoColor=white)](https://threejs.org/)
[![WebCodecs](https://img.shields.io/badge/Export-WebCodecs_4K%2F120fps-8B5CF6?style=flat-square)](https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API)
[![Fastify](https://img.shields.io/badge/API-Fastify_5-000000?style=flat-square&logo=fastify&logoColor=white)](https://fastify.dev/)
[![pnpm](https://img.shields.io/badge/Monorepo-pnpm_Workspaces-F69220?style=flat-square&logo=pnpm&logoColor=white)](https://pnpm.io/)

**Zero Desktop Installs · Zero Watermarks · Deterministic Frame-by-Frame MP4/WebM Export · Live Web MIDI Studio**

[For Creators & Pianists](#-for-users--creators) · [Market Comparison](#-market-landscape--how-noteloo-wins) · [Architecture](#-architecture--monorepo-map) · [Quick Start](#-quick-start-local-first) · [For Contributors](#-for-contributors) · [For Sponsors & Investors](#-for-funding-givers--investors)

</div>

---

## 🎯 What Is Noteloo?

**Noteloo** (`app.noteloo.com`) is a full-stack, browser-based **3D & 2D piano visualization and music video creation studio**.

Whether you are a YouTube pianist publishing 4K concert visualizations, a music educator creating clean 61/88-key tutorials, a TikTok/Reels creator shipping vertical `9:16` hooks, or a live streamer connecting a physical MIDI keyboard—Noteloo replaces a fragmented stack of desktop DAWs, game engines, screen recorders, and video editors with **one unified web studio**.

Drop a `.mid` file (or plug in a USB MIDI keyboard), customize a photorealistic 3D stage with reactive shaders and particle physics, animate cameras on a keyframed timeline, and export a **frame-accurate, watermark-free MP4 or WebM video up to 4K at 120 FPS**—entirely inside the browser.

---

## 🔥 The Problem We Solve

Creating professional piano visualization videos today is broken for both hobbyists and full-time creators:

1. **Fragmented, Multi-App Pipelines:** Creators bounce between a MIDI editor, a 3D visualizer, OBS screen capture, and Premiere/After Effects just to publish a single 3-minute cover.
2. **Paywalls, Watermarks & Recurring Subscriptions:** Leading mobile/desktop visualizers lock clean 4K exports and multi-track effects behind recurring monthly fees or stamp watermarks on free exports.
3. **Heavy Desktop & GPU Lock-In:** Game-engine visualizers (e.g., Unreal-based tools) demand high-end Windows gaming PCs, multi-gigabyte installs, and steep node-graph learning curves.
4. **Dropped Frames from Real-Time Screen Recording:** Existing web visualizers rely on `MediaRecorder` screen capture. When a dense Rachmaninoff or Chopin passage causes a browser frame spike, the exported video permanently stutters and drifts out of audio sync.
5. **No True Studio Timeline:** Most visualizers offer static presets without a nonlinear timeline, camera keyframes, hand/track color splitting, or live MIDI-to-project recording.

---

## 📊 Market Landscape & How Noteloo Wins

| Capability                              |     Synthesia      |        SeeMusic        |      Keysight      |  Embers / Desktop OSS   |  Basic Web Visualizers   |                    **Noteloo**                    |
| :-------------------------------------- | :----------------: | :--------------------: | :----------------: | :---------------------: | :----------------------: | :-----------------------------------------------: |
| **Runs 100% in Browser (Zero Install)** | ❌ Desktop/Tablet  | ❌ App Store / Desktop | ❌ Windows / Steam |    ❌ Desktop Binary    |            ✅            |              ✅ **Full Web Studio**               |
| **Pricing & Watermark**                 | Paid Unlock (~$39) |   Watermark / ~$9/mo   | Paid Steam License |  Free / Indie Desktop   |      Often Limited       |     ✅ **Open Architecture · No Watermarks**      |
| **3D Stage, Lighting & Shaders**        |     ❌ Flat 2D     |   ⚠️ Preset Effects    |  ✅ Unreal Engine  | ⚠️ Basic Glow/Particles |      ❌ Flat Canvas      |     ✅ **Three.js PBR + Custom GLSL Shaders**     |
| **Deterministic 4K / 120fps Export**    |         ❌         |  ⚠️ Subscription Gate  | ❌ Screen Capture  |    ⚠️ FFmpeg / Local    | ❌ Laggy `MediaRecorder` |  ✅ **WebCodecs Frame-Stepping + Offline Audio**  |
| **16:9, 9:16 & 1:1 Social Formats**     |         ❌         |      ✅ Paid Tier      |   ⚠️ Manual Crop   |        ⚠️ Manual        |         ⚠️ Basic         |      ✅ **Native Templates & Safe Framing**       |
| **Nonlinear Keyframe Timeline**         |         ❌         |           ❌           |         ❌         |           ❌            |            ❌            |       ✅ **Multi-Track + Eased Keyframes**        |
| **Live Web MIDI + Recording**           |  ✅ Practice Only  |       ⚠️ Limited       |  ✅ Live Overlay   |           ❌            |     ⚠️ Playback Only     |   ✅ **Live Mode + Record Directly to Project**   |
| **Cloud Sync + Local-First Mode**       |         ❌         |     ⚠️ Proprietary     |         ❌         |           ❌            |            ❌            | ✅ **Postgres/R2 Cloud + Zero-Config Local JSON** |

---

## ✨ For Users & Creators

### 1. Cinematic 3D & 2D Visual Engine

- **4 Piano Models:** `concert-grand`, `studio-upright`, `glass-futuristic`, and `minimal-matte`—with customizable body/key colors, PBR `roughness`, `metalness`, `reflectivity`, key travel depth, dynamic key-press glow, and optional key labels.
- **Flexible Layouts:** Full 3D perspective/orthographic stages plus dedicated crisp **2D 88-key (`A0–C8`) and 61-key (`C2–C7`)** modes.
- **4 Falling Note Geometries:** `rounded-bar`, `beveled-prism`, `neon-ribbon`, and `crystal-shard` rendered via custom GLSL shaders with velocity-reactive opacity/width, beat grids, and 5 color modes (`hand`, `track`, `pitch-gradient`, `aurora`, `solid`).
- **10 Reactive Visual Effects:** `neon-trails`, `aurora-particles`, `galaxy-particles`, `fire`, `lightning`, `crystal-glass`, `water-ripples`, `energy-waves`, `dust-sparkles`, and `musical-light-pulses`—each customizable by intensity, speed, dual colors, particle density, direction (`up`, `down`, `radial`, `swirl`), and velocity sensitivity.
- **7 Stage Environments & 5 Camera Angles:** Switch between `aurora`, `cosmic`, `geometric`, `atmospheric`, `minimal-dark`, `custom-color`, and `custom-image` backgrounds with `hero-angled`, `top-down`, `cinematic-low`, `player-pov`, and `side-sweep` cameras (plus auto-orbit).

### 2. Deterministic Frame-by-Frame Video Exporter

Unlike screen recorders that drop frames during heavy particle bursts, Noteloo's `@noteloo/render-engine` uses **WebCodecs (`VideoEncoder` / `AudioEncoder`) + Mediabunny + `OffscreenCanvas`**:

- Steps deterministically through every exact timestamp (`30`, `60`, or `120` FPS) and pre-warms particles before frame `0`.
- Synthesizes a phase-accurate **48 kHz studio audio track** offline (`renderMidiToAudioBuffer`) with sustain-pedal resolution.
- Outputs broadcast-ready **MP4 (`avc` + `aac`)** or **WebM (`vp9` + `opus`)** across **16:9** (YouTube), **9:16** (Shorts/Reels/TikTok), and **1:1** (Instagram/Square) at **720p, 1080p, 1440p, or 4K**.

### 3. Live Hardware MIDI & Instant Recording (`/live`)

- Plug in any USB/MIDI piano or controller in Chrome/Edge via the **Web MIDI API**.
- Calibrate MIDI latency offset, use sustain pedals (`CC64`), or play immediately with the built-in **QWERTY keyboard & on-screen piano fallback**.
- Hit **Record** during a live performance to capture every note and sustain event directly into a ready-to-edit Studio project.

### 4. Nonlinear Timeline, Audio Synth & Creator Hub

- **Multi-Track Timeline & Keyframes:** Animate camera positions, targets, and scene properties over time with `linear`, `ease-in`, `ease-out`, and `ease-in-out` curves, loop regions, track mute/solo/visibility, and full undo/redo.
- **Built-In Tone.js Audio Engine:** Choose from `concert-grand`, `electric-rhodes`, `aurora-synth`, and `soft-felt` presets with 3-band EQ, studio reverb, and `0.25x–2.0x` variable practice/preview speed.
- **Templates, Effects Library & Marketplace:** Start fast with aspect-ratio templates (`/templates`), browse built-in demo MIDI compositions, and save or discover community presets (`/marketplace`, `/effects`).

---

## 🏛 Architecture & Monorepo Map

Noteloo is architected as a clean, strongly-typed **pnpm monorepo** separating pure deterministic simulation/rendering engines from React UI and Fastify cloud APIs:

```mermaid
flowchart LR
    subgraph Client["apps/web (React 19 + Vite + Tailwind)"]
        Studio["Studio Editor & Timeline"]
        Live["Live Web MIDI Mode"]
        Hub["Dashboard · Templates · Marketplace"]
    end

    subgraph Engines["packages/* (Shared Core Engines)"]
        MIDI["@noteloo/midi-engine\n(SMF Parser, Binary Search Index, Web MIDI)"]
        Visual["@noteloo/visual-engine\n(Three.js Renderer, GLSL Shaders)"]
        FX["@noteloo/effects-engine\n(Zero-Alloc Particle Pool)"]
        Audio["@noteloo/audio-engine\n(Tone.js Real-Time & Offline Synth)"]
        Editor["@noteloo/editor-core\n(Zustand Store, Keyframes, Undo/Redo)"]
        Render["@noteloo/render-engine\n(WebCodecs + Mediabunny Exporter)"]
        Shared["@noteloo/shared\n(Zod Schemas, Catalogs, Tokens)"]
        UI["@noteloo/ui\n(Radix/Tailwind Design System)"]
    end

    subgraph Backend["apps/api & infrastructure/*"]
        API["apps/api (Fastify 5 + Zod + Sentry)"]
        DB["infrastructure/database\n(PostgreSQL + Drizzle ORM / Local JSON Fallback)"]
        Storage["infrastructure/storage\n(Cloudflare R2 / Local Asset Fallback)"]
    end

    Studio --> Editor & Visual & Audio & Render
    Live --> MIDI & Visual & Audio
    Visual --> FX & MIDI & Shared
    Render --> Visual & Audio & Editor
    Client <-->|REST JSON| API
    API --> DB & Storage
```

### Workspace Packages

| Path                                                     | Package                   | Responsibility                                                                                                                           |
| :------------------------------------------------------- | :------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------- |
| [`apps/web`](apps/web)                                   | `@noteloo/web`            | React 19 SPA: Studio, Live MIDI stage, Dashboard, Effects Library, Templates, Marketplace, Settings                                      |
| [`apps/api`](apps/api)                                   | `@noteloo/api`            | Fastify 5 REST API with Helmet, CORS, rate limiting, Clerk/dev auth, Sentry, and Zod validation                                          |
| [`packages/visual-engine`](packages/visual-engine)       | `@noteloo/visual-engine`  | Three.js WebGL 2.0 renderer, 3D/2D piano models, custom GLSL note & aurora shaders, camera/lighting                                      |
| [`packages/effects-engine`](packages/effects-engine)     | `@noteloo/effects-engine` | Zero-allocation `EffectsSimulationPool` (1,800 pooled particles) with deterministic seeding                                              |
| [`packages/midi-engine`](packages/midi-engine)           | `@noteloo/midi-engine`    | Standard MIDI file parser, binary-search note scheduler, 88/61-key layout math, Web MIDI manager                                         |
| [`packages/audio-engine`](packages/audio-engine)         | `@noteloo/audio-engine`   | Audio-clock-synced Tone.js playback engine + offline 48 kHz `AudioBuffer` renderer                                                       |
| [`packages/render-engine`](packages/render-engine)       | `@noteloo/render-engine`  | Deterministic frame-stepping MP4/WebM exporter via WebCodecs & Mediabunny                                                                |
| [`packages/editor-core`](packages/editor-core)           | `@noteloo/editor-core`    | Zustand studio store, undo/redo history, multi-track timeline & keyframe evaluator                                                       |
| [`packages/shared`](packages/shared)                     | `@noteloo/shared`         | Shared Zod schemas, Midnight Aurora design tokens, built-in presets, templates & demo MIDI generator                                     |
| [`packages/ui`](packages/ui)                             | `@noteloo/ui`             | Reusable UI component library and Midnight Aurora theme primitives                                                                       |
| [`infrastructure/database`](infrastructure/database)     | `@noteloo/database`       | Drizzle ORM PostgreSQL schema (`users`, `projects`, `projectAssets`, `visualizerPresets`, `effectPresets`, `exportJobs`, `userSettings`) |
| [`infrastructure/storage`](infrastructure/storage)       | `@noteloo/storage`        | Cloudflare R2 S3-compatible asset storage with automatic local in-memory fallback                                                        |
| [`infrastructure/deployment`](infrastructure/deployment) | —                         | Production `Dockerfile.api`, `Dockerfile.web`, `docker-compose.yml`, and Nginx config                                                    |

---

## ⚡ Quick Start (Local-First)

Noteloo is engineered for **zero-friction local development**. If you leave cloud environment variables (`DATABASE_URL`, `CLERK_*`, `R2_*`) blank, the platform **automatically activates local-first JSON persistence (`.noteloo-local-db.json`) and dev-session auth** so every feature works out of the box.

### Prerequisites

- **Node.js** `>= 22`
- **pnpm** `12+` (or Corepack enabled)
- **Desktop Chrome or Edge** (recommended for hardware Web MIDI & WebCodecs MP4 export)

### 1. Install & Configure

```bash
git clone https://github.com/2PieRadian/noteloo.git
cd noteloo
pnpm install
cp .env.example .env
```

### 2. Run Web Studio + API in Parallel

```bash
pnpm dev
```

- **Web Studio:** `http://localhost:5173`
- **Backend API:** `http://localhost:4000` (health check at `/api/health`)

### 3. Available Scripts

```bash
pnpm build         # Build all workspace packages and apps
pnpm typecheck     # Run TypeScript typechecking across the monorepo
pnpm lint          # Run ESLint across the repository
pnpm test          # Run Vitest unit & API integration tests
pnpm test:e2e      # Run Playwright end-to-end browser tests
pnpm db:generate   # Generate Drizzle ORM migrations (PostgreSQL mode)
pnpm db:migrate    # Apply database migrations (PostgreSQL mode)
pnpm db:seed       # Seed database presets (PostgreSQL mode)
```

### 4. Production Deployment (Docker)

Production container definitions are located in [`infrastructure/deployment/`](infrastructure/deployment):

```bash
docker compose -f infrastructure/deployment/docker-compose.yml up --build -d
```

---

## 🛠 For Contributors

Noteloo is built with clean engine boundaries so you can contribute to **one specialized package** without wading through unrelated UI or backend code.

### High-Impact Areas to Contribute

- 🎨 **Shaders & Visual Effects (`packages/visual-engine`, `packages/effects-engine`):** Author new GLSL falling-note shaders, custom 3D piano geometries, or velocity-reactive particle behaviors inside the zero-allocation simulation pool.
- 🎹 **SoundFonts & Audio Synthesis (`packages/audio-engine`):** Add multi-sampled grand piano SoundFonts, pedal noise modeling, or Web Audio spatialization presets.
- 🎬 **Export & Render Pipeline (`packages/render-engine`):** Expand WebGPU capability detection, batch/background render workers, or additional container/codec profiles.
- 🎼 **MIDI & Notation Intelligence (`packages/midi-engine`):** Improve automatic left/right-hand split heuristics, chord detection overlays, and tempo-map visualization.
- 🧩 **Presets, Templates & UI Polish (`packages/shared`, `apps/web`):** Craft community-ready visualizer presets, social aspect-ratio templates, and timeline editing shortcuts.

### Contribution Standards

1. Keep domain contracts strictly typed in `@noteloo/shared` with **Zod** schemas.
2. Preserve **zero per-frame allocations** in hot rendering loops (`NotelooSceneRenderer`, `queryVisibleNotes`, `EffectsSimulationPool`).
3. Ensure new features pass `pnpm typecheck`, `pnpm lint`, and `pnpm test` before opening a pull request.

---

## 💎 For Funding Givers & Investors

### Why Back Noteloo?

Music visualization sits at the intersection of **music education**, **YouTube/TikTok creator tooling**, and **AI/MIDI music generation**—a massive, underserved niche still dominated by 2010s desktop software and watermarked mobile apps.

### Our Defensible Moat

1. **Browser-Native Deterministic 4K Engine:** By combining **Three.js WebGL 2.0**, **zero-allocation particle pooling**, **offline 48 kHz Tone.js synthesis**, and **WebCodecs frame-stepping**, Noteloo eliminates server-side GPU render bills while delivering desktop-grade 4K/120fps MP4 exports directly on the user's device.
2. **Production SaaS Foundation Ready Day One:** Noteloo is not a weekend prototype—it already ships with **Clerk multi-tenant auth**, **PostgreSQL + Drizzle ORM**, **Cloudflare R2 asset storage**, **Fastify rate-limited APIs**, **Sentry observability**, **Vitest + Playwright test suites**, and **Docker + Nginx** production deployment configs.
3. **Network Effects via Marketplace & Templates:** Creators save, share, and download visualizer presets and effect packs (`/marketplace`), turning single-player video rendering into a community-driven creative ecosystem.

### Where Funding Accelerates Growth

- **Sampled Concert Piano SoundFonts & Cloud Rendering Fallback:** Licensing/integrating multi-velocity sampled grand piano libraries and optional cloud-worker rendering for mobile/low-power devices.
- **WebGPU Next-Gen Raytraced Reflections & Post-Processing:** Upgrading the `@noteloo/visual-engine` pipeline to WebGPU compute shaders for real-time cinema bloom and reflections.
- **Creator Marketplace & Monetization:** Enabling creators to publish, remix, and monetize custom 3D stages, shaders, and MIDI performance packs.

---

<div align="center">

**Built with precision for pianists, visual artists, and engineers.**  
_Drop a `.mid`. Shape the light. Export in 4K._

</div>
