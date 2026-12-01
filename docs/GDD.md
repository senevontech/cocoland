# CocoLand: Lake Crossing — Game Design Document (GDD)

## 1. High Concept
**CocoLand: Lake Crossing** is a realistic 3D browser multiplayer action-platformer built with Three.js and WebSockets. Players must cross a perilous, monster-infested tropical lake by leaping between safe stone and timber slabs to reach the far shore. Stepping or falling off a slab into the water **immediately summons the patrolling lake monsters**, triggering a dramatic surge and capture sequence with no swimming escape.

Players can seamlessly toggle between **First-Person** and **Third-Person** 3D perspectives at any time, compete against **AI Bots offline**, or join **Online Multiplayer** rooms (private room codes or Quick Play public lobbies, up to 8 players with optional AI bots).

---

## 2. Controls & Camera

| Input | Action |
| :--- | :--- |
| `W A S D` / Arrow Keys | Move relative to camera facing direction |
| Mouse (Pointer Lock) | Look / steer camera |
| `Space` | Jump (with brief coyote-time and jump-buffer polish) |
| `Shift` | Sprint (faster slab run & slightly longer jump momentum) |
| `E` or `Left Click` | Shove / Push nearby rival (competitive modes, 3.5s cooldown) |
| `V` | Toggle **1st-Person** ↔ **3rd-Person** camera smoothly |
| `Tab` | Hold to view live scoreboard & player statuses |
| `Esc` | Release pointer lock / open pause menu |

### Touch Controls (phones & tablets — auto-detected)
| Input | Action |
| :--- | :--- |
| Left half of screen | Floating analog joystick (push to the rim to auto-sprint) |
| Right half of screen | Drag to look / steer camera |
| `JUMP` / `SHOVE` / `SPRINT` buttons | Jump, shove (cooldown fill), sprint toggle |
| `CAM` / `SCORES` / `NEXT ▶` | 1st/3rd person, hold for standings, cycle spectator |

Touch devices default to Balanced graphics, enter fullscreen/landscape on match start, and get haptic feedback on strikes and catches.

### Switchable 1st/3rd Person Camera
- **First-Person**: Eye-level camera at the avatar's head; hides the local player's head mesh so the view is unobstructed while keeping feet/hands/shove animation visible when looking down. Ideal for precision slab landing.
- **Third-Person**: Smooth spring-arm follow camera behind and slightly above the avatar with terrain/shoreline clamping so the camera never clips underwater or inside shores. Ideal for spatial awareness against rivals and shoves.

---

## 3. Game Modes

All four modes are selectable in both **Offline (vs AI Bots)** and **Online Multiplayer** lobbies:

1. **Race & Survival**
   - **Goal**: Be the first to cross the lake and reach the Finish Shore.
   - **Hazard Rule**: Touching the water summons a lake monster and eliminates you for the round (spectator camera activates).
   - **Win Condition**: First player to touch the Finish Shore wins; if all players are caught, the player who reached the furthest progress wins.

2. **Respawn Rush**
   - **Goal**: Cross the lake in the fastest time.
   - **Hazard Rule**: Touching water triggers the monster catch animation (~0.6s), followed by a brief 2.0s respawn timer back at the Start Shore or your last reached **Checkpoint Island**.
   - **Win Condition**: Podium finish (1st / 2nd / 3rd) or match timer expiration ranked by completion / distance.

3. **Last Survivor**
   - **Goal**: Outlast every other contestant on the lake.
   - **Hazard Rule**: Slabs gradually destabilize and sink over escalating survival waves while monsters patrol faster. Touching water permanently eliminates you.
   - **Win Condition**: Last player standing on safe slabs wins (or tie-break by survival time).

4. **Co-op Crossing**
   - **Goal**: Work together to get as many teammates as possible safely onto the Finish Shore before the timer expires.
   - **Interaction Rule**: Competitive shoving is disabled; players can safely share tight slabs. Reaching a Checkpoint Island revives any waiting caught teammates at that checkpoint!
   - **Win Condition**: Team victory if at least half (or configured threshold) of the squad reaches the Finish Shore, graded by total survivors and time.

---

## 4. Safe Slabs & Lake Courses

### Slab Types
- **Shorelines (Start & Finish)**: Sandy/rocky tropical embankments with palm trees, wooden piers, and clear Finish banner arches.
- **Solid Stone Slabs**: Stable mossy granite slabs of varying sizes and elevations.
- **Moving Driftwood Rafts**: Timber/log slabs gliding along predictable sinusoidal paths across wide water channels (imparting platform velocity to standing players).
- **Sinking / Tilting Slabs**: Cracked weathered slabs that tremble, tilt, and sink beneath the surface 1.4s after a player lands on them, then resurface 3.0s later.
- **Tide Stones**: Algae-slick columns that bob up and down and periodically dip *below the waterline*. Their rune band glows teal when safe and flashes red while diving.
- **Checkpoint Islands**: Larger mid-lake rocky sandbars with a lantern/totem that activates when stepped on (used in Respawn Rush and Co-op Crossing). Every course has **5**.
- **Ice (Frostbite Fjord)**: Glassy floes and blocks with almost no grip (ground accel 1.9 vs 16). Momentum carries you; thin ice cracks in 0.6s instead of 0.95s.
- **Lava Vents (Magma Caldera)**: Basalt slabs on a deterministic cycle: idle → 1.4s bubbling glow → 0.55s eruption that launches anyone on top skyward (14.5 m/s) and outward. Ride it for a huge leap, or get thrown into the lava.
- **Pool Tiles & Floats (The Poolrooms)**: Wet tile gives reduced grip (6.5). Cracked beige tiles sink; inflatable floats drift.

