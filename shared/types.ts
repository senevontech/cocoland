export type GameMode = 'race_survival' | 'respawn_rush' | 'last_survivor' | 'coop';

export type MapId =
  | 'coco_atoll'
  | 'emerald_lagoon'
  | 'sunken_ruins'
  | 'monster_rapids'
  | 'storm_reach'
  | 'magma_caldera'
  | 'frostbite_fjord'
  | 'poolrooms'
  | 'procedural';

/** Visual + atmosphere preset the client renders a map with. */
export type MapTheme = 'tropical' | 'ruins' | 'rapids' | 'storm' | 'volcanic' | 'frozen' | 'poolrooms' | 'atoll';

export type SlabStyle =
  | 'stone'
  | 'wood'
  | 'sandbar'
  | 'ruin'
  | 'tide'
  /** Slippery: almost no grip, momentum carries you */
  | 'ice'
  /** Erupting lava vent: periodically launches whoever stands on it */
  | 'vent'
  /** Wet pool tile: a little slippery */
  | 'tile'
  /** Inflatable pool float (moving) */
  | 'float';

/** Storm gusts: a telegraphed sideways wind that shoves everyone. Deterministic from elapsed time. */
export interface GustConfig {
  /** Seconds between gust starts */
  period: number;
  /** Lateral acceleration (m/s^2) while the gust blows */
  strength: number;
  /** How long a gust blows */
  duration: number;
  /** Telegraph time before it blows */
  warning: number;
}

export type BotDifficulty = 'easy' | 'normal' | 'hard';

export type SlabType = 'solid' | 'moving' | 'sinking' | 'checkpoint';

export type PlayerStatus = 'alive' | 'catching' | 'respawning' | 'eliminated' | 'finished';

export type MatchPhase = 'countdown' | 'playing' | 'finishing' | 'ended';

export interface PlayerInput {
  seq: number;
  moveX: number; // -1..1 (strafe right positive)
  moveZ: number; // -1..1 (forward positive in camera yaw space)
  yaw: number;   // radians
  jump: boolean;
  sprint: boolean;
  shove: boolean;
  /** Throw a harpoon at the nearest lake monster (optional: bots / old clients omit it) */
  harpoon?: boolean;
  /**
   * Where the crosshair points when firing (world x, y, z): the creature under it, or the spot
   * on the water / in the sky. Shots fly from the weapon toward this point.
   */
  aim?: [number, number, number];
  /** Weapon the player wants in hand (sent until the switch happens) */
  weapon?: string;
}

export interface SlabDefinition {
  id: string;
  type: SlabType;
  /** Base center position */
  x: number;
  y: number;
  z: number;
  /** Half-extents or full dimensions: width (X), height (Y), depth (Z) */
  width: number;
  height: number;
  depth: number;
  /** Movement params for 'moving' slabs ('orbit': circles a whirlpool, moveRange = radius, moveSpeed = rad/s) */
  moveAxis?: 'x' | 'z' | 'y' | 'orbit';
  /** Whirlpool centre an 'orbit' slab circles */
  orbitX?: number;
  orbitZ?: number;
  moveRange?: number;
  moveSpeed?: number;
  movePhase?: number;
  /** Checkpoint index (1..N) for 'checkpoint' slabs */
  checkpointIndex?: number;
  /** Visual material hint (some styles carry gameplay: ice, vent, tile) */
  style?: SlabStyle;
  /** Vent cycle length (s) and phase offset (s) for style 'vent' */
  ventPeriod?: number;
  ventPhase?: number;
}

/** A relic waiting on a relic island. Every player can take each one once (personal). */
export interface RelicDefinition {
  id: string;
  x: number;
  y: number;
  z: number;
  slabId: string;
}

/** Spinning water: slabs nearby circle it, swimmers are dragged in and under. */
export interface WhirlpoolDefinition {
  x: number;
  z: number;
  radius: number;
  /** rad/s, sign = spin direction */
  spin: number;
}

