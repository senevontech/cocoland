import { MAP_SUMMARIES } from '@shared/maps';
import type {
  BotDifficulty,
  GameMode,
  LobbyState,
  MapId,
  PlayerRanking,
  SimulationState,
} from '@shared/types';
import type { CameraViewMode } from '../engine/CameraController';
import { isTouchDevice } from '../game/TouchControls';

/** Online play needs the WebSocket server; static builds hide it unless VITE_ENABLE_ONLINE=true. */
const ONLINE_ENABLED = import.meta.env.DEV || import.meta.env.VITE_ENABLE_ONLINE === 'true';

export const AVATAR_COLORS = [
  '#38bdf8',
  '#f97316',
  '#10b981',
  '#f43f5e',
  '#a855f7',
  '#eab308',
  '#ec4899',
];

export const MODE_INFO: Array<{ id: GameMode; name: string; desc: string }> = [
  { id: 'race_survival', name: 'Race & Survival', desc: 'First to the shore wins. Touching water eliminates you!' },
  { id: 'respawn_rush', name: 'Respawn Rush', desc: 'Caught players respawn at checkpoints. Fastest time wins!' },
  { id: 'last_survivor', name: 'Last Survivor', desc: 'Slabs sink in waves as monsters speed up. Outlast all!' },
  { id: 'coop', name: 'Co-op Crossing', desc: 'Cross together! Checkpoints revive downed teammates.' },
];

export interface UIHandlers {
  onStartOffline: (opts: {
    playerName: string;
    playerColor: string;
    mode: GameMode;
    mapId: MapId;
    botCount: number;
    botDifficulty: BotDifficulty;
  }) => void;
  onQuickPlay: (name: string, color: string) => void;
  onCreateRoom: (opts: {
    name: string;
    color: string;
    isPublic: boolean;
    mode: GameMode;
    mapId: MapId;
    botCount: number;
    botDifficulty: BotDifficulty;
  }) => void;
  onJoinRoom: (code: string, name: string, color: string) => void;
  onUpdateLobby: (opts: {
    mode: GameMode;
    mapId: MapId;
    botCount: number;
    botDifficulty: BotDifficulty;
    isPublic: boolean;
  }) => void;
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
  private screen: 'menu' | 'lobby' | 'hud' | 'results' = 'menu';
  private playerName = 'Explorer';
  private playerColor = AVATAR_COLORS[0];
  private selectedMode: GameMode = 'race_survival';
  private selectedMap: MapId = 'emerald_lagoon';
  private botCount = 4;
  private botDifficulty: BotDifficulty = 'normal';
  private roomPublic = false;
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

  private hudEls: {
    timer?: HTMLElement;
    modeInfo?: HTMLElement;
    alive?: HTMLElement;
    progressTrack?: HTMLElement;
    bannerArea?: HTMLElement;
    shoveStatus?: HTMLElement;
    camBadge?: HTMLElement;
    lockPrompt?: HTMLElement;
    scoreboard?: HTMLElement;
    danger?: HTMLElement;
    dangerText?: HTMLElement;
  } = {};

  constructor(
    private readonly root: HTMLElement,
    private readonly handlers: UIHandlers
  ) {
    this.renderMenu();
  }

  public get currentScreen(): 'menu' | 'lobby' | 'hud' | 'results' {
    return this.screen;
  }

  public setError(message: string): void {
    this.errorMessage = message;
    if (this.screen === 'menu') this.renderMenu();
    else if (this.screen === 'lobby') this.renderLobby();
  }

  public setCameraMode(mode: CameraViewMode): void {
    this.cameraMode = mode;
    if (this.hudEls.camBadge) {
      this.hudEls.camBadge.textContent = mode === 'first' ? '1st Person [V]' : '3rd Person [V]';
    }
  }

  public showBanner(text: string, tone: 'info' | 'danger' | 'success' = 'info', durationMs = 1800): void {
    this.bannerText = text;
    this.bannerTone = tone;
    this.bannerExpiry = performance.now() + durationMs;
  }

