/**
 * Official Selectable NHL Parlay of the Day Engine
 *
 * Requirements:
 *  - First-use defaults: 2 legs, Mixed EDGE+SAFE pool, Cross-game, highest joint win prob.
 *  - Supports 2, 3, 4, 5 legs.
 *  - Whenever 3, 4, or 5 legs are selected, deterministically shows the best eligible 2-leg
 *    alternative alongside the requested ticket with joint hit prob and percentage point difference.
 *  - Bounded search for large candidate pools.
 *  - Deterministic explanations for each leg and overall ticket.
 *  - Preserves user preference choices in localStorage.
 *  - Does not change underlying model math or defaults.
 */

import {
  ParlayLeg,
  ParlayTicket,
  ParlayRules,
  DEFAULT_RULES,
  suggestTickets,
  legIssue,
  PSport,
  getCanonicalGameId
} from './parlay_core';
import { calculateContractPricing } from './picker_contracts';
import { InputsSource, AvailabilityStatus } from './availability';

export type ParlayPoolOption = 'mixed' | 'edge' | 'safe';
export type ParlayGameOption = 'cross' | 'sgp' | 'any';

export interface PotdParlayPreferences {
  legsCount: number; // 2..5
  poolChoice: ParlayPoolOption;
  gameChoice: ParlayGameOption;
}

export const DEFAULT_POTD_PARLAY_PREFS: PotdParlayPreferences = {
  legsCount: 2,
  poolChoice: 'mixed',
  gameChoice: 'cross'
};

const PREFS_STORAGE_KEY = 'gatekeep_nhl_potd_parlay_prefs_v1';
const FROZEN_TICKET_STORAGE_KEY = 'gatekeep_nhl_frozen_potd_parlay_v1';

export function loadPotdParlayPrefs(): PotdParlayPreferences {
  if (typeof localStorage === 'undefined') return DEFAULT_POTD_PARLAY_PREFS;
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const legsCount = Number(parsed.legsCount);
      const poolChoice = ['mixed', 'edge', 'safe'].includes(parsed.poolChoice)
        ? (parsed.poolChoice as ParlayPoolOption)
        : 'mixed';
      const gameChoice = ['cross', 'sgp', 'any'].includes(parsed.gameChoice)
        ? (parsed.gameChoice as ParlayGameOption)
        : 'cross';

      return {
        legsCount: [2, 3, 4, 5].includes(legsCount) ? legsCount : 2,
        poolChoice,
        gameChoice
      };
    }
  } catch { /* ignore corrupted */ }
  return DEFAULT_POTD_PARLAY_PREFS;
}

export function savePotdParlayPrefs(prefs: PotdParlayPreferences): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch { /* ignore */ }
}

export interface RawPlayCandidate {
  id?: string | number;
  player: string;
  playerId?: string | number;
  gameId?: string;
  team: string;
  opp: string;
  market: string;
  side: 'OVER' | 'UNDER' | 'over' | 'under';
  line: number;
  odds: number | null;
  prob?: number;
  pLean?: number;
  edge: number;
  ev?: number | null;
  modelMu?: number | null;
  mu?: number | null;
  r?: number | null;
  dispersion?: number | null;
  inputsSource?: InputsSource;
  inputs?: InputsSource;
  availability?: AvailabilityStatus;
  avail?: AvailabilityStatus;
  sportsbook?: string;
  book?: string;
  quoteTime?: string;
  quotedAt?: string;
  bucket?: string;
  isEdge?: boolean;
  isSafe?: boolean;
  form?: any;
}

export interface PotdLegExplanation {
  player: string;
  sport: string;
  market: string;
  side: string;
  line: number;
  odds: number | null;
  prob: number;
  ev: number | null;
  formStr: string;
  reason: string;
}

export interface OfficialPotdParlay {
  legsCount: number;
  ticket: ParlayTicket | null;
  jointProb: number;
  fairAmerican: number | null;
  ticketExplanation: string;
  legExplanations: PotdLegExplanation[];
  fallbackTo2Leg?: boolean;
  alternative2Leg?: {
    ticket: ParlayTicket;
    jointProb: number;
    fairAmerican: number | null;
    diffPp: number;
    explanation: string;
    legExplanations: PotdLegExplanation[];
  } | null;
}

/**
 * Converts a raw picker play into a standard ParlayLeg with strict provenance.
 * Never assigns REAL, ACTIVE, EDGE or a bookmaker as a fallback.
 */
