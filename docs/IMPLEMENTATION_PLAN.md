# CocoLand: Lake Crossing — Implementation Plan

## Milestone 1: Project Scaffolding & Dependencies
- Initialize `package.json` with TypeScript, Vite, Three.js, `ws`, `tsx`, and Vitest.
- Configure `tsconfig.json`, `vite.config.ts`, and npm scripts (`dev`, `dev:server`, `dev:client`, `build`, `start`, `test`).

## Milestone 2: Shared Simulation, Maps & Mode Rules (`shared/`)
- Define protocol types, player states, slab types (`solid`, `moving`, `sinking`, `checkpoint`), monster states, and game modes (`race_survival`, `respawn_rush`, `last_survivor`, `coop`).
- Implement 3 handcrafted preset courses (`Emerald Lagoon`, `Sunken Ruins`, `Monster Rapids`) plus a deterministic seeded procedural course generator that guarantees every consecutive slab gap is within safe jump distance.
- Implement fixed-timestep 3D physics (`move`, `sprint`, `jump` with coyote time + buffering, platform velocity carry, soft player collision, shove impulse, water-level monster trigger, and all 4 mode win/loss evaluators).
- Write unit tests in `tests/` verifying reachability, slab sinking timers, water-catch immediacy, shove knockback, and mode outcomes.

## Milestone 3: Realistic 3D Rendering & Audio (`client/engine/`, `client/audio/`)
- Build `TextureFactory` for realistic procedural PBR textures (wet mossy stone, weathered plank wood, sand, monster scales).
- Build `WaterSystem` with a custom GLSL animated lake shader (wave motion, depth absorption, Fresnel sky reflection, sun glint, expanding splash rings).
- Build `WorldRenderer` with tropical shores, instanced palm trees & rocks, dynamic sinking/moving slabs, directional sun + hemisphere light + atmospheric fog.
- Build `AvatarMesh` (articulated 3D explorer with run/idle/jump/shove/caught animations) and `MonsterSystem` (3D armored lake monsters with visible patrolling dorsal fins/eyes, splash surge, and jaw-chomp capture animation).
- Build `CameraController` supporting seamless `V` toggling between First-Person and Third-Person Pointer-Lock views.
- Build `SoundEngine` (Web Audio procedural SFX for footsteps, jumps, splashes, monster roars/chomps, shoves, checkpoints, victory).

## Milestone 4: AI Bots, Online Server & UI (`server/`, `client/game/`, `client/ui/`)
- Implement `BotAI` capable of traversing static, moving, and sinking slabs and competing in all 4 modes.
- Implement `LocalSession` for offline play (1 human vs 1–7 AI Bots).
- Implement Node.js `RoomManager` & `Room` authoritative WebSocket server supporting Private Room Codes, Quick Play public matchmaking, host lobby settings, and AI bot backfill.
- Implement `OnlineSession` with client prediction and smooth remote entity interpolation.
- Build sleek glassmorphic UI (`UIManager`): Main Menu, Offline Setup, Online Room/Quick-Play Lobby, in-game HUD (mode status, progress bar, shove cooldown, camera indicator, alive count, `Tab` scoreboard, catch/victory banners, quality settings).

## Milestone 5: Verification
- Run `vitest` unit suite and TypeScript typecheck/production build.
- Start the full server + client, test live WebSocket multiplayer handshake and gameplay flows, and verify rendering, controls, camera switching, water monster capture, and UI in a headless/live browser check.