  public showLobby(lobby: LobbyState, localPlayerId: string): void {
    this.lobby = lobby;
    this.localPlayerId = localPlayerId;
    this.errorMessage = '';
    this.screen = 'lobby';
    this.renderLobby();
  }

  public showHud(): void {
    this.screen = 'hud';
    this.errorMessage = '';
    this.renderHudSkeleton();
  }

  public showMenu(): void {
    this.screen = 'menu';
    this.lobby = null;
    this.renderMenu();
  }

  public showResults(
    winnerId: string | null,
    coopSuccess: boolean | null,
    reason: string,
    rankings: PlayerRanking[],
    isOnline: boolean
  ): void {
    this.screen = 'results';
    const winner = rankings.find((r) => r.id === winnerId);
    const headline =
      coopSuccess !== null
        ? coopSuccess
          ? 'CO-OP VICTORY!'
          : 'CO-OP DEFEAT'
        : winner
          ? `${winner.name} Wins!`
          : 'Match Complete';

    this.root.innerHTML = `
      <div class="screen-center interactive">
        <div class="panel" style="max-width:680px;">
          <div class="title-row">
            <div>
              <h1 class="brand-title">${this.esc(headline)}</h1>
              <p class="brand-sub">${this.esc(reason)}</p>
            </div>
          </div>

          <div class="card" style="margin-bottom:18px;">
            <table class="score-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Explorer</th>
                  <th>Status</th>
                  <th>Progress</th>
                  <th>Time / Survival</th>
                  <th>Catches</th>
                </tr>
              </thead>
              <tbody>
                ${rankings
                  .map(
                    (r) => `
                  <tr>
                    <td><strong>${r.rank}</strong></td>
                    <td>
                      <span class="roster-dot" style="background:${r.color}"></span>
                      ${this.esc(r.name)} ${r.isBot ? '<small style="color:#94a3b8">(BOT)</small>' : ''}
                    </td>
                    <td>${this.formatStatus(r.status)}</td>
                    <td>${r.progressPct}%</td>
                    <td>${r.finishTime !== null ? r.finishTime.toFixed(2) + 's' : r.survivalTime.toFixed(1) + 's'}</td>
                    <td>${r.deaths}</td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>

          <div class="btn-row">
            <button id="btn-play-again" class="btn btn-primary">${isOnline ? 'Return to Lobby' : 'Play Again'}</button>
            <button id="btn-back-menu" class="btn">Main Menu</button>
          </div>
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

  private renderMenu(): void {
    this.root.innerHTML = `
      <div class="screen-center interactive">
        <div class="panel">
          <div class="title-row">
            <div>
              <h1 class="brand-title">CocoLand: Lake Crossing</h1>
              <p class="brand-sub">Leap across safe slabs. Touching water immediately summons the lake monsters.</p>
            </div>
            <div class="icon-actions">
              <button id="btn-quality" class="btn btn-sm">Graphics: ${this.highQuality ? 'High' : 'Balanced'}</button>
              <button id="btn-mute" class="btn btn-sm">${this.muted ? 'Audio: Off' : 'Audio: On'}</button>
            </div>
          </div>

          <div class="card" style="margin-bottom:16px;">
            <div class="grid-2">
              <div class="field" style="margin-bottom:0;">
                <label>Explorer Name</label>
                <input id="inp-name" type="text" maxlength="16" value="${this.esc(this.playerName)}" />
              </div>
              <div class="field" style="margin-bottom:0;">
                <label>Avatar Color</label>
                <div class="swatch-row">
                  ${AVATAR_COLORS.map(
                    (c) => `<button class="swatch ${c === this.playerColor ? 'active' : ''}" data-color="${c}" style="background:${c}"></button>`
                  ).join('')}
                </div>
              </div>
            </div>
          </div>

          <div class="grid-2" style="margin-bottom:16px;">
            <div class="card">
              <h3>1. Select Game Mode</h3>
              <div class="mode-pills">
                ${MODE_INFO.map(
                  (m) => `
                  <button class="mode-pill ${m.id === this.selectedMode ? 'active' : ''}" data-mode="${m.id}">
                    <strong>${m.name}</strong>
                    <span>${m.desc}</span>
                  </button>
                `
                ).join('')}
              </div>
            </div>

            <div class="card">
              <h3>2. Select Lake Course & Bots</h3>
              <div class="field">
                <label>Lake Map</label>
                <select id="sel-map">
                  ${MAP_SUMMARIES.map(
                    (m) => `<option value="${m.id}" ${m.id === this.selectedMap ? 'selected' : ''}>${m.name} (${m.difficulty})</option>`
                  ).join('')}
                </select>
              </div>
              <div class="grid-2">
                <div class="field" style="margin-bottom:0;">
                  <label>AI Bots (${this.botCount})</label>
                  <select id="sel-bot-count">
                    ${[1, 2, 3, 4, 5, 6, 7].map((n) => `<option value="${n}" ${n === this.botCount ? 'selected' : ''}>${n} Bots</option>`).join('')}
                  </select>
                </div>
                <div class="field" style="margin-bottom:0;">
                  <label>Bot Skill</label>
                  <select id="sel-bot-diff">
                    <option value="easy" ${this.botDifficulty === 'easy' ? 'selected' : ''}>Easy</option>
                    <option value="normal" ${this.botDifficulty === 'normal' ? 'selected' : ''}>Normal</option>
                    <option value="hard" ${this.botDifficulty === 'hard' ? 'selected' : ''}>Hard</option>
                  </select>
                </div>
              </div>
            </div>
          </div>

          <div class="${ONLINE_ENABLED ? 'grid-2' : ''}">
            <div class="card">
              <h3>Offline Multiplayer (vs AI Bots)</h3>
              <p style="margin:0 0 12px; font-size:0.86rem; color:#cbd5e1;">
                Instant solo match against AI contenders. Switch 1st/3rd person anytime with <strong>V</strong>.
              </p>
              <button id="btn-play-offline" class="btn btn-primary" style="width:100%;">Start Offline Match</button>
            </div>

            ${ONLINE_ENABLED ? `
            <div class="card">
              <h3>Online Multiplayer (Up to 8 Players)</h3>
              <div class="btn-row" style="margin-bottom:10px;">
                <button id="btn-quick-play" class="btn btn-amber" style="flex:1;">Quick Play</button>
                <button id="btn-create-private" class="btn" style="flex:1;">Create Private Room</button>
              </div>
              <div class="btn-row">
                <input id="inp-join-code" type="text" maxlength="6" placeholder="Room Code (e.g. COCO7)" value="${this.esc(this.joinCodeInput)}" style="flex:1; text-transform:uppercase;" />
                <button id="btn-join-room" class="btn">Join</button>
              </div>
            </div>
            ` : ''}
          </div>

          ${this.errorMessage ? `<div class="error-toast">${this.esc(this.errorMessage)}</div>` : ''}
        </div>
      </div>
    `;

    this.bindCommonMenuEvents();
  }

  private bindCommonMenuEvents(): void {
    const nameInput = this.root.querySelector('#inp-name') as HTMLInputElement | null;
    nameInput?.addEventListener('input', () => {
      this.playerName = nameInput.value;
    });

    this.root.querySelectorAll('.swatch').forEach((el) => {
      el.addEventListener('click', () => {
        this.playerColor = (el as HTMLElement).dataset.color || AVATAR_COLORS[0];
        this.renderMenu();
      });
    });

    this.root.querySelectorAll('.mode-pill').forEach((el) => {
      el.addEventListener('click', () => {
        this.selectedMode = (el as HTMLElement).dataset.mode as GameMode;
        this.renderMenu();
      });
    });

    const mapSel = this.root.querySelector('#sel-map') as HTMLSelectElement | null;
    mapSel?.addEventListener('change', () => {
      this.selectedMap = mapSel.value as MapId;
    });

    const botCountSel = this.root.querySelector('#sel-bot-count') as HTMLSelectElement | null;
    botCountSel?.addEventListener('change', () => {
      this.botCount = Number(botCountSel.value);
    });

    const botDiffSel = this.root.querySelector('#sel-bot-diff') as HTMLSelectElement | null;
    botDiffSel?.addEventListener('change', () => {
      this.botDifficulty = botDiffSel.value as BotDifficulty;
    });

    const joinInp = this.root.querySelector('#inp-join-code') as HTMLInputElement | null;
    joinInp?.addEventListener('input', () => {
      this.joinCodeInput = joinInp.value.toUpperCase();
    });

    this.root.querySelector('#btn-mute')?.addEventListener('click', () => {
      this.muted = this.handlers.onToggleMute();
      this.renderMenu();
    });

    this.root.querySelector('#btn-quality')?.addEventListener('click', () => {
      this.highQuality = this.handlers.onToggleQuality();
      this.renderMenu();
    });

    this.root.querySelector('#btn-play-offline')?.addEventListener('click', () => {
      this.handlers.onStartOffline({
        playerName: this.playerName.trim() || 'Explorer',
        playerColor: this.playerColor,
        mode: this.selectedMode,
        mapId: this.selectedMap,
        botCount: this.botCount,
        botDifficulty: this.botDifficulty,
      });
    });

    this.root.querySelector('#btn-quick-play')?.addEventListener('click', () => {
      this.handlers.onQuickPlay(this.playerName.trim() || 'Explorer', this.playerColor);
    });

    this.root.querySelector('#btn-create-private')?.addEventListener('click', () => {
      this.roomPublic = false;
      this.handlers.onCreateRoom({
        name: this.playerName.trim() || 'Explorer',
        color: this.playerColor,
        isPublic: false,
        mode: this.selectedMode,
        mapId: this.selectedMap,
        botCount: this.botCount,
        botDifficulty: this.botDifficulty,
      });
    });

    this.root.querySelector('#btn-join-room')?.addEventListener('click', () => {
      if (!this.joinCodeInput.trim()) {
        this.setError('Please enter a room code.');
        return;
      }
      this.handlers.onJoinRoom(
        this.joinCodeInput.trim().toUpperCase(),
        this.playerName.trim() || 'Explorer',
        this.playerColor
      );
    });
  }

  private renderLobby(): void {
    if (!this.lobby) return;
    const isHost = this.lobby.players.some((p) => p.id === this.localPlayerId && p.isHost);

    this.root.innerHTML = `
      <div class="screen-center interactive">
        <div class="panel" style="max-width:740px;">
          <div class="title-row">
            <div>
              <h1 class="brand-title">Online Lobby</h1>
              <p class="brand-sub">${this.lobby.isPublic ? 'Public Quick Play Room' : 'Private Room'} — Up to 8 Explorers</p>
            </div>
            <button id="btn-leave-lobby" class="btn btn-danger btn-sm">Leave Room</button>
          </div>

          <div class="lobby-code-box">
            <div>
              <small style="color:#94a3b8; display:block;">ROOM CODE</small>
              <span class="lobby-code">${this.esc(this.lobby.code)}</span>
            </div>
            <button id="btn-copy-code" class="btn btn-sm">Copy Code</button>
          </div>

          <div class="grid-2" style="margin-bottom:16px;">
            <div class="card">
              <h3>Explorers (${this.lobby.players.length}/8)</h3>
              <div class="roster-list">
                ${this.lobby.players
                  .map(
                    (p) => `
                  <div class="roster-item">
                    <span><span class="roster-dot" style="background:${p.color}"></span>${this.esc(p.name)}</span>
                    <small style="color:${p.isHost ? '#fbbf24' : '#94a3b8'}">${p.isHost ? 'HOST' : 'READY'}</small>
                  </div>
                `
                  )
                  .join('')}
              </div>
            </div>

            <div class="card">
              <h3>Match Settings ${isHost ? '' : '(Host Controlled)'}</h3>
              <div class="field">
                <label>Mode</label>
                <select id="lob-mode" ${isHost ? '' : 'disabled'}>
                  ${MODE_INFO.map((m) => `<option value="${m.id}" ${m.id === this.lobby!.mode ? 'selected' : ''}>${m.name}</option>`).join('')}
                </select>
              </div>
              <div class="field">
                <label>Map</label>
                <select id="lob-map" ${isHost ? '' : 'disabled'}>
                  ${MAP_SUMMARIES.map((m) => `<option value="${m.id}" ${m.id === this.lobby!.mapId ? 'selected' : ''}>${m.name}</option>`).join('')}
                </select>
              </div>
              <div class="grid-2">
                <div class="field">
                  <label>AI Bot Fill</label>
                  <select id="lob-bots" ${isHost ? '' : 'disabled'}>
                    ${[0, 1, 2, 3, 4, 5, 6, 7].map((n) => `<option value="${n}" ${n === this.lobby!.botCount ? 'selected' : ''}>${n} Bots</option>`).join('')}
                  </select>
                </div>
                <div class="field">
                  <label>Visibility</label>
                  <select id="lob-vis" ${isHost ? '' : 'disabled'}>
                    <option value="private" ${!this.lobby.isPublic ? 'selected' : ''}>Private</option>
                    <option value="public" ${this.lobby.isPublic ? 'selected' : ''}>Public</option>
                  </select>
                </div>
              </div>
            </div>
          </div>

          ${
            isHost
              ? `<button id="btn-start-online" class="btn btn-primary" style="width:100%;">Start Online Match</button>`
              : `<div class="hud-chip" style="text-align:center;">Waiting for host to launch the crossing...</div>`
          }
          ${this.errorMessage ? `<div class="error-toast">${this.esc(this.errorMessage)}</div>` : ''}
        </div>
      </div>
    `;

    this.root.querySelector('#btn-leave-lobby')?.addEventListener('click', () => {
      this.handlers.onLeaveLobby();
    });

    this.root.querySelector('#btn-copy-code')?.addEventListener('click', () => {
      navigator.clipboard?.writeText(this.lobby!.code).catch(() => {});
      const btn = this.root.querySelector('#btn-copy-code');
      if (btn) btn.textContent = 'Copied!';
    });

    if (isHost) {
      const pushUpdate = () => {
        const mode = (this.root.querySelector('#lob-mode') as HTMLSelectElement).value as GameMode;
        const mapId = (this.root.querySelector('#lob-map') as HTMLSelectElement).value as MapId;
        const botCount = Number((this.root.querySelector('#lob-bots') as HTMLSelectElement).value);
        const isPublic = (this.root.querySelector('#lob-vis') as HTMLSelectElement).value === 'public';
        this.handlers.onUpdateLobby({
          mode,
          mapId,
          botCount,
          botDifficulty: this.lobby!.botDifficulty,
          isPublic,
        });
      };
      ['#lob-mode', '#lob-map', '#lob-bots', '#lob-vis'].forEach((sel) => {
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
          <div class="hud-chip" id="hud-mode">Loading...</div>
          <div class="hud-progress-wrap">
            <div style="display:flex; justify-content:space-between; font-size:0.78rem; color:#cbd5e1;">
              <span>Start Shore</span>
              <span id="hud-timer">00:00</span>
              <span>Finish Shore</span>
            </div>
            <div class="progress-track" id="hud-progress"></div>
          </div>
          <div style="display:flex; gap:8px; align-items:center;" class="interactive">
            <div class="hud-chip" id="hud-alive">Alive: 0</div>
            <button id="hud-exit" class="btn btn-sm btn-danger">Exit</button>
          </div>
        </div>

        <div class="hud-center">
          <div id="hud-banner-area"></div>
          <div class="danger-text" id="hud-danger-text"></div>
          ${this.touchMode ? '' : '<button id="hud-lock" class="lock-prompt">Click to Lock Mouse & Play</button>'}
          ${this.touchMode ? '' : '<div class="crosshair"></div>'}
        </div>

        <div class="hud-bottom">
          ${
            this.touchMode
              ? ''
              : `<div class="controls-strip">
            <strong>WASD</strong> Move · <strong>Space</strong> Jump · <strong>Shift</strong> Sprint ·
            <strong>E / Click</strong> Shove · <strong>V</strong> 1st/3rd Person · <strong>Tab</strong> Scores<br/>
            <span class="tip"><b class="tip-red">Red ring</b> = monster strike: move out or jump! · <b class="tip-teal">Glowing stones</b> dive under the water</span>
          </div>`
          }
          ${
            this.touchMode
              ? ''
              : `<div style="display:flex; gap:8px;" class="interactive">
            <div class="hud-chip" id="hud-shove">Shove: Ready</div>
            <button id="hud-cam" class="btn btn-sm">${this.cameraMode === 'first' ? '1st Person [V]' : '3rd Person [V]'}</button>
          </div>`
          }
        </div>
      </div>
      <div id="hud-scoreboard" class="scoreboard-modal" style="display:none;"></div>
    `;

    this.hudEls = {
      modeInfo: this.root.querySelector('#hud-mode') as HTMLElement,
      timer: this.root.querySelector('#hud-timer') as HTMLElement,
      alive: this.root.querySelector('#hud-alive') as HTMLElement,
      progressTrack: this.root.querySelector('#hud-progress') as HTMLElement,
      bannerArea: this.root.querySelector('#hud-banner-area') as HTMLElement,
      shoveStatus: this.root.querySelector('#hud-shove') as HTMLElement,
      camBadge: this.root.querySelector('#hud-cam') as HTMLElement,
      lockPrompt: (this.root.querySelector('#hud-lock') as HTMLElement) ?? undefined,
      scoreboard: this.root.querySelector('#hud-scoreboard') as HTMLElement,
      danger: this.root.querySelector('#hud-danger') as HTMLElement,
      dangerText: this.root.querySelector('#hud-danger-text') as HTMLElement,
    };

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
  }

  public updateHud(state: SimulationState, localId: string, scoreboardOpen: boolean, pointerLocked: boolean): void {
    if (this.screen !== 'hud') return;
    const local = state.players.find((p) => p.id === localId);
    const modeLabel = MODE_INFO.find((m) => m.id === state.mode)?.name ?? state.mode;

    if (this.hudEls.modeInfo) {
      this.hudEls.modeInfo.textContent =
        state.mode === 'last_survivor'
          ? `${modeLabel} · Wave ${state.wave}`
          : `${modeLabel} · ${state.map.name}`;
    }

    if (this.hudEls.timer) {
      if (state.phase === 'countdown') {
        this.hudEls.timer.textContent = `Starting in ${Math.ceil(state.countdownTimer)}s`;
      } else if (state.phase === 'finishing') {
        this.hudEls.timer.textContent = `Finish in ${state.finishingTimer.toFixed(1)}s`;
      } else {
        this.hudEls.timer.textContent = `${Math.ceil(state.timeLeft)}s`;
      }
    }

    if (this.hudEls.alive) {
      const alive = state.players.filter((p) => p.status === 'alive' || p.status === 'catching').length;
      const finished = state.players.filter((p) => p.status === 'finished').length;
      this.hudEls.alive.textContent = `Alive: ${alive}/${state.players.length} · Done: ${finished}`;
    }

    if (this.hudEls.progressTrack) {
      this.hudEls.progressTrack.innerHTML = state.players
        .map((p) => {
          const pct = Math.max(0, Math.min(100, (p.z / state.map.courseLength) * 100));
          const size = p.id === localId ? 16 : 11;
          return `<div class="progress-marker" style="left:${pct}%; background:${p.color}; width:${size}px; height:${size}px; z-index:${p.id === localId ? 5 : 2}; opacity:${p.status === 'eliminated' ? 0.35 : 1};" title="${this.esc(p.name)}"></div>`;
        })
        .join('');
    }

    if (this.hudEls.shoveStatus && local) {
      if (state.mode === 'coop') {
        this.hudEls.shoveStatus.textContent = 'Co-op: Friendly';
      } else if (local.shoveCooldown > 0) {
        this.hudEls.shoveStatus.textContent = `Shove: ${local.shoveCooldown.toFixed(1)}s`;
      } else {
        this.hudEls.shoveStatus.textContent = 'Shove: Ready';
      }
    }

    if (this.hudEls.lockPrompt) {
      this.hudEls.lockPrompt.style.display = pointerLocked ? 'none' : 'inline-block';
    }

    // Danger vignette while standing inside a telegraphed monster strike
    if (this.hudEls.danger && this.hudEls.dangerText) {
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
      this.hudEls.danger.style.opacity = danger.toFixed(2);
      this.hudEls.dangerText.textContent = danger > 0 ? (locked ? 'JUMP!' : 'MONSTER BELOW — MOVE!') : '';
      this.hudEls.dangerText.classList.toggle('locked', locked);
    }

    if (this.hudEls.bannerArea) {
      const now = performance.now();
      if (state.phase === 'countdown') {
        const count = Math.ceil(state.countdownTimer);
        this.hudEls.bannerArea.innerHTML = `<div class="banner">${count > 0 ? count : 'CROSS!'}</div>`;
      } else if (now < this.bannerExpiry && this.bannerText) {
        this.hudEls.bannerArea.innerHTML = `<div class="banner ${this.bannerTone}">${this.esc(this.bannerText)}</div>`;
      } else if (local?.status === 'respawning') {
        this.hudEls.bannerArea.innerHTML = `<div class="banner danger">CAUGHT! Respawning in ${local.respawnTimer.toFixed(1)}s...</div>`;
      } else if (local?.status === 'eliminated') {
        this.hudEls.bannerArea.innerHTML = `<div class="banner danger">ELIMINATED — Spectating ${this.touchMode ? "(tap NEXT)" : "(← / →)"}</div>`;
      } else if (state.mode === 'last_survivor' && state.wave === 0) {
        this.hudEls.bannerArea.innerHTML = `<div class="banner">GET ONTO THE SLABS! Start shore sinks in ${Math.ceil(state.waveTimer)}s</div>`;
      } else {
        this.hudEls.bannerArea.innerHTML = '';
      }
    }

    if (this.hudEls.scoreboard) {
      if (scoreboardOpen) {
        this.hudEls.scoreboard.style.display = 'flex';
        this.hudEls.scoreboard.innerHTML = `
          <div class="panel" style="max-width:560px;">
            <h2 style="margin-top:0;">Live Standings</h2>
            <table class="score-table">
              <thead><tr><th>Explorer</th><th>Status</th><th>Progress</th><th>Catches</th></tr></thead>
              <tbody>
                ${state.players
                  .map(
                    (p) => `
                  <tr>
                    <td><span class="roster-dot" style="background:${p.color}"></span>${this.esc(p.name)}</td>
                    <td>${this.formatStatus(p.status)}</td>
                    <td>${Math.round(Math.max(0, Math.min(100, (p.maxProgressZ / state.map.courseLength) * 100)))}%</td>
                    <td>${p.deaths}</td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        `;
      } else {
        this.hudEls.scoreboard.style.display = 'none';
      }
    }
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