export function parlayLegFromPlay(
  p: RawPlayCandidate,
  sport: PSport = 'nhl',
  date: string = new Date().toISOString().split('T')[0]
): ParlayLeg {
  const over = String(p.side).toUpperCase() === 'OVER';
  const side: 'OVER' | 'UNDER' = over ? 'OVER' : 'UNDER';
  const gameId = getCanonicalGameId(p.team, p.opp, p.gameId, date);
  const playerId = p.playerId != null ? String(p.playerId) : p.player.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const prob = p.prob ?? p.pLean ?? 0.5;

  const inputs: InputsSource = (p.inputsSource || p.inputs || 'UNKNOWN') as InputsSource;
  const availability: AvailabilityStatus = (p.availability || p.avail || 'UNKNOWN') as AvailabilityStatus;
  const tag: 'EDGE' | 'NONE' = p.isEdge ? 'EDGE' : (p.bucket === 'EDGE' ? 'EDGE' : 'NONE');
  const mu = p.modelMu ?? p.mu ?? 0;
  const r = p.r ?? p.dispersion ?? null;
  const sportsbook = p.sportsbook || p.book || undefined;
  const quoteTime = p.quoteTime || p.quotedAt || undefined;

  return {
    id: p.id ? String(p.id) : `pl_${playerId}_${p.market}_${p.line}_${side}`,
    src: 'card',
    sport,
    date,
    gameId,
    playerId,
    playerName: p.player,
    team: p.team,
    opp: p.opp,
    market: p.market,
    side,
    line: p.line,
    mu,
    pm: null,
    r,
    pLean: prob,
    tag,
    inputs,
    availability,
    overOdds: over ? p.odds : null,
    underOdds: !over ? p.odds : null,
    teamKey: `${gameId}|${p.team}`,
    form: p.form,
    sportsbook,
    quoteTime
  };
}

/**
 * Builds deterministic explanation for a single leg.
 */
function buildLegExplanation(l: ParlayLeg): PotdLegExplanation {
  const odds = l.side === 'OVER' ? l.overOdds : l.underOdds;
  const pricing = calculateContractPricing(l.pLean, odds);

  const l5 = l.form?.l5;
  const l10 = l.form?.l10;
  let formStr = 'Form —';
  if (l5 && l5.games > 0 && l10 && l10.games > 0) {
    formStr = `L5 ${l5.hits}/${l5.games} (${Math.round(l5.hitRatePct ?? 0)}%) · L10 ${l10.hits}/${l10.games} (${Math.round(l10.hitRatePct ?? 0)}%)`;
  } else if (l5 && l5.games > 0) {
    formStr = `L5 ${l5.hits}/${l5.games} (${Math.round(l5.hitRatePct ?? 0)}%)`;
  } else if (l10 && l10.games > 0) {
    formStr = `L10 ${l10.hits}/${l10.games} (${Math.round(l10.hitRatePct ?? 0)}%)`;
  }

  const evStr = pricing.ev !== null ? `+${(pricing.ev * 100).toFixed(1)}% EV` : 'Fair Price';
  const reason = `${Math.round(l.pLean * 100)}% win prob · ${evStr} · ${formStr}`;

  return {
    player: l.playerName,
    sport: l.sport,
    market: l.market,
    side: l.side,
    line: l.line,
    odds,
    prob: l.pLean,
    ev: pricing.ev,
    formStr,
    reason
  };
}

/**
 * Builds the Official Parlay of the Day for the NHL picker desk.
 */
