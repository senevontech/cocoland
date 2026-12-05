import { MAP_SUMMARIES } from '@shared/maps';
import { MAG_SIZE, RELOAD_TIME, WEAPON_ORDER, WEAPONS, weaponOf, type WeaponId } from '@shared/weapons';
import { levelOf, progress, xpForLevel } from '../progress/profile';
import { matchTracker, type MatchSummary } from '../progress/match';
import { CODEX_TOTAL, codexCount, today, weekId, weeklyChallenges } from '../progress/content';
import { dailySeed } from '../progress/cloud';
import {
  bossZAt,
  gateOpen,
  getSerpent,
  gustAt,
  relicCount,
  relicsNeeded,
  relicsRequired,
  tideAt,
  PLAYER_MAX_HEALTH,
  SERPENT_PROVOKE_RANGE,
  SERPENT_PROVOKE_RANGE_UP,
  SERPENT_WATER_RANGE,
  SHOVE_COOLDOWN,
  ventPhaseAt,
} from '@shared/simulation';
import type {
  BotDifficulty,
  GameMode,
  LobbyState,
  MapId,
  PlayerRanking,
  PlayerState,
  SimulationState,
} from '@shared/types';
import type { CameraViewMode } from '../engine/CameraController';
import { isTouchDevice } from '../game/TouchControls';
import { SoundEngine } from '../audio/SoundEngine';
import type { HudLuma, HudZone } from '../engine/HudContrast';
import type { QueueState } from '../game/OnlineSession';
import { account } from '../net/account';
import { isOnlineConfigured } from '../net/supabase';

export type PlayType = 'offline' | 'online' | 'room';
const PLAY_TYPES: Array<{ id: PlayType; num: string; name: string; desc: string; sub: string }> = [
  { id: 'offline', num: '01', name: 'Offline', desc: 'vs bots', sub: 'Leap slab to slab. Touch the water and the lake monsters come for you.' },
  { id: 'online', num: '02', name: 'Online', desc: 'random players', sub: 'Get matched with players from anywhere. Bots fill the empty seats.' },
  { id: 'room', num: '03', name: 'Room', desc: 'play with a code', sub: 'Make a private room and share its code, or join a friend’s.' },
];

/** Player clay colours: soft, neutral shades (dusty blue, sage, khaki, plum, warm grey, terracotta, ochre, teal) */
export const AVATAR_COLORS = [
  '#678dc9',
  '#6ab089',
  '#a18867',
  '#995084',
  '#ada3aa',
  '#c27f62',
  '#c2a65e',
  '#5e9ea0',
];

export const MODE_INFO: Array<{ id: GameMode; name: string; desc: string }> = [
  { id: 'race_survival', name: 'Race & Survival', desc: 'First to the shore wins. Touching water eliminates you!' },
  { id: 'respawn_rush', name: 'Respawn Rush', desc: 'Caught players respawn at checkpoints. Fastest time wins!' },
  { id: 'last_survivor', name: 'Last Survivor', desc: 'Slabs sink in waves as monsters speed up. Outlast all!' },
  { id: 'coop', name: 'Co-op Crossing', desc: 'Cross together! Checkpoints revive downed teammates.' },
];

const DIFF_LEVEL: Record<string, number> = { Easy: 1, Challenging: 2, Expert: 3, Brutal: 4, Nightmare: 4 };