### Course Structure (square archipelagos)

**Layout**
- Every lake is a **200m x 200m square**.
- The start shore runs along the whole south edge and the finish shore along the whole north edge.
- **Six independent routes** wander north across the square (`buildArchipelago` in `shared/maps.ts`). Route character alternates between three types:
  - steady;
  - harder but more direct;
  - gentler but winding.
- Rows have an optional side stone, so routes branch and players can switch where routes pass close.

**Difficulty and checkpoints**
- Each route ramps through six difficulty acts. It has its own checkpoint island at every act boundary: 5 per route, 30 per map.
- The main stone in every row is never a tide stone or vent, so every route is always crossable. Tests check every route individually (no gap over 5m).

**Monsters**
- About one monster per 6–7.5 lake slabs.
- Each monster's home is beside an evenly spaced slab, so they haunt the routes.

**Visibility and performance**
- Every theme uses heavy fog: near 5–10m, far 52–80m.
- A horizon haze band hides the far shore, so the finish is never visible from the start.
- The camera far plane sits just past the fog.
- The water mesh is a camera-following tile.
- Slabs and monsters are culled by distance.
- Static scenery is batched in 48m chunks.
- Online snapshots send only moving or changing slabs.

**Time limits** scale with course length:
- Race: 40s + 1.0 s/m.
- Respawn Rush: 45s + 1.1 s/m.
- Co-op: 60s + 1.3 s/m.
- Last Survivor: fixed 120s.

### Selectable Maps
Each map has its own visual theme (sky, fog, light, water, terrain, scenery, particles), defined in `client/engine/Themes.ts`.

1. **Emerald Lagoon** (Challenging): sunlit tropical lagoon, palms, pollen.
2. **Sunken Ruins** (Expert): golden-hour ruins, narrow pillars, sinking flagstones.
3. **Monster Rapids** (Brutal): overcast, choppy water, conifers, racing ferries.
4. **Storm Reach** (Expert): night storm with rain, lightning and thunder, dead trees. **Wind gusts** every 10.5s: a 1.7s telegraph ("→ Gust incoming — brace" + rising howl), then a 1.5s sideways shove (10.5 m/s²). The gust is deterministic from match time, so online play needs no extra network state.
5. **Magma Caldera** (Brutal): molten lava lake with drifting crust, obsidian spires, embers, a glowing volcano. Lava vents (see above).
6. **Frostbite Fjord** (Expert): low arctic sun, snow, snow-capped pines and peaks. Ice floes and thin ice.
7. **The Poolrooms** (Nightmare): an indoor flooded backroom.
   - Clear pool water over a tiled floor, with tiled columns.
   - Doorways open into yellow-wallpaper Level 0 corridors.
   - A fluorescent ceiling flickers, with periodic power dips.
   - The finish is an EXIT door.
   - A standalone **Godot 4.7 + Rust** build of this exact level lives in `godot-backrooms/`.
8. **Wild Archipelago** (Random): six randomly-ramped seeded acts.

---

## 5. Lake Monsters & Water Hazard Mechanics

- **Patrolling Presence**: The monsters are animated **anglerfish**, a 3D model (Quaternius, CC0; see `client/public/models/CREDITS.md`) loaded with three.js `GLTFLoader`, not built from code primitives.
  - **Size:** 2.6–4.2m long, so some are merely big and some are horrifying.
  - **Look:** near-black wet hide, pale fangs, and dead glossy black eyes with a glowing pinprick pupil.
  - **Lure:** pulses cyan while the monster patrols and throbs blood-red while it stalks you.
  - **Animation:** follows the monster's state. Patrol uses a slow swim, stalking a creeping pulse, surging a fast swim, and the strike the attack clip.
  - **Fallback:** if the model can't load, a procedural monster is used instead.