export function buildOfficialParlayOfTheDay(params: {
  edgePlays: RawPlayCandidate[];
  safePlays: RawPlayCandidate[];
  legsCount?: number;
  poolChoice?: ParlayPoolOption;
  gameChoice?: ParlayGameOption;
  sport?: PSport;
  date?: string;
  rules?: ParlayRules;
}): OfficialPotdParlay | null {
  const legsCount = Math.max(2, Math.min(5, params.legsCount ?? 2));
  const poolChoice = params.poolChoice ?? 'mixed';
  const gameChoice = params.gameChoice ?? 'cross';
  const sport = params.sport ?? 'nhl';
  const date = params.date ?? new Date().toISOString().split('T')[0];
  const rules = params.rules ?? DEFAULT_RULES;

  // 1. Gather Candidate Pool
  let rawCandidates: RawPlayCandidate[] = [];
  if (poolChoice === 'edge') {
    rawCandidates = [...params.edgePlays];
  } else if (poolChoice === 'safe') {
    rawCandidates = [...params.safePlays];
  } else {
    rawCandidates = [...params.edgePlays, ...params.safePlays];
  }

  if (rawCandidates.length < 2) return null;

  // 2. Map and Filter Pool to valid ParlayLegs
  const legs: ParlayLeg[] = [];
  const seenPlayerMarket = new Set<string>();

  for (const p of rawCandidates) {
    const l = parlayLegFromPlay(p, sport, date);
    const pmKey = `${l.playerId}_${l.market}`;
    if (seenPlayerMarket.has(pmKey)) continue;
    seenPlayerMarket.add(pmKey);

    const chosenOdds = l.side === 'OVER' ? l.overOdds : l.underOdds;
    if (chosenOdds === null || chosenOdds === undefined) continue;

    // Exclude unverified offers: inputs must be REAL, availability must be ACTIVE, sportsbook must be present
    if (l.inputs !== 'REAL' || l.availability !== 'ACTIVE' || !l.sportsbook) continue;

    // Must have positive EV at offered book price
    const pricing = calculateContractPricing(l.pLean, chosenOdds);
    if (pricing.ev !== null && pricing.ev <= 0) continue;

    // Check availability and juice
    const parlayMode = gameChoice === 'cross' ? 'cross' : (gameChoice === 'sgp' ? 'sgp' : 'edge');
    const issue = legIssue(l, parlayMode, rules);
    if (issue !== null) continue;

    legs.push(l);
  }

  if (legs.length < 2) return null;

  // 3. Bound search pool: top 30 sorted by individual win probability
  const boundedPool = legs
    .sort((a, b) => b.pLean - a.pLean || a.id.localeCompare(b.id))
    .slice(0, 30);

  const parlayMode = gameChoice === 'cross' ? 'cross' : (gameChoice === 'sgp' ? 'sgp' : 'edge');

  // Independently compute best 2-leg alternative whenever legsCount > 2
  let alt2Tickets: ParlayTicket[] = [];
  if (legsCount > 2) {
    alt2Tickets = suggestTickets(boundedPool, parlayMode, 2, rules, {
      top: 1,
      sims: 8000
    });
  }

  // 4. Suggest best ticket for requested legsCount
  let requestedTickets: ParlayTicket[] = [];
  if (legs.length >= legsCount) {
    requestedTickets = suggestTickets(boundedPool, parlayMode, legsCount, rules, {
      top: 1,
      sims: 8000
    });
  }

  const poolLabel = poolChoice === 'mixed' ? 'Mixed EDGE+SAFE' : poolChoice.toUpperCase();
  const gameLabel = gameChoice === 'cross' ? 'Cross-game' : (gameChoice === 'sgp' ? 'Same-game (SGP)' : 'Any game');

  // If requested longer ticket cannot be built, fallback to independently computed 2-leg alternative
  if (requestedTickets.length === 0) {
    if (alt2Tickets.length > 0) {
      const fallbackTicket = alt2Tickets[0];
      const result: OfficialPotdParlay = {
        legsCount,
        ticket: fallbackTicket,
        jointProb: fallbackTicket.jointP,
        fairAmerican: fallbackTicket.fairAmerican,
        ticketExplanation: `Requested ${legsCount}-leg ticket could not be formed (${legs.length} qualifying legs available). Displaying best eligible 2-leg alternative (${Math.round(fallbackTicket.jointP * 100)}% joint win prob) from ${poolLabel} pool.`,
        legExplanations: fallbackTicket.legs.map(buildLegExplanation),
        fallbackTo2Leg: true,
        alternative2Leg: null
      };
      freezeOfficialPotdParlay(sport, date, result);
      return result;
    }
    return null;
  }

  const mainTicket = requestedTickets[0];
  const legExplanations = mainTicket.legs.map(buildLegExplanation);
  const ticketExplanation = `Top ${legsCount}-leg ${gameLabel.toLowerCase()} ticket maximizing joint win probability (${Math.round(mainTicket.jointP * 100)}%) from ${poolLabel} pool with positive single-leg EV.`;

  // 5. When 3, 4, or 5 legs are requested, generate best eligible 2-leg alternative alongside
  let alternative2Leg: OfficialPotdParlay['alternative2Leg'] = null;
  if (legsCount > 2 && alt2Tickets.length > 0) {
    const altTicket = alt2Tickets[0];
    const diffPp = Math.round((altTicket.jointP - mainTicket.jointP) * 1000) / 10;
    const altLegExplanations = altTicket.legs.map(buildLegExplanation);

    alternative2Leg = {
      ticket: altTicket,
      jointProb: altTicket.jointP,
      fairAmerican: altTicket.fairAmerican,
      diffPp,
      explanation: `+${diffPp.toFixed(1)}pp higher joint win probability (${Math.round(altTicket.jointP * 100)}% vs ${Math.round(mainTicket.jointP * 100)}%) with 2 legs.`,
      legExplanations: altLegExplanations
    };
  }

  const result: OfficialPotdParlay = {
    legsCount,
    ticket: mainTicket,
    jointProb: mainTicket.jointP,
    fairAmerican: mainTicket.fairAmerican,
    ticketExplanation,
    legExplanations,
    fallbackTo2Leg: false,
    alternative2Leg
  };

  freezeOfficialPotdParlay(sport, date, result);
  return result;
}

export function freezeOfficialPotdParlay(sport: string, date: string, parlay: OfficialPotdParlay): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const key = `${FROZEN_TICKET_STORAGE_KEY}_${sport.toLowerCase()}_${date}`;
    localStorage.setItem(key, JSON.stringify(parlay));
  } catch { /* ignore */ }
}

export function getFrozenOfficialPotdParlay(sport: string, date: string): OfficialPotdParlay | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const key = `${FROZEN_TICKET_STORAGE_KEY}_${sport.toLowerCase()}_${date}`;
    const raw = localStorage.getItem(key);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return null;
}