/** A band of fast water across the lake that pushes swimmers and jumpers sideways. */
export interface CurrentDefinition {
  z: number;
  /** Half the band's depth along Z */
  halfDepth: number;
  /** m/s along X (sign = direction) */
  speed: number;
}

/** Tidal waves: a wall of water sweeps across the lake (along X) every `period` seconds. */
export interface TideConfig {
  period: number;
  /** Seconds of warning before the wave starts moving */
  warning: number;
  /** m/s */
  speed: number;
  /** First wave after this many seconds */
  grace: number;
}

export interface MapDefinition {
  id: MapId;
  name: string;
  description: string;
  seed: number;
  lakeWidth: number;
  courseLength: number; // Distance from Start Shore (z=0) to Finish Shore (z=courseLength)
  startShoreDepth: number;
  finishShoreDepth: number;
  shoreHeight: number;
  slabs: SlabDefinition[];
  monsterCount: number;
  /** Average seconds between monster strikes per monster (lower = more aggressive) */
  strikeInterval: number;
  /** Telegraph time (seconds) a monster stalks before breaching */
  strikeWindup: number;
  /** Rendering preset (defaults to tropical) */
  theme?: MapTheme;
  /** Optional storm wind gusts */
  gust?: GustConfig;
  /** Indoor maps clamp the camera under this ceiling height */
  ceilingY?: number;
  /** Relics: collect RELICS_REQUIRED to open your finish gate */
  relics?: RelicDefinition[];
  whirlpools?: WhirlpoolDefinition[];
  currents?: CurrentDefinition[];
  tide?: TideConfig;
}

export interface SlabRuntimeState {
  id: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  tiltX: number;
  tiltZ: number;
  /** For sinking slabs or Last Survivor wave sinking */
  sinkPhase: 'idle' | 'warning' | 'sunk' | 'rising';
  sinkTimer: number;
  permanentlySunk: boolean;
}

export interface MonsterState {
  id: string;
  homeX: number;
  homeZ: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  patrolRadiusX: number;
  patrolRadiusZ: number;
  patrolSpeed: number;
  patrolPhase: number;
  /**
   * 'angler' (default) = the regular lake monsters; 'serpent' = the Deep One; 'tallman' = the wading
   * giants; 'grinner' = the three-eyed lurkers (modes: lurking, hunting, grabbing, devouring, staring,
   * sinking, stunned; `rise` 0 = squatting, head out of the water, 1 = standing waist deep)
   */
  kind?: 'angler' | 'serpent' | 'tallman' | 'grinner' | 'fish' | 'beast';
  /** Hunting: damage taken (decays for tall men / grinners; the beast keeps it) */
  hp?: number;
  /** Beast: seconds left above water */
  life?: number;
  mode:
    | 'patrol'
    | 'surging'
    | 'chomping'
    | 'returning'
    | 'stalking'
    | 'lunging'
    /** Angler hit by a harpoon: sinks and drifts, harmless for a while */
    | 'stunned'
    // --- Serpent only ---
    /** Deep under the slabs, a vast shadow drifting after someone */
    | 'lurking'
    /** Hauling itself up beside a slab */
    | 'rising'
    /** Up out of the water, hands on a slab, staring */
    | 'watching'
    /** Withdrawing back under */
    | 'sinking'
    /** Provoked: an instant, unavoidable lunge */
    | 'striking'
    /** Dragging its prey under (tall man: holding its prey up) */
    | 'devouring'
    // --- Tall man only (also uses 'patrol' = wandering, 'stunned', 'devouring') ---
    /** Rushing at a swimmer */
    | 'hunting'
    /** Reaching down to snatch a swimmer */
    | 'grabbing'
    /** Prey escaped onto land (or was eaten): standing, staring */
    | 'staring';
  targetPlayerId: string | null;
  actionTimer: number;
  jawOpen: number; // 0..1
  /** Telegraphed strike zone (valid while stalking / lunging) */
  strikeX: number;
  strikeY: number;
  strikeZ: number;
  /** Total windup of the current stalk (for telegraph progress) */
  strikeWindup: number;
  strikeCooldown: number;
  /** Serpent: slab edge point its hands grip while it is up (world space) */
  gripX?: number;
  gripY?: number;
  gripZ?: number;
  gripSlabId?: string | null;
  /** Serpent: how far out of the water this surfacing brings it (0.35 = only the eyes, 1 = full rise) */
  rise?: number;
}