const svg = (body: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square" stroke-linejoin="miter">${body}</svg>`;
const ICON_CLOSE = svg('<path d="M6 6l12 12M18 6L6 18"/>');
const ICON_MOUSE = svg('<rect x="7" y="3" width="10" height="18" rx="5"/><path d="M12 7v4"/>');
const ICON_EYE = svg('<path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.6"/>');

export interface UIHandlers {
  onStartOffline: (opts: {
    playerName: string;
    playerColor: string;
    mode: GameMode;
    mapId: MapId;
    botCount: number;
    botDifficulty: BotDifficulty;
    weapon: WeaponId;
    /** Daily Lake run: the day, and the seed everyone shares that day */
    daily?: string;
    seed?: number;
  }) => void;
  onQuickPlay: (name: string, color: string) => void;
  onCancelQueue: () => void;
  onCreateRoom: (opts: {
    name: string;
    color: string;
    mode: GameMode;
    mapId: MapId;
    botCount: number;
    botDifficulty: BotDifficulty;
  }) => void;
  onJoinRoom: (code: string, name: string, color: string) => void;
  onUpdateLobby: (opts: { mode: GameMode; mapId: MapId; botCount: number; botDifficulty: BotDifficulty }) => void;
  onStartOnlineMatch: () => void;
  onLeaveLobby: () => void;
  onExitMatch: () => void;
  onPlayAgain: () => void;
  onRequestPointerLock: () => void;
  onToggleCamera: () => CameraViewMode;
  onToggleMute: () => boolean;
  onToggleQuality: () => boolean;
}

export class UIManager {
  private screen: 'menu' | 'lobby' | 'queue' | 'hud' | 'results' = 'menu';
  private playType: PlayType = 'offline';
  /** The player typed a name, so a Senevon profile name no longer replaces it */
  private nameEdited = false;
  private queue: QueueState | null = null;
  private queueTimer = 0;
  private animatedScreen: string | null = null;
  private playerName = 'Explorer';
  private playerColor = AVATAR_COLORS[0];
  private selectedMode: GameMode = 'race_survival';
  private selectedMap: MapId = 'coco_atoll';
  private botCount = 4;
  private botDifficulty: BotDifficulty = 'normal';
  private joinCodeInput = '';
  private errorMessage = '';
  private lobby: LobbyState | null = null;
  private localPlayerId: string | null = null;

  private bannerText = '';
  private bannerTone: 'info' | 'danger' | 'success' = 'info';
  private bannerExpiry = 0;

  private muted = false;
  private readonly touchMode = isTouchDevice();
  private highQuality = !this.touchMode;
  private cameraMode: CameraViewMode = 'third';

  private readonly markers = new Map<string, HTMLDivElement>();
  private lastBannerHtml = '';
  private lastAliveHtml = '';

  private hudEls: {
    timer?: HTMLElement;
    modeKey?: HTMLElement;
    modeInfo?: HTMLElement;
    progressFill?: HTMLElement;
    shoveMeter?: HTMLElement;
    camLabel?: HTMLElement;
    alive?: HTMLElement;
    progressTrack?: HTMLElement;
    bannerArea?: HTMLElement;
    shoveStatus?: HTMLElement;
    camBadge?: HTMLElement;
    lockPrompt?: HTMLElement;
    scoreboard?: HTMLElement;
    danger?: HTMLElement;
    dangerText?: HTMLElement;
    health?: HTMLElement;
    healthValue?: HTMLElement;
    healthBar?: HTMLElement;
    deepOne?: HTMLElement;
    harpoonStatus?: HTMLElement;
    harpoonMeter?: HTMLElement;
    relics?: HTMLElement;
    combo?: HTMLElement;
    relicsValue?: HTMLElement;
    relicGems?: HTMLElement;
    relicGate?: HTMLElement;
  } = {};
  private lastHealth = 100;
  /** Zones currently showing dark text over a bright scene */
  private readonly lightZones = new Set<HudZone>();

  /** Phones / short landscape screens get a compact one-screen menu */
  private compact = false;

  constructor(
    private readonly root: HTMLElement,
    private readonly handlers: UIHandlers
  ) {
    this.compact = this.isCompact();
    document.documentElement.classList.toggle('gfx-high', this.highQuality);
    account.onChange((s) => {
      if (s.name && !this.nameEdited) this.playerName = s.name;
      if (this.screen === 'menu') this.renderMenu();
    });
    // level ups (and progress synced from the account) unlock weapons
    progress.onChange(() => {
      if (this.screen === 'menu') this.renderMenu();
    });
    this.renderMenu();
    // UI feedback: confirm chime on match-starting buttons, soft click on everything else
    this.root.addEventListener('click', (e) => {
      const btn = (e.target as Element | null)?.closest?.('button');
      if (!btn) return;
      const starts = ['btn-play-offline', 'btn-start-online', 'btn-play-again', 'btn-quick-play', 'btn-create-private', 'btn-join-room', 'btn-daily'];
      if (starts.includes(btn.id)) SoundEngine.playUiSelect();
      else SoundEngine.playUiClick();
    });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'KeyH' && !e.repeat && this.screen === 'hud') this.toggleControls();
    });
    window.addEventListener('resize', () => {
      const c = this.isCompact();
      if (c === this.compact) return;
      this.compact = c;
      if (this.screen === 'menu') this.renderMenu();
      else if (this.screen === 'lobby') this.renderLobby();
    });
  }

  private isCompact(): boolean {
    return this.touchMode || window.matchMedia('(max-height: 560px), (max-width: 760px)').matches;
  }

  public get currentScreen(): 'menu' | 'lobby' | 'queue' | 'hud' | 'results' {
    return this.screen;
  }

  /** Menus, lobby and results are opaque and fill the viewport, so nothing behind them needs drawing. */
  public get coversViewport(): boolean {
    return this.screen !== 'hud';
  }

  /** 'enter' the first time a screen renders, so re-renders on every click don't replay the animation. */
  private enterClass(): string {
    const key = this.screen + (this.compact ? '-c' : '');
    if (this.animatedScreen === key) return '';
    this.animatedScreen = key;
    return 'enter';
  }

  public setError(message: string): void {
    this.errorMessage = message;
    if (this.screen === 'menu') this.renderMenu();
    else if (this.screen === 'lobby') this.renderLobby();
  }

  public setCameraMode(mode: CameraViewMode): void {
    this.cameraMode = mode;
    if (this.hudEls.camLabel) {
      this.hudEls.camLabel.textContent = mode === 'first' ? '1st' : '3rd';
    }
  }

  /**
   * Flip each HUD zone between light text (dark scene) and dark text (bright scene).
   * The gap between the two thresholds stops a zone flickering on mid-grey backgrounds.
   */
  public setHudContrast(luma: HudLuma): void {
    const html = document.documentElement;
    for (const zone of Object.keys(luma) as HudZone[]) {
      const v = luma[zone];
      const isLight = this.lightZones.has(zone);
      if (!isLight && v > 0.6) {
        this.lightZones.add(zone);
        html.classList.add(`hl-${zone}`);
      } else if (isLight && v < 0.47) {
        this.lightZones.delete(zone);
        html.classList.remove(`hl-${zone}`);
      }
    }
  }

  private clearHudContrast(): void {
    for (const zone of this.lightZones) document.documentElement.classList.remove(`hl-${zone}`);
    this.lightZones.clear();
  }

  public showBanner(text: string, tone: 'info' | 'danger' | 'success' = 'info', durationMs = 1800): void {
    this.bannerText = text;
    this.bannerTone = tone;
    this.bannerExpiry = performance.now() + durationMs;
  }

  public showLobby(lobby: LobbyState, localPlayerId: string): void {
    this.stopQueueTimer();
    this.lobby = lobby;
    this.localPlayerId = localPlayerId;
    this.errorMessage = '';
    this.screen = 'lobby';
    this.renderLobby();
  }

  public showHud(): void {
    this.stopQueueTimer();
    this.screen = 'hud';
    this.animatedScreen = 'hud';
    this.errorMessage = '';
    this.clearHudContrast();
    this.renderHudSkeleton();
  }

  public showMenu(): void {
    this.stopQueueTimer();
    this.screen = 'menu';
    this.lobby = null;
    this.renderMenu();
  }

  public showResults(
    winnerId: string | null,
    coopSuccess: boolean | null,
    reason: string,
    rankings: PlayerRanking[],
    online: 'room' | 'mm' | null,
    summary: MatchSummary | null = null
  ): void {
    this.stopQueueTimer();
    this.screen = 'results';
    const winner = rankings.find((r) => r.id === winnerId);
    const localId = this.localPlayerIdForResults(rankings);
    const localWon = !!winner && winner.id === localId;
    const headline =
      coopSuccess !== null
        ? coopSuccess
          ? 'Crossed together'
          : 'Lost to the lake'
        : winner
          ? `${winner.name} wins`
          : 'Match complete';
    const tone = coopSuccess === false ? 'loss' : coopSuccess === true || localWon ? 'win' : '';

    this.root.innerHTML = `
      <div class="screen interactive">
        <div class="sheet sheet-narrow ${this.enterClass()}">
          <header class="sheet-head result-head ${tone}">
            <div>
              <div class="eyebrow">${coopSuccess !== null ? 'Co-op result' : 'Final standings'}</div>
              <h1 class="wordmark">${this.esc(headline)}</h1>
              <p class="sub">${this.esc(reason)}</p>
            </div>
          </header>
          ${summary ? this.summaryHtml(summary) : ''}
          ${summary && matchTracker.lastDaily ? '<div class="daily-board" id="daily-board"><span class="field-label">Today’s Daily Lake</span><p class="msec-note">Loading leaderboard…</p></div>' : ''}

          <div class="table-wrap">
            <table class="score-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Explorer</th>
                  <th>Status</th>
                  <th class="num">Progress</th>
                  <th class="num">Time</th>
                  <th class="num">Relics</th>
                  <th class="num">Bounty</th>
                  <th class="num">Catches</th>
                </tr>
              </thead>
              <tbody>
                ${rankings
                  .map(
                    (r) => `
                  <tr class="${r.rank === 1 ? 'first' : ''} ${r.id === localId ? 'me' : ''}">
                    <td class="rank">${String(r.rank).padStart(2, '0')}</td>
                    <td>
                      <span class="swatch-bar" style="background:${r.color}"></span>${this.esc(r.name)}${r.isBot ? '<span class="bot">BOT</span>' : ''}
                    </td>
                    <td>${this.statusTag(r.status)}</td>
                    <td class="num">${r.progressPct}%</td>
                    <td class="num">${r.finishTime !== null ? r.finishTime.toFixed(2) + 's' : r.survivalTime.toFixed(1) + 's'}</td>
                    <td class="num">${r.relics}</td>
                    <td class="num">${r.bounty}</td>
                    <td class="num">${r.deaths}</td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>

          <footer class="sheet-foot" style="grid-template-columns: 1fr auto;">
            <button id="btn-play-again" class="btn btn-primary btn-lg">${online === 'room' ? 'Return to lobby' : online === 'mm' ? 'Find another match' : 'Play again <kbd class="key-hint">R</kbd>'} <span class="arrow">→</span></button>
            <button id="btn-back-menu" class="btn btn-lg">Menu</button>
          </footer>
        </div>
      </div>
    `;

    this.root.querySelector('#btn-play-again')?.addEventListener('click', () => {
      this.handlers.onPlayAgain();
    });
    this.root.querySelector('#btn-back-menu')?.addEventListener('click', () => {
      this.handlers.onExitMatch();
    });
  }

  /** XP, level, personal best, medal, codex and challenges from the match just played */
  private summaryHtml(s: MatchSummary): string {
    const from = xpForLevel(s.levelAfter);
    const to = xpForLevel(s.levelAfter + 1);
    const xpNow = s.xpBefore + s.xp;
    const pct = Math.round(((xpNow - from) / Math.max(1, to - from)) * 100);
    const fmt = (sec: number) => `${Math.floor(sec / 60)}:${(sec % 60).toFixed(2).padStart(5, '0')}`;
    const lines: string[] = [];
    if (s.finishTime !== null) {
      lines.push(
        s.newBest
          ? `<b class="pb">New personal best · ${fmt(s.finishTime)}</b>${s.prevBest !== null ? ` <span>(${(s.finishTime - s.prevBest).toFixed(2)} s)</span>` : ''}`
          : `${fmt(s.finishTime)}${s.prevBest !== null ? ` <span>· best ${fmt(s.prevBest)} (+${(s.finishTime - s.prevBest).toFixed(2)} s)</span>` : ''}`
      );
    }
    if (s.medal) lines.push(`<i class="medal ${s.medal}"></i>${s.medal[0].toUpperCase() + s.medal.slice(1)} medal${s.newMedal ? ' · <b>new!</b>' : ''}`);
    for (const c of s.challengesDone) lines.push(`<b>Challenge complete</b> · ${this.esc(c)}`);
    if (s.codexNew.length) lines.push(`<b>Codex</b> · ${s.codexNew.map((n) => this.esc(n)).join(', ')} <span>(${s.codexTotal}/${CODEX_TOTAL})</span>`);
    if (s.unlocked.length) lines.push(`<b>Unlocked</b> · ${s.unlocked.map((w) => WEAPONS[w].name).join(', ')}`);
    return `
      <div class="summary">
        <div class="summary-xp">
          <span class="summary-gain">+${s.xp} XP</span>
          <span class="level-chip"><b>Lv ${s.levelAfter}</b><i style="--p:${pct}%"></i><small>${xpNow - from}/${to - from}</small></span>
          ${s.levelAfter > s.levelBefore ? '<span class="level-up">Level up!</span>' : ''}
          <ul class="summary-breakdown">${s.breakdown.map(([k, v]) => `<li><span>${this.esc(k)}</span><b>+${v}</b></li>`).join('')}</ul>
        </div>
        <ul class="summary-lines">${lines.map((l) => `<li>${l}</li>`).join('')}</ul>
      </div>`;
  }

  /** Fill in the Daily Lake leaderboard on the results screen */
  public showDailyBoard(rows: Array<{ name: string; timeMs: number; relics: number; me: boolean }>): void {
    const el = this.root.querySelector('#daily-board');
    if (!el) return;
    const fmt = (ms: number) => `${Math.floor(ms / 60000)}:${((ms % 60000) / 1000).toFixed(2).padStart(5, '0')}`;
    el.innerHTML = `<span class="field-label">Today’s Daily Lake</span>${
      rows.length
        ? `<ol>${rows.map((r) => `<li class="${r.me ? 'me' : ''}"><span>${this.esc(r.name)}</span><b>${fmt(r.timeMs)}</b><small>${r.relics} relics</small></li>`).join('')}</ol>`
        : `<p class="msec-note">${account.state.signedIn ? 'No times yet today. Be the first.' : 'Sign in with Senevon to post your time.'}</p>`
    }`;
  }

  /** Rankings don't carry a "local" flag; the only human in an offline match is the local player. */
  private localPlayerIdForResults(rankings: PlayerRanking[]): string | null {
    const humans = rankings.filter((r) => !r.isBot);
    if (humans.length === 1) return humans[0].id;
    return this.localPlayerId;
  }

  // ================================================================== menu

  private diffBars(label: string): string {
    const level = DIFF_LEVEL[label];
    if (!level) return `<span>${this.esc(label)}</span><span>??</span>`;
    return `<span>${this.esc(label)}</span><span class="diff-bars d${level}">${[1, 2, 3, 4]
      .map((i) => `<i class="${i <= level ? 'on' : ''}"></i>`)
      .join('')}</span>`;
  }

  /** Online tabs need a Senevon account (and a build with Supabase configured). */
  private onlineGate(): 'ok' | 'unconfigured' | 'loading' | 'signed-out' {
    if (!isOnlineConfigured) return 'unconfigured';
    if (account.state.loading) return 'loading';
    return account.state.signedIn ? 'ok' : 'signed-out';
  }

  private togglesHtml(short = false): string {
    return `
      <button id="btn-quality" class="toggle ${this.highQuality ? 'on' : ''}"><i class="dot"></i>GFX${short ? '' : ` ${this.highQuality ? 'High' : 'Lite'}`}</button>
      <button id="btn-mute" class="toggle ${this.muted ? '' : 'on'}"><i class="dot"></i>${short ? 'SND' : `Audio ${this.muted ? 'Off' : 'On'}`}</button>`;
  }

  private accountHtml(): string {
    if (!isOnlineConfigured) return '';
    const s = account.state;
    if (s.loading) return `<span class="acct muted">Checking account…</span>`;
    if (!s.signedIn) return `<button id="btn-sign-in" class="acct-btn">Sign in with Senevon</button>`;
    return `<span class="acct"><i class="acct-dot"></i><span class="acct-name">${this.esc(s.name ?? 'Signed in')}</span><button id="btn-sign-out" class="acct-link">Sign out</button></span>`;
  }

  /** Level + XP bar and the weapon picker (locked weapons show the level that unlocks them) */
  private loadoutHtml(compact: boolean): string {
    const xp = progress.profile.xp;
    const level = levelOf(xp);
    const from = xpForLevel(level);
    const to = xpForLevel(level + 1);
    const pct = Math.round(((xp - from) / Math.max(1, to - from)) * 100);
    const chosen = progress.weapon;
    const shortName: Record<WeaponId, string> = { harpoon: 'Harpoon', spear: 'Spear', bait: 'Bait', shotgun: 'Shotgun', flare: 'Flare', assault: 'Assault' };
    const buttons = WEAPON_ORDER.map((id) => {
      const w = WEAPONS[id];
      const locked = w.unlockLevel > level;
      return compact
        ? `<button class="seg wpn ${id === chosen ? 'active' : ''}" data-weapon="${id}" ${locked ? 'disabled' : ''} title="${this.esc(w.name)}${locked ? ` · unlocks at level ${w.unlockLevel}` : ''}">${locked ? `Lv${w.unlockLevel}` : shortName[id]}</button>`
        : `<button class="wpn ${id === chosen ? 'active' : ''} ${locked ? 'locked' : ''}" data-weapon="${id}" ${locked ? 'disabled' : ''}>
             <b>${w.name}</b><span>${locked ? `Unlocks at level ${w.unlockLevel}` : w.blurb}</span>
           </button>`;
    }).join('');
    if (compact) return `<div class="segmented cseg cweapons">${buttons}</div>`;
    return `
      <div class="hero-loadout">
        <div class="loadout-head">
          <span class="msec-label" title="You carry every unlocked weapon (switch with 1-6, the wheel or SWAP); this is the one in hand at the start"><b>W</b>Start with</span>
          <span class="level-chip" title="${xp} XP"><b>Lv ${level}</b><i style="--p:${pct}%"></i><small>${xp - from}/${to - from} XP</small></span>
        </div>
        <div class="weapon-grid">${buttons}</div>
      </div>`;
  }

  private nameAndColorHtml(): string {
    return `
      <input id="inp-name" type="text" maxlength="16" value="${this.esc(this.playerName)}" aria-label="Name" />
      <div class="swatch-row">
        ${AVATAR_COLORS.map(
          (c) => `<button class="swatch ${c === this.playerColor ? 'active' : ''}" data-color="${c}" style="background:${c}" aria-label="Color ${c}"></button>`
        ).join('')}
      </div>`;
  }

  /** The big call to action: changes with the tab and sign-in state. */
  private ctaHtml(extraClass: string, short = false): string {
    const arrow = '<span class="arrow">→</span>';
    if (this.playType === 'offline') return `<button id="btn-play-offline" class="btn btn-primary ${extraClass}">${short ? 'Start' : 'Start match'} ${arrow}</button>`;
    const gate = this.onlineGate();
    if (gate === 'unconfigured') return `<button class="btn btn-primary ${extraClass}" disabled>Online unavailable</button>`;
    if (gate === 'loading') return `<button class="btn btn-primary ${extraClass}" disabled>Checking account…</button>`;
    if (gate === 'signed-out') return `<button id="btn-sign-in-cta" class="btn btn-primary ${extraClass}">${short ? 'Sign in' : 'Sign in with Senevon'} ${arrow}</button>`;
    if (this.playType === 'online') return `<button id="btn-quick-play" class="btn btn-primary ${extraClass}">Find match ${arrow}</button>`;
    return `<button id="btn-create-private" class="btn btn-primary ${extraClass}">Create room ${arrow}</button>`;
  }

  private gatePanelHtml(): string {
    const gate = this.onlineGate();
    const num = this.playType === 'online' ? '02' : '03';
    if (gate === 'unconfigured') {
      return `
        <section class="msec msec-gate">
          <h2 class="msec-label"><b>${num}</b>Online unavailable</h2>
          <p class="gate-big">Online play isn’t set up on this build.</p>
          <p class="msec-note">Offline matches against bots still work.</p>
        </section>`;
    }
    return `
      <section class="msec msec-gate">
        <h2 class="msec-label"><b>${num}</b>Sign in to play online</h2>
        <p class="gate-big">Online play uses your Senevon account.</p>
        <p class="msec-note">It’s the same account as games.senevon.in. No account yet? Create one there and you’ll come straight back here, signed in.</p>
      </section>`;
  }

  private dailyButtonHtml(): string {
    const day = today();
    const best = progress.profile.best[`daily:${day}`];
    const fmt = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
    return `<button id="btn-daily" class="btn btn-daily"><b>Daily Lake</b><span>${best ? `your best ${fmt(best)}` : 'same lake for everyone today'}</span><span class="arrow">→</span></button>`;
  }

  /** This week's three challenges with progress */
  private weeklyHtml(): string {
    const p = progress.profile;
    const week = weekId();
    const base = p.weekly.week === week ? p.weekly.base : p.stats;
    const done = p.weekly.week === week ? p.weekly.done : [];
    return `
      <section class="weekly">
        <span class="field-label">This week · codex ${codexCount(p.codex)}/${CODEX_TOTAL}</span>
        <ul>${weeklyChallenges(week)
          .map((c) => {
            const n = Math.min(c.target, Math.max(0, p.stats[c.stat] - base[c.stat]));
            const complete = done.includes(c.id);
            return `<li class="${complete ? 'done' : ''}"><span>${this.esc(c.text)}</span><i style="--p:${Math.round(((complete ? c.target : n) / c.target) * 100)}%"></i><b>${complete ? '✓' : `${n}/${c.target}`}</b></li>`;
          })
          .join('')}</ul>
      </section>`;
  }

  private offlineConfigHtml(): string {
    return `
      ${this.weeklyHtml()}
      <section class="msec msec-mode">
        <h2 class="msec-label"><b>01</b>Mode</h2>
        <div class="tile-grid">
          ${MODE_INFO.map(
            (m) => `
            <button class="tile mode-pill ${m.id === this.selectedMode ? 'active' : ''}" data-mode="${m.id}">
              <span class="tile-title">${m.name}</span>
              <span class="tile-desc">${m.desc}</span>
            </button>`
          ).join('')}
        </div>
      </section>

      <section class="msec msec-course">
        <h2 class="msec-label"><b>02</b>Course</h2>
        <div class="tile-grid cols-4">
          ${MAP_SUMMARIES.map(
            (m) => `
            <button class="tile map-tile ${m.id === this.selectedMap ? 'active' : ''}" data-map="${m.id}" title="${this.esc(m.description)}">
              <span class="tile-title">${m.name}${(() => {
                const medal = progress.profile.medals[`${m.id}:${this.selectedMode}`];
                return medal ? ` <i class="medal ${medal}" title="${medal} medal"></i>` : '';
              })()}</span>
              <span class="tile-meta">${this.diffBars(m.difficulty)}</span>
            </button>`
          ).join('')}
        </div>
      </section>

      <section class="msec msec-opp">
        <h2 class="msec-label"><b>03</b>Opponents</h2>
        <div class="opponents">
          <div>
            <span class="field-label">AI Bots</span>
            <div class="segmented">
              ${[1, 2, 3, 4, 5, 6, 7]
                .map((n) => `<button class="seg mono ${n === this.botCount ? 'active' : ''}" data-bots="${n}">${n}</button>`)
                .join('')}
            </div>
          </div>
          <div>
            <span class="field-label">Skill</span>
            <div class="segmented">
              ${(['easy', 'normal', 'hard'] as BotDifficulty[])
                .map((d) => `<button class="seg ${d === this.botDifficulty ? 'active' : ''}" data-diff="${d}">${d[0].toUpperCase() + d.slice(1)}</button>`)
                .join('')}
            </div>
          </div>
        </div>
      </section>`;
  }

  private onlinePanelHtml(): string {
    if (this.onlineGate() !== 'ok') return this.gatePanelHtml();
    return `
      <section class="msec msec-info">
        <h2 class="msec-label"><b>02</b>How matching works</h2>
        <ol class="steps">
          <li><b>Match</b><span>You join players who are searching right now.</span></li>
          <li><b>30s</b><span>The room waits up to 30 seconds for more players. A full room starts at once.</span></li>
          <li><b>Bots</b><span>Empty seats go to bots, so you never wait longer than that.</span></li>
        </ol>
        <p class="msec-note">Mode and course change every match · up to 8 players</p>
      </section>`;
  }

  private roomSummary(): string {
    const mode = MODE_INFO.find((m) => m.id === this.selectedMode)?.name ?? '';
    const map = MAP_SUMMARIES.find((m) => m.id === this.selectedMap)?.name ?? '';
    return `<b>${this.esc(mode)}</b> · ${this.esc(map)} · ${this.botCount} bots`;
  }

  private joinGroupHtml(): string {
    return `
      <div class="join-big">
        <input id="inp-join-code" type="text" maxlength="4" placeholder="CODE" autocomplete="off" spellcheck="false" value="${this.esc(this.joinCodeInput)}" aria-label="Room code" />
        <button id="btn-join-room" class="btn">Join <span class="arrow">→</span></button>
      </div>`;
  }

  private roomPanelHtml(): string {
    if (this.onlineGate() !== 'ok') return this.gatePanelHtml();
    return `
      <section class="msec msec-join">
        <h2 class="msec-label"><b>03</b>Join a room</h2>
        ${this.joinGroupHtml()}
        <p class="msec-note">Enter the 4-character code from the room’s host.</p>
      </section>
      <section class="msec msec-create">
        <h2 class="msec-label"><b>+</b>Or create one</h2>
        <p class="room-summary">${this.roomSummary()}</p>
        <p class="msec-note">Change the mode, course and bots in the lobby, share the code, then start when everyone is in.</p>
      </section>`;
  }

  private renderMenu(): void {
    if (this.compact) {
      this.renderCompactMenu();
      return;
    }
    const pt = PLAY_TYPES.find((p) => p.id === this.playType)!;
    const config =
      this.playType === 'offline' ? this.offlineConfigHtml() : this.playType === 'online' ? this.onlinePanelHtml() : this.roomPanelHtml();

    this.root.innerHTML = `
      <div class="screen menu-screen interactive">
        <div class="sheet menu-sheet ${this.enterClass()}">
          <nav class="play-tabs" role="tablist" aria-label="Play type">
            ${PLAY_TYPES.map(
              (p) => `
              <button class="play-tab ${p.id === this.playType ? 'active' : ''}" data-play="${p.id}" role="tab" aria-selected="${p.id === this.playType}">
                <b>${p.num}</b><span class="pt-name">${p.name}</span><span class="pt-desc">${p.desc}</span>
              </button>`
            ).join('')}
            <div class="play-tabs-end">${this.accountHtml()}</div>
          </nav>

          <aside class="menu-hero">
            <div class="hero-top">
              <div class="eyebrow">3D Multiplayer · Lake Crossing</div>
              <div class="head-actions">${this.togglesHtml()}</div>
            </div>

            <h1 class="hero-mark">
              <span class="hero-line"><img class="hero-logo" src="/logo.png" alt="" />Coco</span>
              <span class="hero-line">Land</span>
              <em>/ Crossing</em>
            </h1>
            <p class="hero-sub">${pt.sub}</p>

            <div class="hero-explorer">
              <label class="msec-label" for="inp-name"><b>00</b>Explorer</label>
              <div class="explorer-row">${this.nameAndColorHtml()}</div>
            </div>
            ${this.loadoutHtml(false)}

            <div class="hero-cta">
              ${this.ctaHtml('btn-xl')}
              ${this.playType === 'offline' ? this.dailyButtonHtml() : ''}
              ${this.errorMessage ? `<div class="error-toast">${this.esc(this.errorMessage)}</div>` : ''}
            </div>
          </aside>

          <main class="menu-config is-${this.playType}">${config}</main>
        </div>
      </div>
    `;

    this.bindCommonMenuEvents();
  }

  /**
   * One-screen phone menu: tabs in the header, short labels, and the call to action pinned
   * to the bottom so it is always inside the viewport.
   */
  private renderCompactMenu(): void {
    const short: Record<string, string> = {
      race_survival: 'Race',
      respawn_rush: 'Rush',
      last_survivor: 'Survivor',
      coop: 'Co-op',
    };
    const dots = (label: string) => {
      const level = DIFF_LEVEL[label] ?? 0;
      return `<span class="cdots d${level}">${[1, 2, 3, 4].map((i) => `<i class="${i <= level ? 'on' : ''}"></i>`).join('')}</span>`;
    };
    const modeDesc = MODE_INFO.find((m) => m.id === this.selectedMode)?.desc ?? '';
    const gate = this.onlineGate();

    let body: string;
    if (this.playType === 'offline') {
      body = `
          <div class="cbody">
            <div class="ccol">
              <div class="crow">${this.nameAndColorHtml().replace('class="swatch-row"', 'class="swatch-row cswatches"')}</div>${this.loadoutHtml(true)}
              <div class="segmented cseg">
                ${MODE_INFO.map((m) => `<button class="seg mode-pill ${m.id === this.selectedMode ? 'active' : ''}" data-mode="${m.id}">${short[m.id]}</button>`).join('')}
              </div>
              <div class="chint">${this.esc(modeDesc)}</div>
              <div class="cbots">
                <div class="segmented cseg">
                  ${[1, 2, 4, 7].map((n) => `<button class="seg mono ${n === this.botCount ? 'active' : ''}" data-bots="${n}">${n}</button>`).join('')}
                </div>
                <div class="segmented cseg">
                  ${(['easy', 'normal', 'hard'] as BotDifficulty[])
                    .map((d) => `<button class="seg ${d === this.botDifficulty ? 'active' : ''}" data-diff="${d}">${d[0].toUpperCase()}</button>`)
                    .join('')}
                </div>
              </div>
            </div>
            <div class="ccol cmaps">
              ${MAP_SUMMARIES.map(
                (m) => `<button class="cmap map-tile ${m.id === this.selectedMap ? 'active' : ''}" data-map="${m.id}"><span>${m.name.replace('The ', '')}</span>${dots(m.difficulty)}</button>`
              ).join('')}
            </div>
          </div>`;
    } else if (gate !== 'ok') {
      body = `
          <div class="cbody cbody-one">
            <div class="cgate">
              <b>${gate === 'unconfigured' ? 'Online isn’t set up on this build.' : 'Sign in to play online'}</b>
              <span>${gate === 'unconfigured' ? 'Offline matches still work.' : 'Uses your Senevon account (games.senevon.in). No account? Create one there and you’ll come right back.'}</span>
            </div>
          </div>`;
    } else if (this.playType === 'online') {
      body = `
          <div class="cbody">
            <div class="ccol"><div class="crow">${this.nameAndColorHtml().replace('class="swatch-row"', 'class="swatch-row cswatches"')}</div>${this.loadoutHtml(true)}</div>
            <ol class="steps csteps">
              <li><b>Match</b><span>Join players searching now</span></li>
              <li><b>30s</b><span>Waits for more players</span></li>
              <li><b>Bots</b><span>Fill the empty seats</span></li>
            </ol>
          </div>`;
    } else {
      body = `
          <div class="cbody">
            <div class="ccol">
              <div class="crow">${this.nameAndColorHtml().replace('class="swatch-row"', 'class="swatch-row cswatches"')}</div>${this.loadoutHtml(true)}
              <div class="chint">New room: ${this.roomSummary()}</div>
            </div>
            <div class="ccol">
              <span class="field-label">Join with a code</span>
              ${this.joinGroupHtml()}
            </div>
          </div>`;
    }

    this.root.innerHTML = `
      <div class="screen compact-screen interactive">
        <div class="csheet ${this.enterClass()}">
          <header class="chead">
            <h1 class="cmark"><img class="logo-mark" src="/logo.png" alt="" />CocoLand</h1>
            <div class="segmented ctabs" role="tablist" aria-label="Play type">
              ${PLAY_TYPES.map((p) => `<button class="seg ${p.id === this.playType ? 'active' : ''}" data-play="${p.id}" role="tab" aria-selected="${p.id === this.playType}">${p.name}</button>`).join('')}
            </div>
            <div class="head-actions">${this.togglesHtml(true)}</div>
          </header>
          ${body}
          <footer class="cfoot">
            ${this.ctaHtml('btn-lg', true)}
            ${this.playType === 'offline' ? '<button id="btn-daily" class="btn">Daily</button>' : ''}
            <div class="cacct">${this.accountHtml()}</div>
          </footer>
          ${this.errorMessage ? `<div class="error-toast cerror">${this.esc(this.errorMessage)}</div>` : ''}
        </div>
      </div>
    `;

    this.bindCommonMenuEvents();
  }

  private bindCommonMenuEvents(): void {
    const nameInput = this.root.querySelector('#inp-name') as HTMLInputElement | null;
    nameInput?.addEventListener('input', () => {
      this.playerName = nameInput.value;
      this.nameEdited = true;
    });

    const bindPick = (selector: string, apply: (el: HTMLElement) => void) => {
      this.root.querySelectorAll<HTMLElement>(selector).forEach((el) => {
        el.addEventListener('click', () => {
          apply(el);
          this.renderMenu();
        });
      });
    };
    bindPick('[data-play]', (el) => {
      this.playType = el.dataset.play as PlayType;
      this.errorMessage = '';
    });
    bindPick('.swatch', (el) => (this.playerColor = el.dataset.color || AVATAR_COLORS[0]));
    bindPick('[data-weapon]', (el) => progress.setWeapon(el.dataset.weapon as WeaponId));
    bindPick('.mode-pill', (el) => (this.selectedMode = el.dataset.mode as GameMode));
    bindPick('.map-tile', (el) => (this.selectedMap = el.dataset.map as MapId));
    bindPick('[data-bots]', (el) => (this.botCount = Number(el.dataset.bots)));
    bindPick('[data-diff]', (el) => (this.botDifficulty = el.dataset.diff as BotDifficulty));

    const joinInp = this.root.querySelector('#inp-join-code') as HTMLInputElement | null;
    joinInp?.addEventListener('input', () => {
      joinInp.value = joinInp.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
      this.joinCodeInput = joinInp.value;
    });
    joinInp?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') (this.root.querySelector('#btn-join-room') as HTMLButtonElement | null)?.click();
    });

    this.root.querySelector('#btn-mute')?.addEventListener('click', () => {
      this.muted = this.handlers.onToggleMute();
      this.renderMenu();
    });

    this.root.querySelector('#btn-quality')?.addEventListener('click', () => {
      this.highQuality = this.handlers.onToggleQuality();
      document.documentElement.classList.toggle('gfx-high', this.highQuality);
      this.renderMenu();
    });

    for (const id of ['#btn-sign-in', '#btn-sign-in-cta']) {
      this.root.querySelector(id)?.addEventListener('click', () => account.signIn());
    }
    this.root.querySelector('#btn-sign-out')?.addEventListener('click', () => void account.signOut());

    const name = () => this.playerName.trim() || 'Explorer';

    this.root.querySelector('#btn-play-offline')?.addEventListener('click', () => {
      this.handlers.onStartOffline({
        playerName: name(),
        playerColor: this.playerColor,
        mode: this.selectedMode,
        mapId: this.selectedMap,
        botCount: this.botCount,
        botDifficulty: this.botDifficulty,
        weapon: progress.weapon,
      });
    });

    this.root.querySelector('#btn-daily')?.addEventListener('click', () => {
      const day = today();
      this.handlers.onStartOffline({
        playerName: name(),
        playerColor: this.playerColor,
        mode: 'respawn_rush',
        mapId: 'procedural',
        botCount: 4,
        botDifficulty: 'normal',
        weapon: progress.weapon,
        daily: day,
        seed: dailySeed(day),
      });
    });

    this.root.querySelector('#btn-quick-play')?.addEventListener('click', () => {
      this.errorMessage = '';
      this.handlers.onQuickPlay(name(), this.playerColor);
    });

    this.root.querySelector('#btn-create-private')?.addEventListener('click', () => {
      this.errorMessage = '';
      this.handlers.onCreateRoom({
        name: name(),
        color: this.playerColor,
        mode: this.selectedMode,
        mapId: this.selectedMap,
        botCount: this.botCount,
        botDifficulty: this.botDifficulty,
      });
    });

    this.root.querySelector('#btn-join-room')?.addEventListener('click', () => {
      if (this.joinCodeInput.trim().length !== 4) {
        this.setError('Room codes are 4 characters.');
        return;
      }
      this.errorMessage = '';
      this.handlers.onJoinRoom(this.joinCodeInput.trim().toUpperCase(), name(), this.playerColor);
    });
  }

  // ================================================================== queue (online multiplayer)

  public showQueue(queue: QueueState): void {
    const first = this.screen !== 'queue';
    this.screen = 'queue';
    this.queue = queue;
    this.errorMessage = '';
    this.renderQueue();
    if (first) {
      this.stopQueueTimer();
      this.queueTimer = window.setInterval(() => this.tickQueue(), 250);
    }
  }

  private stopQueueTimer(): void {
    window.clearInterval(this.queueTimer);
    this.queueTimer = 0;
  }

  private queueClock(): string {
    const q = this.queue;
    if (!q || q.phase === 'searching' || !q.closesAt) return '';
    const s = Math.max(0, Math.ceil((q.closesAt - Date.now()) / 1000));
    return `0:${String(s).padStart(2, '0')}`;
  }

  private tickQueue(): void {
    const el = this.root.querySelector('#queue-time');
    const text = this.queueClock();
    if (el && text && el.textContent !== text) el.textContent = text;
  }

  private renderQueue(): void {
    const q = this.queue!;
    const gathering = q.phase === 'gathering';
    const mode = MODE_INFO.find((m) => m.id === q.mode)?.name;
    const map = MAP_SUMMARIES.find((m) => m.id === q.mapId)?.name;
    const seats = 8;
    const rows = q.players
      .map(
        (p) => `
        <li class="${p.id === this.localPlayerId ? 'me' : ''}">
          <span class="swatch-bar" style="background:${p.color}"></span>${this.esc(p.name)}${p.isHost ? '<span class="tag">Host</span>' : ''}
        </li>`
      )
      .join('');

    this.root.innerHTML = `
      <div class="screen interactive">
        <div class="sheet queue-sheet ${this.enterClass()}">
          <header class="queue-head">
            <div class="eyebrow">02 · Online multiplayer · Public match</div>
            <button id="btn-queue-cancel" class="btn">Cancel</button>
          </header>

          <div class="queue-main">
            <div class="queue-clock">
              <span class="queue-k">${gathering ? 'Match starts in' : 'Looking for players'}</span>
              ${
                gathering
                  ? `<b id="queue-time" class="queue-time">${this.queueClock()}</b>`
                  : `<b class="queue-time searching">Search<span class="queue-dots"><i></i><i></i><i></i></span></b>`
              }
              <p class="queue-note">${gathering ? 'Bots take the empty seats when the timer ends. A full room starts right away.' : 'Joining a room with other players, or opening one for them.'}</p>
            </div>

            <div class="queue-side">
              ${
                gathering
                  ? `<div class="queue-picks">
                <div><span class="field-label">Mode</span><b>${this.esc(mode ?? '—')}</b></div>
                <div><span class="field-label">Course</span><b>${this.esc(map ?? '—')}</b></div>
              </div>`
                  : ''
              }
              <div class="queue-roster">
                <span class="field-label">Players · ${q.players.length}/${seats}</span>
                <ol>${rows}${'<li class="empty">Open seat</li>'.repeat(Math.max(0, Math.min(3, seats - q.players.length)))}</ol>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
    this.root.querySelector('#btn-queue-cancel')?.addEventListener('click', () => this.handlers.onCancelQueue());
  }

  public setLocalPlayerId(id: string | null): void {
    this.localPlayerId = id;
  }

  private renderLobby(): void {
    if (!this.lobby) return;
    const isHost = this.lobby.players.some((p) => p.id === this.localPlayerId && p.isHost);
    const dis = isHost ? '' : 'disabled';

    this.root.innerHTML = `
      <div class="screen interactive">
        <div class="sheet sheet-narrow ${this.enterClass()}">
          <header class="sheet-head">
            <div>
              <div class="eyebrow">Private room · ${this.lobby.players.length}/8 · share the code</div>
              <h1 class="wordmark">Lobby</h1>
            </div>
            <button id="btn-leave-lobby" class="btn btn-sm btn-danger">Leave</button>
          </header>

          <div class="code-block">
            <div>
              <span class="field-label" style="margin-bottom:4px;">Room code</span>
              <span class="code-value">${this.esc(this.lobby.code)}</span>
            </div>
            <button id="btn-copy-code" class="btn btn-sm">Copy</button>
          </div>

          <div class="lobby-grid">
            <div>
              <span class="field-label">Explorers</span>
              <div class="roster-list">
                ${this.lobby.players
                  .map(
                    (p) => `
                  <div class="roster-item">
                    <span><span class="swatch-bar" style="background:${p.color}"></span>${this.esc(p.name)}</span>
                    ${p.isHost ? '<span class="tag warn">Host</span>' : '<span class="tag ok">Ready</span>'}
                  </div>`
                  )
                  .join('')}
              </div>
            </div>

            <div class="stack">
              <span class="field-label" style="margin:0;">Settings ${isHost ? '' : '· host controlled'}</span>
              <div>
                <label class="field-label" for="lob-mode">Mode</label>
                <select id="lob-mode" ${dis}>
                  ${MODE_INFO.map((m) => `<option value="${m.id}" ${m.id === this.lobby!.mode ? 'selected' : ''}>${m.name}</option>`).join('')}
                </select>
              </div>
              <div>
                <label class="field-label" for="lob-map">Course</label>
                <select id="lob-map" ${dis}>
                  ${MAP_SUMMARIES.map((m) => `<option value="${m.id}" ${m.id === this.lobby!.mapId ? 'selected' : ''}>${m.name} — ${m.difficulty}</option>`).join('')}
                </select>
              </div>
              <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
                <div>
                  <label class="field-label" for="lob-bots">Bot fill</label>
                  <select id="lob-bots" ${dis}>
                    ${[0, 1, 2, 3, 4, 5, 6, 7].map((n) => `<option value="${n}" ${n === this.lobby!.botCount ? 'selected' : ''}>${n}</option>`).join('')}
                  </select>
                </div>
                <div>
                  <label class="field-label" for="lob-diff">Bot skill</label>
                  <select id="lob-diff" ${dis}>
                    ${(['easy', 'normal', 'hard'] as BotDifficulty[])
                      .map((d) => `<option value="${d}" ${d === this.lobby!.botDifficulty ? 'selected' : ''}>${d[0].toUpperCase() + d.slice(1)}</option>`)
                      .join('')}
                  </select>
                </div>
              </div>
            </div>
          </div>

          <footer class="sheet-foot">
            ${
              isHost
                ? `<button id="btn-start-online" class="btn btn-primary btn-lg btn-block">Start match <span class="arrow">→</span></button>`
                : `<div class="waiting">Waiting for host to start</div>`
            }
            ${this.errorMessage ? `<div class="error-toast">${this.esc(this.errorMessage)}</div>` : ''}
          </footer>
        </div>
      </div>
    `;

    this.root.querySelector('#btn-leave-lobby')?.addEventListener('click', () => {
      this.handlers.onLeaveLobby();
    });

    this.root.querySelector('#btn-copy-code')?.addEventListener('click', () => {
      navigator.clipboard?.writeText(this.lobby!.code).catch(() => {});
      const btn = this.root.querySelector('#btn-copy-code');
      if (btn) btn.textContent = 'Copied';
    });

    if (isHost) {
      const pushUpdate = () => {
        const mode = (this.root.querySelector('#lob-mode') as HTMLSelectElement).value as GameMode;
        const mapId = (this.root.querySelector('#lob-map') as HTMLSelectElement).value as MapId;
        const botCount = Number((this.root.querySelector('#lob-bots') as HTMLSelectElement).value);
        const botDifficulty = (this.root.querySelector('#lob-diff') as HTMLSelectElement).value as BotDifficulty;
        this.handlers.onUpdateLobby({ mode, mapId, botCount, botDifficulty });
      };
      ['#lob-mode', '#lob-map', '#lob-bots', '#lob-diff'].forEach((sel) => {
        this.root.querySelector(sel)?.addEventListener('change', pushUpdate);
      });
      this.root.querySelector('#btn-start-online')?.addEventListener('click', () => {
        this.handlers.onStartOnlineMatch();
      });
    }
  }

  private renderHudSkeleton(): void {
    this.root.innerHTML = `
      <div class="danger-vignette" id="hud-danger"></div>
      <div class="hud-layer ${this.touchMode ? 'touch-hud' : ''}">
        <div class="hud-top">
          <div class="hud-left" data-hz="tl">
            <div class="hud-id">
              <img class="hud-logo" src="/logo.png" alt="CocoLand" />
              <div class="hud-panel hud-mode">
                <span class="k" id="hud-mode-k">Mode</span>
                <span class="v" id="hud-mode">Loading…</span>
              </div>
            </div>
            <div class="hud-panel hud-health" id="hud-health">
              <div class="row"><span>Health</span><b id="hud-health-v">100</b></div>
              <div class="health-bar" id="hud-health-bar"><div></div></div>
              <div class="deep-one" id="hud-deep-one"></div>
            </div>
            <div class="hud-panel hud-relics" id="hud-relics" hidden>
              <div class="row"><span>Relics</span><b id="hud-relics-v">0/3</b></div>
              <div class="relic-gems" id="hud-relic-gems"></div>
              <div class="relic-gate" id="hud-relic-gate">Gate sealed</div>
            </div>
          </div>
          <div class="hud-panel hud-clock" data-hz="tc">
            <div class="hud-clock-row">
              <span>Start</span>
              <span class="hud-time" id="hud-timer">0:00</span>
              <span>Finish</span>
            </div>
            <div class="progress-track" id="hud-progress"><div class="progress-fill" id="hud-progress-fill"></div></div>
          </div>
          <div class="hud-right interactive" data-hz="tr">
            <div class="hud-panel hud-stat" id="hud-alive"></div>
            <button id="hud-exit" class="icon-btn danger" aria-label="Exit match">${ICON_CLOSE}</button>
          </div>
        </div>

        <div class="hud-center" data-hz="c">
          <div id="hud-banner-area"></div>
          <div class="danger-text" id="hud-danger-text"></div>
          <div class="combo" id="hud-combo" hidden><b>0</b><span>combo</span></div>
          <div class="hitmark" id="hud-hit" aria-hidden="true"></div>
          ${this.touchMode ? '' : `<button id="hud-lock" class="lock-prompt">${ICON_MOUSE}Click to lock mouse &amp; play</button>`}
          <div class="crosshair"></div>
        </div>

        <div class="hud-bottom">
          ${
            this.touchMode
              ? '<span></span>'
              : `<div class="keys-dock" data-hz="bl">
            <div class="hud-panel keys" id="hud-keys" hidden>
            <div class="keys-row">
              <span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> Move</span>
              <span><kbd>Space</kbd> Jump</span>
              <span><kbd>Shift</kbd> Sprint</span>
              <span><kbd>E</kbd> Shove</span>
              <span><kbd>RMB</kbd> Aim (hold)</span>
              <span><kbd>LMB</kbd> / <kbd>Q</kbd> Fire</span>
              <span><kbd>1</kbd>–<kbd>6</kbd> / wheel Switch weapon</span>
              <span><kbd>V</kbd> View</span>
              <span><kbd>Tab</kbd> Scores</span>
              <span><kbd>R</kbd> Retry (offline)</span>
            </div>
            <div class="keys-tip">
              <span><i class="tip-red"></i>Red ring — monster strike, move or jump</span>
              <span><i class="tip-teal"></i>Glowing stones dive under</span>
              <span><i class="tip-red"></i>Never wake what's below</span>
            </div>
            </div>
            <button id="hud-help" class="icon-btn help-btn interactive" aria-expanded="false" aria-controls="hud-keys" title="Controls (H)">?<kbd>H</kbd></button>
          </div>`
          }
          ${
            this.touchMode
              ? ''
              : `<div class="hud-actions interactive" data-hz="br">
            <div class="hud-panel shove-meter">
              <div class="row"><span>Shove</span><b id="hud-shove">Ready</b></div>
              <div class="meter" id="hud-shove-meter"><div></div></div>
            </div>
            <div class="hud-panel shove-meter harpoon-meter" id="hud-weapon-panel">
              <div class="row"><span id="hud-weapon-name">Harpoon</span><b id="hud-harpoon">Ready</b></div>
              <div class="meter" id="hud-harpoon-meter"><div></div></div>
              <div class="arsenal" id="hud-arsenal"></div>
            </div>
            <button id="hud-cam" class="icon-btn cam-btn">${ICON_EYE}<span id="hud-cam-label">${this.cameraMode === 'first' ? '1st' : '3rd'}</span><kbd>V</kbd></button>
          </div>`
          }
        </div>
      </div>
      <div id="hud-scoreboard" class="scoreboard-modal" style="display:none;"></div>
    `;

    const q = (sel: string) => (this.root.querySelector(sel) as HTMLElement | null) ?? undefined;
    this.hudEls = {
      modeKey: q('#hud-mode-k'),
      modeInfo: q('#hud-mode'),
      timer: q('#hud-timer'),
      alive: q('#hud-alive'),
      progressTrack: q('#hud-progress'),
      progressFill: q('#hud-progress-fill'),
      bannerArea: q('#hud-banner-area'),
      shoveStatus: q('#hud-shove'),
      shoveMeter: q('#hud-shove-meter'),
      camBadge: q('#hud-cam'),
      camLabel: q('#hud-cam-label'),
      lockPrompt: q('#hud-lock'),
      scoreboard: q('#hud-scoreboard'),
      danger: q('#hud-danger'),
      dangerText: q('#hud-danger-text'),
      combo: q('#hud-combo'),
      health: q('#hud-health'),
      healthValue: q('#hud-health-v'),
      healthBar: q('#hud-health-bar'),
      deepOne: q('#hud-deep-one'),
      harpoonStatus: q('#hud-harpoon'),
      harpoonMeter: q('#hud-harpoon-meter'),
      relics: q('#hud-relics'),
      relicsValue: q('#hud-relics-v'),
      relicGems: q('#hud-relic-gems'),
      relicGate: q('#hud-relic-gate'),
    };
    this.lastHealth = PLAYER_MAX_HEALTH;
    this.lastRelicKey = '';
    this.lastCombo = 0;
    this.aimingShown = false;
    this.lastArsenalKey = '';
    this.markers.clear();
    this.lastBannerHtml = '';
    this.lastAliveHtml = '';

    this.hudEls.lockPrompt?.addEventListener('click', () => {
      this.handlers.onRequestPointerLock();
    });
    this.hudEls.camBadge?.addEventListener('click', () => {
      const m = this.handlers.onToggleCamera();
      this.setCameraMode(m);
    });
    this.root.querySelector('#hud-exit')?.addEventListener('click', () => {
      this.handlers.onExitMatch();
    });
    this.root.querySelector('#hud-help')?.addEventListener('click', () => this.toggleControls());
    // the banner is rebuilt as it changes, so its Leave button is handled here
    this.hudEls.bannerArea?.addEventListener('click', (e) => {
      if ((e.target as Element | null)?.closest?.('#hud-leave')) this.handlers.onExitMatch();
    });
  }

  private hitTimer = 0;
  private aimingShown = false;
  /** The crosshair only shows in aim mode (right mouse held / AIM button on) */
  public setAiming(on: boolean): void {
    if (on === this.aimingShown) return;
    this.aimingShown = on;
    this.root.querySelector('.crosshair')?.classList.toggle('show', on);
  }
  /** Your shot left the barrel: a lime ✕ when it struck something, a faint pulse when it missed */
  public flashHit(hit: boolean): void {
    const el = this.root.querySelector<HTMLElement>('#hud-hit');
    if (!el) return;
    el.classList.remove('hit', 'miss');
    void el.offsetWidth;
    el.classList.add(hit ? 'hit' : 'miss');
    if (hit) SoundEngine.playUiClick();
    window.clearTimeout(this.hitTimer);
    this.hitTimer = window.setTimeout(() => el.classList.remove('hit', 'miss'), 260);
  }

  /** Tried to fire while reloading: the weapon meter shakes */
  public flashReload(): void {
    const el = this.root.querySelector<HTMLElement>('#hud-weapon-panel');
    if (!el) return;
    el.classList.remove('denied');
    void el.offsetWidth;
    el.classList.add('denied');
  }

  private lastArsenalKey = '';
  /** The weapons you carry, with their number keys; the one in hand lit up */
  private updateArsenal(local: PlayerState): void {
    const el = this.root.querySelector('#hud-arsenal');
    if (!el) return;
    const arsenal = local.arsenal ?? [];
    const key = `${arsenal.join()}|${local.weapon}`;
    if (key === this.lastArsenalKey) return;
    this.lastArsenalKey = key;
    const short: Record<string, string> = { harpoon: 'HRP', spear: 'SPR', bait: 'BAIT', shotgun: 'SG', flare: 'FLR', assault: 'AR' };
    el.innerHTML = arsenal.length > 1
      ? arsenal.map((w, i) => `<span class="${w === local.weapon ? 'on' : ''}" title="${weaponOf(w).name}"><b>${i + 1}</b>${short[w] ?? w}</span>`).join('')
      : '';
  }

  private lastCombo = 0;
  /** Combo counter: shows from 3 clean landings, pops on each one */
  private updateCombo(local: PlayerState | undefined): void {
    const el = this.hudEls.combo;
    if (!el) return;
    const n = local?.status === 'alive' ? local.combo : 0;
    if (n === this.lastCombo) return;
    const grew = n > this.lastCombo;
    this.lastCombo = n;
    el.hidden = n < 3;
    if (n < 3) return;
    el.firstElementChild!.textContent = `×${n}`;
    el.classList.toggle('hot', n >= 10);
    if (grew) {
      el.classList.remove('pop');
      void el.offsetWidth;
      el.classList.add('pop');
    }
  }

  /** Relic gems + gate state for the local player */
  private lastRelicKey = '';
  private updateRelicHud(state: SimulationState, local: PlayerState | undefined): void {
    const els = this.hudEls;
    const need = relicsRequired(state);
    const total = state.map.relics?.length ?? 0;
    if (!els.relics) return;
    els.relics.hidden = need === 0 || !local;
    if (need === 0 || !local) return;
    const have = relicCount(local);
    const open = gateOpen(state, local);
    const key = `${local.relicMask}|${open}|${relicsNeeded(state, local)}`;
    if (key === this.lastRelicKey) return;
    this.lastRelicKey = key;
    if (els.relicsValue) els.relicsValue.textContent = `${Math.min(have, need)}/${need}${have > need ? ` +${have - need}` : ''}`;
    if (els.relicGems) {
      els.relicGems.innerHTML = Array.from({ length: total }, (_, i) => `<i class="${local.relicMask & (1 << i) ? 'on' : ''}"></i>`).join('');
    }
    if (els.relicGate) {
      els.relicGate.textContent = open ? 'Gate open · reach the shore' : `Gate sealed · ${relicsNeeded(state, local)} more`;
      els.relicGate.classList.toggle('open', open);
    }
    els.relics.classList.toggle('open', open);
  }

  private updateHealthHud(state: SimulationState, local: PlayerState | undefined): void {
    const els = this.hudEls;
    if (!local) return;
    const hp = Math.max(0, Math.round(local.health));
    if (els.healthValue && els.healthValue.textContent !== String(hp)) els.healthValue.textContent = String(hp);
    if (els.healthBar) {
      const frac = local.health / PLAYER_MAX_HEALTH;
      (els.healthBar.firstElementChild as HTMLElement).style.transform = `scaleX(${Math.max(0, Math.min(1, frac)).toFixed(3)})`;
      els.healthBar.classList.toggle('low', frac <= 0.34);
      els.healthBar.classList.toggle('mid', frac > 0.34 && frac <= 0.67);
    }
    if (els.health && local.health < this.lastHealth - 1) {
      els.health.classList.remove('hurt');
      void els.health.offsetWidth; // restart the flash
      els.health.classList.add('hurt');
    }
    this.lastHealth = local.health;

    // How close the Deep One is: a warning, never a map marker
    if (els.deepOne) {
      const s = getSerpent(state);
      let label = '';
      let cls = '';
      if (s && local.status === 'alive') {
        const d = Math.hypot(s.x - local.x, s.z - local.z);
        const up = s.mode === 'rising' || s.mode === 'watching' || s.mode === 'sinking';
        if (up && d < SERPENT_PROVOKE_RANGE_UP) {
          label = 'It is up · do not throw';
          cls = 'up';
        } else if (d < SERPENT_PROVOKE_RANGE) {
          label = d < SERPENT_WATER_RANGE ? 'Something below you' : 'Something is near';
          cls = 'near';
        }
      }
      if (els.deepOne.textContent !== label) els.deepOne.textContent = label;
      els.deepOne.className = `deep-one ${cls}`;
    }

    if (els.harpoonStatus) {
      // magazine: rounds left, or the reload filling back up
      const w = weaponOf(local.weapon);
      const nameEl = this.root.querySelector('#hud-weapon-name');
      if (nameEl && nameEl.textContent !== w.name) nameEl.textContent = w.name;
      const reloading = local.reloadTimer > 0;
      const switching = local.switchTimer > 0;
      const label = switching ? 'Switching' : reloading ? 'Reloading' : `${local.ammo}/${MAG_SIZE}`;
      this.updateArsenal(local);
      const frac = reloading ? 1 - local.reloadTimer / RELOAD_TIME : local.ammo / MAG_SIZE;
      if (els.harpoonStatus.textContent !== label) els.harpoonStatus.textContent = label;
      els.harpoonStatus.classList.toggle('ready', !reloading && local.ammo > 0);
      els.harpoonStatus.classList.toggle('low', !reloading && local.ammo <= 3);
      if (els.harpoonMeter) {
        els.harpoonMeter.classList.toggle('ready', !reloading);
        els.harpoonMeter.classList.toggle('reloading', reloading);
        (els.harpoonMeter.firstElementChild as HTMLElement).style.transform = `scaleX(${Math.max(0, Math.min(1, frac)).toFixed(3)})`;
      }
    }
  }

  public updateHud(state: SimulationState, localId: string, scoreboardOpen: boolean, pointerLocked: boolean): void {
    if (this.screen !== 'hud') return;
    const local = state.players.find((p) => p.id === localId);
    const modeLabel = MODE_INFO.find((m) => m.id === state.mode)?.name ?? state.mode;
    const els = this.hudEls;

    if (els.modeInfo) {
      const text = state.mode === 'last_survivor' ? `Wave ${state.wave}` : state.map.name;
      if (els.modeInfo.textContent !== text) els.modeInfo.textContent = text;
      if (els.modeKey && els.modeKey.textContent !== modeLabel) els.modeKey.textContent = modeLabel;
    }

    if (els.timer) {
      let text: string;
      let cls = 'hud-time';
      if (state.phase === 'countdown') {
        text = `-${Math.ceil(state.countdownTimer)}`;
        cls += ' pending';
      } else if (state.phase === 'finishing') {
        text = state.finishingTimer.toFixed(1);
        cls += ' low';
      } else {
        const t = Math.max(0, Math.ceil(state.timeLeft));
        text = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
        if (t <= 15) cls += ' low';
      }
      if (els.timer.textContent !== text) els.timer.textContent = text;
      if (els.timer.className !== cls) els.timer.className = cls;
    }

    if (els.alive) {
      const alive = state.players.filter((p) => p.status === 'alive' || p.status === 'catching').length;
      const finished = state.players.filter((p) => p.status === 'finished').length;
      const bounty = local?.bounty ?? 0;
      const html = `<span class="s"><b>${alive}<small>/${state.players.length}</small></b>Alive</span><span class="s"><b>${finished}</b>Done</span><span class="s bounty"><b>★ ${bounty}</b>Bounty</span>`;
      if (html !== this.lastAliveHtml) {
        els.alive.innerHTML = html;
        this.lastAliveHtml = html;
      }
    }

    if (els.progressTrack) {
      const seen = new Set<string>();
      for (const p of state.players) {
        seen.add(p.id);
        let m = this.markers.get(p.id);
        if (!m) {
          m = document.createElement('div');
          m.className = 'progress-marker';
          m.style.background = p.color;
          m.title = p.name;
          els.progressTrack.appendChild(m);
          this.markers.set(p.id, m);
        }
        const pct = Math.max(0, Math.min(100, (p.z / state.map.courseLength) * 100));
        m.style.left = `${pct.toFixed(2)}%`;
        const isMe = p.id === localId;
        m.classList.toggle('me', isMe);
        m.classList.toggle('out', p.status === 'eliminated');
        m.style.zIndex = isMe ? '5' : '2';
        if (isMe && els.progressFill) {
          const best = Math.max(0, Math.min(100, (p.maxProgressZ / state.map.courseLength) * 100));
          els.progressFill.style.width = `${best.toFixed(2)}%`;
        }
      }
      for (const [id, m] of this.markers) {
        if (!seen.has(id)) {
          m.remove();
          this.markers.delete(id);
        }
      }
    }

    if (els.shoveStatus && local) {
      let label: string;
      let frac: number;
      if (state.mode === 'coop') {
        label = 'Off';
        frac = 0;
      } else if (local.shoveCooldown > 0) {
        label = `${local.shoveCooldown.toFixed(1)}s`;
        frac = 1 - local.shoveCooldown / SHOVE_COOLDOWN;
      } else {
        label = 'Ready';
        frac = 1;
      }
      if (els.shoveStatus.textContent !== label) els.shoveStatus.textContent = label;
      els.shoveStatus.classList.toggle('ready', label === 'Ready');
      if (els.shoveMeter) {
        els.shoveMeter.classList.toggle('ready', frac >= 1);
        (els.shoveMeter.firstElementChild as HTMLElement).style.transform = `scaleX(${Math.max(0, Math.min(1, frac)).toFixed(3)})`;
      }
    }

    this.updateHealthHud(state, local);
    this.updateRelicHud(state, local);
    this.updateCombo(local);

    if (els.lockPrompt) {
      els.lockPrompt.style.display = pointerLocked ? 'none' : 'inline-flex';
    }

    // Danger vignette while standing inside a telegraphed monster strike
    if (els.danger && els.dangerText) {
      let danger = 0;
      let locked = false;
      if (local && local.status === 'alive') {
        for (const m of state.monsters) {
          if (m.mode !== 'stalking') continue;
          const d = Math.hypot(local.x - m.strikeX, local.z - m.strikeZ);
          if (d > 1.8) continue;
          const progress = 1 - Math.max(0, m.actionTimer) / Math.max(0.01, m.strikeWindup);
          danger = Math.max(danger, 0.35 + progress * 0.65);
          if (m.actionTimer < 0.5) locked = true;
        }
      }
      let text = danger > 0 ? (locked ? 'Jump!' : 'Monster below — move') : '';
      let kind = '';
      const serpent = getSerpent(state);
      if (!text && local && local.status === 'alive' && serpent) {
        if (serpent.mode === 'watching' && Math.hypot(serpent.x - local.x, serpent.z - local.z) < 16) {
          text = serpent.targetPlayerId === localId ? "Don't move. It's looking at you." : 'It is watching';
          kind = 'deep';
        } else if (serpent.mode === 'rising' && serpent.targetPlayerId === localId) {
          text = 'Something is coming up';
          kind = 'deep';
        }
      }
      if (
        local &&
        local.status === 'catching' &&
        serpent &&
        (serpent.mode === 'striking' || serpent.mode === 'devouring') &&
        serpent.targetPlayerId === localId
      ) {
        text = 'It has you';
        kind = 'deep';
        danger = 1;
      }
      if (!text && local && local.status === 'alive') {
        // Standing on a vent that's about to erupt
        if (local.grounded && local.standingSlabId) {
          const def = state.map.slabs.find((d) => d.id === local.standingSlabId);
          if (def?.style === 'vent' && ventPhaseAt(def, state.elapsed) !== 'idle') {
            text = 'Vent erupting — get off';
            danger = Math.max(danger, 0.5);
          }
        }
        // Tidal wave closing in on you: jump it
        if (!text && state.map.tide) {
          const tide = tideAt(state.map, state.elapsed);
          if (tide.phase === 'warn') {
            text = `${tide.dir > 0 ? '→' : '←'} Tidal wave coming — get ready to jump`;
            kind = 'wind';
          } else if (tide.phase === 'sweep' && local.tideHit !== tide.index) {
            const ahead = (local.x - tide.front) * tide.dir;
            if (ahead > 0 && ahead < 40) {
              text = ahead < 12 ? 'Jump!' : `${tide.dir > 0 ? '→' : '←'} Wave · ${Math.round(ahead)} m`;
              kind = 'wind';
              locked = ahead < 12;
            }
          }
        }
        // The leviathan right behind you
        if (!text) {
          const bz = bossZAt(state);
          if (bz !== null && local.z - bz < 30) {
            text = `Leviathan · ${Math.max(0, Math.round(local.z - bz))} m behind — run`;
            kind = 'deep';
          }
        }
        // On the finish shore without the relics
        if (!text && local.standingSlabId === 'finish_shore' && !gateOpen(state, local)) {
          const more = relicsNeeded(state, local);
          text = `Gate sealed · find ${more} more relic${more === 1 ? '' : 's'}`;
          kind = 'wind';
        }
        // Storm gust telegraph
        if (!text && state.map.gust) {
          const g = gustAt(state.map, state.elapsed);
          if (g.phase !== 'none') {
            const arrow = g.dir > 0 ? '→' : '←';
            text = g.phase === 'warn' ? `${arrow} Gust incoming — brace` : `${arrow} ${arrow} Gust`;
            kind = 'wind';
          }
        }
      }
      if (kind === 'deep') danger = Math.max(danger, 0.75);
      els.danger.style.opacity = kind === 'wind' ? '0' : danger.toFixed(2);
      els.danger.classList.toggle('deep', kind === 'deep');
      if (els.dangerText.textContent !== text) els.dangerText.textContent = text;
      els.dangerText.classList.toggle('locked', locked);
      els.dangerText.classList.toggle('wind', kind === 'wind');
      els.dangerText.classList.toggle('deep', kind === 'deep');
    }

    if (els.bannerArea) {
      const now = performance.now();
      let html = '';
      if (state.phase === 'countdown') {
        const count = Math.ceil(state.countdownTimer);
        html = count > 0 ? `<div class="banner count" data-k="${count}">${count}</div>` : `<div class="banner count go">Go</div>`;
      } else if (now < this.bannerExpiry && this.bannerText) {
        html = `<div class="banner ${this.bannerTone}">${this.esc(this.bannerText)}</div>`;
      } else if (local?.status === 'respawning') {
        html = `<div class="banner danger">Caught<span class="sub-line">Respawn in <span class="mono" id="hud-respawn">${local.respawnTimer.toFixed(1)}</span>s</span></div>`;
      } else if (local?.status === 'finished' || local?.status === 'eliminated') {
        // done, but the race goes on until every player is done: watch, or leave
        const waiting = this.playersStillRacing(state);
        const switchHint = this.touchMode ? 'tap NEXT to switch' : '← / → to switch';
        const head =
          local.status === 'finished'
            ? `<div class="banner success">Crossed · ${this.ordinal(this.finishPlace(state, local.id))}`
            : `<div class="banner danger">Eliminated`;
        const sub = waiting > 0 ? `Waiting for <span class="mono" id="hud-wait">${waiting}</span> still racing · ${switchHint}` : 'Wrapping up';
        html = `${head}<span class="sub-line">${sub}</span><button id="hud-leave" class="banner-leave">Leave match</button></div>`;
      } else if (state.mode === 'last_survivor' && state.wave === 0) {
        html = `<div class="banner">Get onto the slabs<span class="sub-line">Shore sinks in <span class="mono" id="hud-wave">${Math.ceil(state.waveTimer)}</span>s</span></div>`;
      }
      // Rebuild only when the banner itself changes so entry animations play once;
      // live numbers inside it are patched in place.
      const key = html.replace(/<span class="mono" id="hud-(respawn|wave|wait)">[^<]*<\/span>/, '#');
      if (key !== this.lastBannerHtml) {
        els.bannerArea.innerHTML = html;
        this.lastBannerHtml = key;
      } else if (local?.status === 'respawning') {
        const el = els.bannerArea.querySelector('#hud-respawn');
        if (el) el.textContent = local.respawnTimer.toFixed(1);
      } else if (state.mode === 'last_survivor' && state.wave === 0) {
        const el = els.bannerArea.querySelector('#hud-wave');
        if (el) el.textContent = String(Math.ceil(state.waveTimer));
      } else {
        const el = els.bannerArea.querySelector('#hud-wait');
        const n = String(this.playersStillRacing(state));
        if (el && el.textContent !== n) el.textContent = n;
      }
    }

    if (els.scoreboard) {
      if (scoreboardOpen) {
        els.scoreboard.style.display = 'flex';
        const rows = [...state.players].sort((a, b) => b.maxProgressZ - a.maxProgressZ);
        els.scoreboard.innerHTML = `
          <div class="sheet">
            <div class="sheet-title"><span>Live standings</span><span class="mono" style="color:var(--text-3)">${modeLabel}</span></div>
            <div class="table-wrap">
              <table class="score-table">
                <thead><tr><th>#</th><th>Explorer</th><th>Status</th><th class="num">Progress</th><th class="num">Relics</th><th class="num">Bounty</th><th class="num">Catches</th></tr></thead>
                <tbody>
                  ${rows
                    .map(
                      (p, i) => `
                    <tr class="${p.id === localId ? 'me' : ''} ${i === 0 ? 'first' : ''}">
                      <td class="rank">${String(i + 1).padStart(2, '0')}</td>
                      <td><span class="swatch-bar" style="background:${p.color}"></span>${this.esc(p.name)}</td>
                      <td>${this.statusTag(p.status)}</td>
                      <td class="num">${Math.round(Math.max(0, Math.min(100, (p.maxProgressZ / state.map.courseLength) * 100)))}%</td>
                      <td class="num">${relicCount(p)}</td>
                      <td class="num">${p.bounty}</td>
                      <td class="num">${p.deaths}</td>
                    </tr>`
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
          </div>
        `;
      } else {
        els.scoreboard.style.display = 'none';
      }
    }
  }

  /** Show / hide the controls panel (the ? button, or H) */
  private toggleControls(): void {
    const panel = this.root.querySelector<HTMLElement>('#hud-keys');
    const btn = this.root.querySelector<HTMLElement>('#hud-help');
    if (!panel || !btn) return;
    panel.hidden = !panel.hidden;
    btn.setAttribute('aria-expanded', String(!panel.hidden));
    btn.classList.toggle('on', !panel.hidden);
  }

  /** Humans still on the course (what the race is waiting for); bots don't hold it open */
  private playersStillRacing(state: SimulationState): number {
    const humans = state.players.filter((p) => !p.isBot);
    return (humans.length ? humans : state.players).filter(
      (p) => p.status === 'alive' || p.status === 'catching' || p.status === 'respawning'
    ).length;
  }

  private finishPlace(state: SimulationState, id: string): number {
    const done = state.players.filter((p) => p.finishTime !== null).sort((a, b) => a.finishTime! - b.finishTime!);
    return Math.max(1, done.findIndex((p) => p.id === id) + 1);
  }

  private ordinal(n: number): string {
    const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th';
    return `${n}${s}`;
  }

  private statusTag(status: string): string {
    const tone: Record<string, string> = {
      alive: 'accent',
      catching: 'danger',
      respawning: 'warn',
      eliminated: 'danger',
      finished: 'ok',
    };
    return `<span class="tag ${tone[status] ?? ''}">${this.formatStatus(status)}</span>`;
  }

  private formatStatus(status: string): string {
    switch (status) {
      case 'alive':
        return 'Crossing';
      case 'catching':
        return 'Caught!';
      case 'respawning':
        return 'Respawning';
      case 'eliminated':
        return 'Eliminated';
      case 'finished':
        return 'Crossed!';
      default:
        return status;
    }
  }

  private esc(s: string): string {
    return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
  }
}
