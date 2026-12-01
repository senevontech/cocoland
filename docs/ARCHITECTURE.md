# CocoLand: Lake Crossing — Technical Architecture

## 1. Technology Stack

| Layer | Choice | Rationale |
| :--- | :--- | :--- |
| **Language** | TypeScript (ES2022) | Shared simulation types and deterministic math across client & server |
| **3D Engine** | Three.js | Full control over custom PBR materials, shaders, instancing, shadows, and dual 1st/3rd person cameras |
| **Client Build** | Vite | Instant HMR dev server, clean TypeScript bundling, tree-shaken production build |
| **Online Server** | Node.js + `ws` (WebSockets) | Low-latency authoritative game loop (~20–30 Hz snapshots), room management, zero heavy framework overhead |
| **Audio** | Web Audio API | Procedural real-time sound synthesis with zero external audio fetch latency |
| **Testing** | Vitest | Fast unit and integration tests for shared physics, slab logic, map generation, and win conditions |

---

## 2. Repository Structure

```text
cocoland/
├── docs/
│   ├── GDD.md                  # Game design specification
│   ├── ARCHITECTURE.md         # System design, netcode & performance guide
│   └── IMPLEMENTATION_PLAN.md  # Milestone plan & verification checklist
├── shared/
│   ├── types.ts                # Protocol messages, GameMode, MapId, PlayerState, SlabState
│   ├── maps.ts                 # Preset maps + seeded procedural course generator
│   └── simulation.ts           # Deterministic slab motion, physics step, collision, water catch, mode rules
├── server/
│   ├── index.ts                # HTTP static + WebSocket server entrypoint
│   ├── Room.ts                 # Authoritative match loop, AI bot simulation, mode state machine
│   └── RoomManager.ts          # Private room codes, Quick Play matchmaking, cleanup
├── client/
│   ├── index.html              # Entry HTML & styling root
│   ├── main.ts                 # App bootstrap & mode routing
│   ├── audio/
│   │   └── SoundEngine.ts      # Procedural Web Audio synthesizer
│   ├── engine/
│   │   ├── TextureFactory.ts   # Procedural PBR diffuse/bump/roughness textures
│   │   ├── WaterSystem.ts      # Custom GLSL animated realistic lake shader + splash ripples
│   │   ├── WorldRenderer.ts    # Shores, instanced palms/rocks, dynamic slabs, lighting & fog
│   │   ├── AvatarMesh.ts       # Articulated 3D character mesh with procedural animations
│   │   ├── MonsterSystem.ts    # Detailed 3D lake monsters + patrol & surge-chomp animations
│   │   ├── ParticleSystem.ts   # Pooled 3D water droplets & dust particles
│   │   └── CameraController.ts # Switchable 1st-person & 3rd-person pointer-lock camera
│   ├── game/
│   │   ├── BotAI.ts            # Local/shared bot steering & jump decision controller
│   │   ├── LocalSession.ts     # Offline 1-player vs AI Bots loop
│   │   └── OnlineSession.ts    # WebSocket client with prediction & remote interpolation
│   └── ui/
│       └── UIManager.ts        # Main menu, lobby, HUD, scoreboard, mode/map selector, controls overlay
├── tests/
│   ├── simulation.test.ts      # Physics, slab standing/sinking, water trigger, shove tests
│   └── maps.test.ts            # Map reachability & procedural seed determinism tests
└── package.json
```

---

## 3. Shared Authoritative Simulation (`shared/simulation.ts`)

Running identical physics and slab-motion code on both client and server guarantees:
1. **Offline matches** need zero server round-trip and share exact rules with online matches.
2. **Online matches** support smooth **client-side prediction** for the local player while the Node.js server stays authoritative over water catches, shoves, sinking timers, and win conditions.

### Fixed Timestep
- Physics ticks at `60 Hz` (`dt = 1 / 60` s) locally and on the server (server runs fixed accumulator ticks).
- **Platform Carry**: When a player stands on a moving raft slab, the slab's delta displacement `(dx, dy, dz)` for that tick is applied directly to the player before horizontal input, preventing slipping.
- **Slab Collision**: Axis-aligned / oriented box top-surface + cylinder/box side clamping with step-up tolerance (`0.22 m`) so landing on slab edges feels fair and crisp.
- **Water Trigger**: Water plane is at `y = 0`. If `!player.grounded && player.y <= 0.05` (and player is not inside Start/Finish shore bounds), `triggerMonsterCatch(player)` fires immediately.

---

## 4. Networking Protocol (WebSockets)

### Client → Server Messages
- `create_room`: `{ name, avatarColor, isPublic, mode, mapId, botCount, botDifficulty }`
- `join_room`: `{ code, name, avatarColor }`
- `quick_play`: `{ name, avatarColor }`
- `update_lobby`: `{ mode, mapId, botCount, botDifficulty }` (host only)
- `start_match`: `{}` (host only)
- `input`: `{ seq, moveX, moveZ, yaw, jump, sprint, shove }` (sent at 30–60 Hz when active)
- `leave_room`: `{}`

### Server → Client Messages
- `room_joined`: `{ roomId, code, playerId, isHost, lobbyState }`
- `lobby_update`: `{ players, mode, mapId, botCount, botDifficulty, isPublic }`
- `match_start`: `{ seed, mapData, mode, startTime, players }`
- `snapshot`: `{ tick, serverTime, phase, timeLeft, wave, players[], slabs[], monsters[], events[] }` (broadcast at 20 Hz)
- `match_end`: `{ winnerId, rankings[], reason }`
- `error`: `{ message }`

### Bandwidth & Smoothness
- Remote players and monsters are interpolated with a `100 ms` render buffer (`lerp` position, `slerp`/shortest-angle `yaw`).
- Local player predicts movement immediately on input and gently reconciles against authoritative server snapshots when divergence exceeds `0.25 m` (or immediately snaps on shove/catch/respawn events).

---

## 5. Performance & Realism Engineering

To achieve realistic 3D visuals at steady 60 FPS even on modest laptops:
1. **Texture Synthesis Once at Boot**: Procedural PBR textures (`diffuse`, `bumpMap`, `roughnessMap`) are generated onto offscreen `<canvas>` elements once and cached in `TextureFactory`.
2. **Instanced Environment Details**: Surrounding palm trunks, fronds, coastal boulders, and reeds use `THREE.InstancedMesh` (1 draw call per mesh type).
3. **Custom Lightweight Water Shader**: Single subdivided water plane (`96x96` segments) using a custom GLSL `ShaderMaterial` / `onBeforeCompile` vertex + fragment shader for animated wave normals, Fresnel sky gradient, sunlight specular highlights, and dynamic shore/splash rings — far cheaper than multi-pass planar reflection render targets.
4. **Shadow Map Discipline**: One `DirectionalLight` with `2048x2048` shadow map (`PCFSoftShadowMap`), tightly bounded shadow camera centered around the lake course.
5. **Pooled Particles**: Pre-allocated instanced or sprite particle pool (max 180 active droplets) for water splashes and monster lunges — zero per-frame GC allocations.
6. **Pixel Ratio Cap**: `renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))` and automatic quality toggle (`High` / `Balanced`).