- **Instant Water Detection**: Water sits at `y = 0`. The moment any player's feet drop to `y <= 0.05` while not supported by a slab, a **Water Splash Event** triggers.
- **Monster Strikes**: Monsters hunt players standing on lake slabs (never shores or checkpoint islands). A pulsing ring marks the strike zone and tracks the victim, then locks for the final 0.5s (turns red, screen vignette + "JUMP!"). On the breach, anyone in the zone who hasn't moved out or jumped is knocked off the slab. Strike frequency and wind-up time scale with the map (Emerald 7.5s / 1.25s → Rapids 4.6s / 0.95s).
- **Health (lake monsters wound, they don't kill outright)**:
  - Players have 100 health. A strike or a bite in the water costs 34, so the third wound is a catch. Each wound gives 1.6s of grace, and health regenerates at 7/s after 5s without damage. Respawning restores full health.
  - **Bite & spit-out**: falling in without the Deep One nearby, the nearest anglerfish bites and the player is flung back onto the nearest safe footing *behind* them (no skipping ahead by diving). No swimming is permitted.
  - **Catch**: at 0 health the nearest anglerfish surges and seizes the player (`catching` state), who is then eliminated or queued to respawn depending on the mode.
- **Harpoon** (`Q` / `F` / right mouse; HARPOON on touch): 5s cooldown. It stuns the nearest anglerfish in a 16m forward cone for 4.5s (it sinks and drifts, harmless). The noise carries, though: see below.

### The Deep One

One per lake: a huge serpent (Quaternius *Snake*, CC0) with three human hands (J-Toastie *Rigged Hand*, CC-BY 3.0) on long knuckled arms. It is re-skinned at load time with corpse-pale mottled skin, lumpy asymmetric growths, shrunken black eyes and nine mismatched glowing extra eyes.
- **Lurking**: deep below, a vast shadow drifting after a randomly chosen player.
- **Surfacing (often, at random)**: every ~2.5–6s after a 6s grace, it rises beside its target. Its hands break the water first and grip a nearby slab edge (the slab shudders). It then stares for 3–5.5s and sinks back, never breaking eye contact. About 30% of surfacings are *peeks* where only the crown of its skull and its eyes come up. While watching it is harmless: it leans in slowly, sometimes switches its attention to someone else, and on every client it stares at *that viewer's camera* in sudden jerks with its head cocked.
- **Provoked = instant death**: touching water within 14m of it (30m while it's up), or throwing a harpoon within 26m (45m while up), triggers an unavoidable 0.38s lunge, then it drags the player under. Health doesn't matter.
- **HUD**: the health panel warns "Something is near", "Something below you" and "It is up · do not throw". A dark vignette and messages ("Don't move. It's looking at you.") appear while it watches.

---

## 6. Player Physics & Shoving

- **Movement**: Responsive acceleration/deceleration on slabs with subtle air control (`~45%` ground authority) for fair mid-air corrections.
- **Coyote Time (110ms) & Jump Buffering (120ms)**: Makes 3D platforming feel crisp and forgiving at slab edges.
- **Soft Body Collision**: Players gently push past each other when occupying the same slab so nobody clips invisibly inside another model.
- **Shove Skill (`E` / `Left Click`)**:
  - Short-range forward impulse cone (`2.0m`, `70°` arc) that knocks a rival back and briefly interrupts stability, risking knocking them off a slab edge into the water.
  - `3.5s` cooldown; disabled in Co-op Crossing.

---

## 7. Offline AI Bots & Online Multiplayer

### Offline Mode
- Single human player competes against 1–7 AI Bots (configurable difficulty: Easy, Normal, Hard).
- AI Bots evaluate reachable forward slabs, compute parabolic jump arcs, wait for moving rafts to align, avoid sinking slabs about to submerge, and occasionally attempt opportunistic shoves on Hard difficulty.

### Online Multiplayer
- **Private Rooms**: Host creates a room and receives a 5-character room code (e.g., `COCO7`) plus a one-click copy link.
- **Quick Play**: Automatically joins an open public waiting room or creates a new public room if none is available.
- **Lobby Controls**: Up to 8 players; host selects Map, Game Mode, and optional AI Bot backfill so matches always feel lively.

---

## 8. Visual Realism & Audio Direction

- **PBR Realism with 60 FPS Performance Budget**:
  - Custom animated Three.js water surface with multi-octave vertex ripples, animated normal distortion, Fresnel sky reflection, sun specular glints, and shore/slab foam edge shading.
  - Procedurally generated high-res canvas textures (diffuse, roughness, bump/normal maps) for wet mossy stone, weathered timber planks, golden beach sand, and monster scales — zero external asset loading failures.
  - Dynamic directional sunlight with soft PCF shadows focused on the active lake corridor, hemisphere sky/water bounce lighting, and distance atmospheric fog.
  - Instanced palm trees, coastal rocks, and reeds around the shores to maximize detail with minimal draw calls.
- **Web Audio API Procedural SFX**:
  - Synthesized water ambience, slab footstep thuds, jump whoosh, splash impact, monster surge roar + jaw snap, shove thump, checkpoint chime, and victory fanfare (with mute/volume controls).

### Audio
- **Recorded sound effects:** all effects are recorded CC0 sounds from OpenGameArt (credits in `client/public/audio/CREDITS.md`), played with **howler.js**. No audio is synthesised in code.
- **Variety:** every one-shot picks a random variant with slight pitch variation.
- **Ambient loops per map** crossfade when the map changes:
  - lapping water on the lake maps;
  - rain and thunder in Storm Reach;
  - bubbling magma in Magma Caldera;
  - a fluorescent hum in the Poolrooms, which drops out during blackouts.
- **Unlocking:** the first tap or keypress unlocks audio (mobile and autoplay rules) and preloads every effect.

