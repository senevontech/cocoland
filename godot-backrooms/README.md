# CocoLand: The Poolrooms (Godot 4.7 + Rust)

A desktop build of the web game's **Poolrooms** map. You cross a 200m x 200m
flooded backroom of wet tile, tiled columns and flickering fluorescent lights,
so hazy you can never see the far wall. Six routes run across it, and
something swims beneath the clear water.

- **Engine:** Godot 4.7.2.
- **Gameplay code:** Rust, using the godot-rust "gdext" crate `godot 0.5.6` (feature `api-4-7`).
- **Assets:** one model, `game/models/anglerfish.glb`, the animated monster (Quaternius, CC0; see `game/models/CREDITS.md`). Everything else (room, textures, shaders) is generated at load time.
- **Same level as the web game.** The seeded course generator is a bit-for-bit
  port of `shared/maps.ts`. `cargo test` checks this against
  `rust/tests/poolrooms_web.json`, which is exported from the web game.

## Layout

```
godot-backrooms/
  game/                     Godot project (open this folder in the editor)
    project.godot
    poolrooms.gdextension   points at rust/target/{debug,release}
    main.tscn               a single PoolroomsGame node
  rust/                     the GDExtension crate
    src/rng.rs              mulberry32 port (matches the web game)
    src/course.rs           square archipelago generator (6 routes x 5 checkpoints)
    src/sim.rs              physics, sinking tiles, tide columns, monster strikes
    src/game.rs             Godot node: builds the room, HUD, camera, input
    src/textures.rs         procedural pool tile / wallpaper / ceiling textures
    src/shaders.rs          water and caustic pool-floor shaders
    tests/parity.rs         Rust layout == web layout
```

## Build and run

Prerequisites:

- Rust stable with the MSVC toolchain on Windows. Visual Studio Build Tools provide the linker.
- Godot 4.7.

```sh
cd godot-backrooms/rust
cargo build            # debug .dll used by the editor / `godot --path`
cargo build --release  # release .dll used by exported builds
cargo test             # sim + layout-parity tests

cd ../game
godot --path .         # play
godot -e --path .      # or open in the editor
```

After changing Rust code, run `cargo build` again. The extension is marked
`reloadable`, so the editor picks up the new library.

## Controls

| Input | Action |
|---|---|
| WASD / arrows | Move (camera-relative) |
| Mouse | Look (click to capture, Esc to release) |
| Space | Jump |
| Shift | Sprint (needed for the long gaps) |
| R | Back to the last checkpoint (counts as a fall) |
| Enter | Run again after reaching the EXIT |

Your best time is saved to `user://poolrooms_best.txt`.

## Hazards

- **Wet tile:** reduced grip compared with stone, so you slide a little.
- **Cracked (beige) tiles:** they shake and drop into the pool 0.95 s after you land.
- **Tide columns:** they rise and fall. When the ring glows red, the column is diving under.
- **Pool floats:** they drift along or across the course.
- **Something below:** an orange ring follows you while a monster stalks. It turns
  red when locked, so move or jump before it breaches.
- **The lights:** the panels flicker, and every 30–55 s the power drops out for a couple of seconds.

## Regenerating the parity fixture

If the Poolrooms generator in `shared/maps.ts` changes, re-export the fixture
from the repository root, then update `rust/src/course.rs` to match:

```sh
npx tsx -e "import {getMapDefinition} from './shared/maps.ts'; import {writeFileSync} from 'node:fs'; writeFileSync('godot-backrooms/rust/tests/poolrooms_web.json', JSON.stringify(getMapDefinition('poolrooms'), null, 1))"
```

## Screenshots without a mouse

Set `POOL_CAM="x,y,z,tx,ty,tz"` to pin the camera. This is useful with
Godot's movie writer:

```sh
POOL_CAM="0,8.5,-10,0,0,25" godot --path game --write-movie shot.png --fixed-fps 30 --quit-after 20
```