export interface PlayerState {
  id: string;
  name: string;
  isBot: boolean;
  botDifficulty?: BotDifficulty;
  color: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  grounded: boolean;
  standingSlabId: string | null;
  status: PlayerStatus;
  coyoteTimer: number;
  jumpBufferTimer: number;
  shoveCooldown: number;
  shoveAnimTimer: number;
  stunTimer: number;
  catchTimer: number;
  respawnTimer: number;
  checkpointIndex: number;
  checkpointX: number;
  checkpointY: number;
  checkpointZ: number;
  finishTime: number | null;
  maxProgressZ: number;
  survivalTime: number;
  deaths: number;
  shovesLanded: number;
  /** 0..PLAYER_MAX_HEALTH. Lake monsters chip at it; the serpent ignores it. */
  health: number;
  /** Seconds since the player last took damage (drives regen) */
  sinceHurt: number;
  /** Brief invulnerability after a hit */
  hurtGrace: number;
  harpoonCooldown: number;
  /** In the water, swimming (tall-men rules): only climbing out makes you safe */
  swimming?: boolean;
  /** Relics this player has collected: bit i = map.relics[i] */
  relicMask: number;
  /** Monster bounty points */
  bounty: number;
  /** Seconds left of the hunter's buff (faster harpoon) after a successful hunt */
  huntBuff: number;
  /** Index of the last tidal wave that hit this player (each wave hits once) */
  tideHit: number;
  /** Weapon in hand (see shared/weapons.ts); switchable in the match */
  weapon?: string;
  /** Weapons this player carries (their unlocked ones), in WEAPON_ORDER */
  arsenal?: string[];
  /** Rounds left in each weapon's magazine, indexed like WEAPON_ORDER (the one in hand is `ammo`) */
  mags: number[];
  /** Seconds left of putting one weapon away and drawing another */
  switchTimer: number;
  /** Damage this player has dealt the leviathan */
  bossDamage: number;
  /** Shots left in the magazine (MAG_SIZE when full) */
  ammo: number;
  /** Seconds until the reload finishes (0 = not reloading) */
  reloadTimer: number;
  /** Clean landings in a row (a fall, catch or wave hit resets it) */
  combo: number;
  /** Best combo this match */
  bestCombo: number;
  /** Last slab landed on (a combo counts new footing only) */
  comboSlab: string | null;
  lastProcessedInputSeq: number;
}

