# 3D model credits

| File | Model | Author | License | Source |
|---|---|---|---|---|
| `anglerfish.glb` | Anglerfish (animated) | Quaternius | CC0 1.0 (public domain) | https://poly.pizza/m/MRjSlwCjHM |

The game re-materials the anglerfish at runtime (wet skin, glowing eyes and lure)
in `client/engine/MonsterAssets.ts`; the file itself is unmodified.

| `serpent.glb` | Snake (animated) | Quaternius | CC0 1.0 (public domain) | https://poly.pizza/m/x9x0viZs8V |
| `serpent-hand.glb` | Rigged Hand | J-Toastie | CC-BY 3.0 | https://poly.pizza/m/BEy8jbxm6A |

The Deep One is assembled at runtime in `client/engine/SerpentAssets.ts` /
`SerpentRenderer.ts`: the snake is re-skinned, pushed out of shape with lumpy
growths, given shrunken eyes plus a scatter of extra glowing ones, and the hand
model is cloned three times (one mirrored, one smaller) on long knuckled arms.
The `.glb` files themselves are unmodified. "Rigged Hand" by J-Toastie is licensed
under CC-BY 3.0 (https://creativecommons.org/licenses/by/3.0/).
