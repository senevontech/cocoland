# CocoLand: Lake Crossing — Technical Architecture

## 1. Technology Stack

| Layer | Choice | Rationale |
| :--- | :--- | :--- |
| **Language** | TypeScript (ES2022) | Shared simulation types and deterministic math for offline play and the online host |
| **3D Engine** | Three.js | Full control over custom PBR materials, shaders, instancing, shadows, and dual 1st/3rd person cameras |
| **Client Build** | Vite | Instant HMR dev server, clean TypeScript bundling, tree-shaken production build |
| **Online** | Supabase Realtime (Senevon's project) | No game server: the host's browser runs the authoritative loop; presence + broadcast carry rooms, matchmaking and 10 Hz snapshots. The site stays a static Render deploy |
| **Accounts** | Senevon (games.senevon.in) | Shared Supabase accounts; "Sign in with Senevon" hands back a one-time code |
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
│   ├── types.ts                # GameMode, MapId, PlayerState, SlabState, LobbyState
│   ├── maps.ts                 # Preset maps + seeded procedural course generator
│   ├── simulation.ts           # Deterministic slab motion, physics step, collision, water catch, mode rules
│   ├── netcode.ts              # Online wire format: packed snapshots, input quantising, room messages
│   └── matchmaking.ts          # Who hosts / joins in the public queue (pure, unit-tested)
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
│   │   ├── LocalSession.ts     # Offline 1-player vs AI Bots loop
│   │   └── OnlineSession.ts    # Online match: host simulates + broadcasts, guests send input + render
│   ├── net/
│   │   ├── supabase.ts         # Lazy Supabase client (Senevon project) + config
│   │   ├── account.ts          # "Sign in with Senevon" one-time-code hand-off, session, profile name
│   │   ├── RoomChannel.ts      # One room: presence, host broadcast, per-guest input channels
│   │   └── Matchmaker.ts       # Public queue presence ("cocoland-mm")
│   └── ui/
│       └── UIManager.ts        # Main menu, lobby, HUD, scoreboard, mode/map selector, controls overlay
├── tests/
│   ├── simulation.test.ts      # Physics, slab standing/sinking, water trigger, shove tests
│   ├── maps.test.ts            # Map reachability & procedural seed determinism tests
│   └── online.test.ts          # Snapshot round-trip, input quantising, matchmaking decisions
└── package.json
```

---

## 3. Shared Authoritative Simulation (`shared/simulation.ts`)

The same simulation runs offline and, online, in the host's browser:
1. **Offline matches** need no network and share exact rules with online matches.
2. **Online matches**: the host is authoritative over water catches, shoves, sinking timers and win conditions; guests send input and render snapshots.

### Fixed Timestep
- Physics ticks at `60 Hz` (`dt = 1 / 60` s) with a fixed accumulator, offline and on the online host.
- **Platform Carry**: When a player stands on a moving raft slab, the slab's delta displacement `(dx, dy, dz)` for that tick is applied directly to the player before horizontal input, preventing slipping.
- **Slab Collision**: Axis-aligned / oriented box top-surface + cylinder/box side clamping with step-up tolerance (`0.22 m`) so landing on slab edges feels fair and crisp.
- **Water Trigger**: Water plane is at `y = 0`. If `!player.grounded && player.y <= 0.05` (and player is not inside Start/Finish shore bounds), `triggerMonsterCatch(player)` fires immediately.

---

## 4. Online Play (Supabase Realtime)

There is no game server. The site is static; Senevon's Supabase project provides accounts and Realtime.

### Three ways to play
- **Offline**: `LocalSession`, bots only.
- **Online multiplayer**: players searching sit in presence channel `cocoland-mm`. Every client runs `decideMatch()` (shared/matchmaking.ts) on the same list: the longest searcher opens a public room, everyone else joins the oldest open room. The host waits up to **30 s** (countdown on screen), starts at once if 8 join, and fills empty seats with bots up to 6 racers. Mode and course rotate.
- **Room**: a private room with a 4-character code; the host picks settings in the lobby and starts.

### Channels
- `cocoland:<CODE>`: presence (seats; host's presence carries settings) + broadcast `m` from the host: `start` (map id + seed, players, monsters), `snap` (10 Hz), `end` (rankings).
- `cocoland:<CODE>:in:<clientId>`: one guest's input, read only by the host (so guests don't receive each other's input).

### Bandwidth
- Snapshots are positional arrays of only the fields that change, numbers rounded to 3 decimals, and only slabs that moved (`shared/netcode.ts`); 8 players ≈ 4–8 KB.
- Guests send input on change (max 12 Hz) with a 400 ms keepalive; jump / shove / harpoon edges go at once and the host latches them until a tick consumes them.
- Realtime bills per message: a full 8-human match is ~150 messages/s. Check the Supabase plan's limits if public matches get busy.

### Accounts
Online play needs a Senevon account. "Sign in with Senevon" opens `games.senevon.in/connect/cocoland`, which signs in (or up) there and returns with `#senevon_code=…`; `client/net/account.ts` swaps it for a session through Senevon's `game-signin` Edge Function. Senevon side (that repo): `signIn: true` on the cocoland catalog entry, `'cocoland'` in `_game_signin_allowed`, and this site's origin in `GAME_SIGNIN_ORIGINS`.

### Smoothness
- Guests extrapolate players between snapshots. The host plays with no delay; guests see their own runner after a round trip (Realtime relay ≈ 50–100 ms).

---

## 5. Performance & Realism Engineering

To achieve realistic 3D visuals at steady 60 FPS even on modest laptops:
1. **Texture Synthesis Once at Boot**: Procedural PBR textures (`diffuse`, `bumpMap`, `roughnessMap`) are generated onto offscreen `<canvas>` elements once and cached in `TextureFactory`.
2. **Instanced Environment Details**: Surrounding palm trunks, fronds, coastal boulders, and reeds use `THREE.InstancedMesh` (1 draw call per mesh type).
3. **Custom Lightweight Water Shader**: Single subdivided water plane (`96x96` segments) using a custom GLSL `ShaderMaterial` / `onBeforeCompile` vertex + fragment shader for animated wave normals, Fresnel sky gradient, sunlight specular highlights, and dynamic shore/splash rings — far cheaper than multi-pass planar reflection render targets.
4. **Shadow Map Discipline**: One `DirectionalLight` with `2048x2048` shadow map (`PCFSoftShadowMap`), tightly bounded shadow camera centered around the lake course.
5. **Pooled Particles**: Pre-allocated instanced or sprite particle pool (max 180 active droplets) for water splashes and monster lunges — zero per-frame GC allocations.
6. **Pixel Ratio Cap**: `renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))` and automatic quality toggle (`High` / `Balanced`).

---

## 6. Hunting & Progression

- **Weapons** (`shared/weapons.ts`): harpoon, spear gun, bait, shotgun, flare gun, assault gun. One per player, chosen in the menu, unlocked by level. Weapons only hit creatures. The simulation (`processWeapons`) handles single / cone / area / throw patterns.
- **Hunting**: lake creatures (fish shoals, +5), tall men / grinners (stun; 7 damage inside 8 s = takedown, +100), the legendary beast (surfaces once per match, 30 HP, +300 to the final hit), the leviathan (each hit stalls it; 60 damage drives it off, +150 final hit, +40 to everyone who helped).
- **Feel**: close calls (jump a wave, escape a giant, dodge a slam: +5, slow motion offline), combo streaks (milestones pay bounty), R = instant retry offline.
- **Progress** (`client/progress/`): XP and levels, lifetime stats, personal bests and medals per course and mode, relic codex, three weekly challenges (same for everyone, rotate on Mondays), personal-best ghost (this device), Daily Lake (same seed for everyone each day, leaderboard).
- **Storage**: this device (localStorage), synced to the Senevon account when signed in (`client/progress/cloud.ts`, tables in 7games `supabase/cocoland.sql`). Two copies are merged so nothing is lost: highest XP and stats, fastest times, best medals, every codex entry.