export type SimEventType =
  | 'jump'
  | 'land'
  | 'shove'
  | 'water_catch'
  | 'chomp'
  | 'checkpoint'
  | 'respawn'
  | 'finish'
  | 'slab_warn'
  | 'slab_sink'
  | 'monster_warn'
  | 'monster_strike'
  | 'monster_hit'
  /** A lake monster bit a player in the water and spat them back out (health lost) */
  | 'monster_bite'
  | 'harpoon'
  | 'serpent_rise'
  | 'serpent_sink'
  /** The serpent was provoked and lunges at playerId */
  | 'serpent_strike'
  | 'serpent_kill'
  | 'vent_warn'
  | 'vent_erupt'
  | 'gust_warn'
  | 'gust'
  /** A player fell into the water and is swimming */
  | 'swim_start'
  /** A tall man spotted a swimmer and is rushing them (playerId = prey) */
  | 'tallman_hunt'
  /** A tall man snatched playerId out of the water */
  | 'tallman_grab'
  /** ...and finished them */
  | 'tallman_kill'
  /** A grinner stood up out of the water and is rushing playerId */
  | 'grinner_hunt'
  /** A grinner caught playerId */
  | 'grinner_grab'
  /** ...and ate them */
  | 'grinner_kill'
  /** playerId picked up relic `dir` (index) */
  | 'relic'
  /** playerId has enough relics: their finish gate is open */
  | 'gate_open'
  /** The leviathan rose behind the runners */
  | 'boss_rise'
  /** The leviathan took playerId */
  | 'boss_catch'
  /** A tidal wave is coming (dir = direction it travels along X) */
  | 'tide_warn'
  /** ...and it is moving */
  | 'tide'
  /** The wave knocked playerId off their feet */
  | 'tide_hit'
  /** A whirlpool dragged playerId under */
  | 'whirl_drown'
  /** playerId earned a monster bounty (dir = points) */
  | 'bounty'
  /** playerId floored a tall man / grinner for good (monsterId) */
  | 'takedown'
  /** The legendary beast surfaced */
  | 'beast_rise'
  /** playerId landed the final blow on the beast */
  | 'beast_down'
  /** playerId hit the leviathan */
  | 'boss_hit'
  /** The leviathan was driven off (playerId: final blow) */
  | 'boss_repelled'
  /** playerId threw bait to (x, z) */
  | 'bait'
  /** playerId caught a lake creature */
  | 'creature'
  /** playerId got away by a hair (dir: 1 jumped a wave, 2 escaped a giant, 3 dodged a slam) */
  | 'close_call'
  /** playerId's combo hit a milestone (dir = combo) */
  | 'combo'
  /** playerId emptied the magazine and started reloading */
  | 'reload'
  /** playerId switched weapon */
  | 'weapon_switch';

export interface SimEvent {
  type: SimEventType;
  playerId?: string;
  targetId?: string;
  monsterId?: string;
  slabId?: string;
  /** Gust direction (-1 = toward -X, +1 = toward +X) */
  dir?: number;
  /** Weapon that fired a 'harpoon' (shot) event */
  weapon?: string;
  /** Harpoon end point / serpent strike origin */
  tx?: number;
  ty?: number;
  tz?: number;
  x: number;
  y: number;
  z: number;
}

export interface SimulationState {
  map: MapDefinition;
  mode: GameMode;
  phase: MatchPhase;
  tick: number;
  elapsed: number;
  countdownTimer: number;
  timeLeft: number;
  finishingTimer: number;
  wave: number;
  waveTimer: number;
  startShoreSubmerged: boolean;
  players: PlayerState[];
  slabs: SlabRuntimeState[];
  monsters: MonsterState[];
  events: SimEvent[];
  winnerId: string | null;
  coopSuccess: boolean | null;
  endReason: string | null;
  /** Match time the leviathan rose (first gate opened), or null while it sleeps */
  bossSince: number | null;
  /** Damage the leviathan has taken; at LEVIATHAN_HP it is driven off for good */
  bossHp: number;
  /** Seconds it has spent stalled (hit, blinded): its sweep line is that far behind schedule */
  bossPause: number;
  /** Match time it stays stalled until */
  bossStallUntil: number;
  bossDown: boolean;
  /** Bait thrown into the water: tall men nearby go for it instead */
  baits: Array<{ x: number; z: number; until: number; owner: string }>;
}

export interface LobbyPlayer {
  id: string;
  name: string;
  color: string;
  isHost: boolean;
  ready: boolean;
}

export interface LobbyState {
  roomId: string;
  code: string;
  isPublic: boolean;
  mode: GameMode;
  mapId: MapId;
  botCount: number;
  botDifficulty: BotDifficulty;
  inMatch: boolean;
  players: LobbyPlayer[];
}

export interface PlayerRanking {
  id: string;
  name: string;
  color: string;
  isBot: boolean;
  rank: number;
  status: PlayerStatus;
  finishTime: number | null;
  progressPct: number;
  survivalTime: number;
  deaths: number;
  shovesLanded: number;
  relics: number;
  bounty: number;
}

// Online wire format: see shared/netcode.ts
