import React, { useState, useEffect, useMemo } from 'react';
import { Layers, Sparkles, Plus, TrendingUp, ShieldCheck, ArrowRight, Check, HelpCircle } from 'lucide-react';
import {
  OfficialPotdParlay,
  ParlayPoolOption,
  ParlayGameOption,
  loadPotdParlayPrefs,
  savePotdParlayPrefs,
  buildOfficialParlayOfTheDay,
  RawPlayCandidate
} from '../../lib/potd_parlay';
import { PersonalBet, PersonalBetLeg, createParlayBet } from '../../lib/personal_bets';
import { PSport } from '../../lib/parlay_core';

interface PotdParlayCardProps {
  edgePlays: RawPlayCandidate[];
  safePlays: RawPlayCandidate[];
  sport?: PSport;
  date?: string;
  onLogBet?: (draft: Partial<PersonalBet>) => void;
}

export const PotdParlayCard: React.FC<PotdParlayCardProps> = ({
  edgePlays,
  safePlays,
  sport = 'nhl',
  date,
  onLogBet
}) => {
  // Load saved preferences with first-use defaults (2 legs, mixed pool, cross-game)
  const [prefs, setPrefs] = useState(() => loadPotdParlayPrefs());

  const handleUpdateLegs = (n: number) => {
    const next = { ...prefs, legsCount: n };
    setPrefs(next);
    savePotdParlayPrefs(next);
  };

  const handleUpdatePool = (poolChoice: ParlayPoolOption) => {
    const next = { ...prefs, poolChoice };
    setPrefs(next);
    savePotdParlayPrefs(next);
  };

  const handleUpdateGame = (gameChoice: ParlayGameOption) => {
    const next = { ...prefs, gameChoice };
    setPrefs(next);
    savePotdParlayPrefs(next);
  };

  // Build the official parlay deterministically
  const potdParlay: OfficialPotdParlay | null = useMemo(() => {
    return buildOfficialParlayOfTheDay({
      edgePlays,
      safePlays,
      legsCount: prefs.legsCount,
      poolChoice: prefs.poolChoice,
      gameChoice: prefs.gameChoice,
      sport,
      date
    });
  }, [edgePlays, safePlays, prefs.legsCount, prefs.poolChoice, prefs.gameChoice, sport, date]);

  if (!potdParlay) {
    return null;
  }

  const { ticket, jointProb, fairAmerican, ticketExplanation, legExplanations, alternative2Leg } = potdParlay;

  const handlePlaceParlay = (parlayTicket: typeof ticket) => {
    if (!onLogBet || !parlayTicket) return;

    const legs: PersonalBetLeg[] = parlayTicket.legs.map(l => ({
      sport: l.sport,
      player: l.playerName,
      team: l.team,
      opp: l.opp,
      market: l.market,
      side: l.side,
      line: l.line,
      odds: (l.side === 'OVER' ? l.overOdds : l.underOdds) ?? undefined
    }));

    const combinedOdds = parlayTicket.fairAmerican ?? 100;
    const parlayDraft = createParlayBet({
      legs,
      combinedOdds,
      stake: 1.0,
      sport,
      date,
      source: 'potd_parlay'
    });

    onLogBet(parlayDraft);
  };

  return (
    <div className="bg-[#0e1624] border border-cyan-500/40 rounded-2xl p-4 shadow-xl space-y-3 font-mono">
      {/* Header and Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222d3e] pb-3">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400">
            <Sparkles className="w-4 h-4 fill-current" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-white uppercase tracking-wider font-display">
                Official Parlay of the Day ({sport.toUpperCase()})
              </h3>
              <span className="text-[10px] px-2 py-0.5 rounded bg-cyan-950 text-cyan-300 border border-cyan-800 font-bold">
                Max Joint Win Prob
              </span>
            </div>
            <p className="text-[11px] text-[#8b97ac] mt-0.5">
              Deterministic pregame parlay selected from positive-EV singles with verified form.
            </p>
          </div>
        </div>

        {/* Configuration Controls */}
        <div className="flex items-center gap-2 flex-wrap">
          {/* Leg Count selector */}
          <div className="flex items-center gap-1 bg-[#0b0f14] p-1 rounded-xl border border-[#222d3e] text-xs">
            {[2, 3, 4, 5].map(n => (
              <button
                key={n}
                onClick={() => handleUpdateLegs(n)}
                className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer ${
                  prefs.legsCount === n
                    ? 'bg-cyan-500 text-slate-950 shadow-sm'
                    : 'text-[#8b97ac] hover:text-white'
                }`}
              >
                {n} Legs
              </button>
            ))}
          </div>

          {/* Pool Selector */}
          <div className="flex items-center gap-1 bg-[#0b0f14] p-1 rounded-xl border border-[#222d3e] text-xs">
            <button
              onClick={() => handleUpdatePool('mixed')}
              className={`px-2 py-1 rounded-lg transition cursor-pointer ${
                prefs.poolChoice === 'mixed'
                  ? 'bg-[#1e2d42] text-white font-bold'
                  : 'text-[#8b97ac] hover:text-white'
              }`}
              title="Pool combines both EDGE and SAFE plays"
            >
              Mixed
            </button>
            <button
              onClick={() => handleUpdatePool('edge')}
              className={`px-2 py-1 rounded-lg transition cursor-pointer ${
                prefs.poolChoice === 'edge'
                  ? 'bg-emerald-950 text-emerald-300 font-bold border border-emerald-800'
                  : 'text-[#8b97ac] hover:text-white'
              }`}
              title="Pool restricted to EDGE plays only"
            >
              EDGE
            </button>
            <button
              onClick={() => handleUpdatePool('safe')}
              className={`px-2 py-1 rounded-lg transition cursor-pointer ${
                prefs.poolChoice === 'safe'
                  ? 'bg-cyan-950 text-cyan-300 font-bold border border-cyan-800'
                  : 'text-[#8b97ac] hover:text-white'
              }`}
              title="Pool restricted to SAFE plays only"
            >
              SAFE
            </button>
          </div>

          {/* Game Separation Selector */}
          <div className="flex items-center gap-1 bg-[#0b0f14] p-1 rounded-xl border border-[#222d3e] text-xs">
            <button
              onClick={() => handleUpdateGame('cross')}
              className={`px-2 py-1 rounded-lg transition cursor-pointer ${
                prefs.gameChoice === 'cross'
                  ? 'bg-sky-500 text-slate-950 font-bold'
                  : 'text-[#8b97ac] hover:text-white'
              }`}
            >
              Cross-Game
            </button>
            <button
              onClick={() => handleUpdateGame('sgp')}
              className={`px-2 py-1 rounded-lg transition cursor-pointer ${
                prefs.gameChoice === 'sgp'
                  ? 'bg-amber-500 text-slate-950 font-bold'
                  : 'text-[#8b97ac] hover:text-white'
              }`}
              title="Correlated same-game parlay (SGP) priced through Gaussian copula"
            >
              Same-Game
            </button>
            <button
              onClick={() => handleUpdateGame('any')}
              className={`px-2 py-1 rounded-lg transition cursor-pointer ${
                prefs.gameChoice === 'any'
                  ? 'bg-purple-500 text-slate-950 font-bold'
                  : 'text-[#8b97ac] hover:text-white'
              }`}
            >
              Any Game
            </button>
          </div>
        </div>
      </div>

      {/* Main Ticket Card & Legs List */}
      <div className="bg-[#121824] rounded-xl border border-[#222d3e] p-3.5 space-y-3">
        {potdParlay.fallbackTo2Leg && (
          <div className="bg-amber-950/40 border border-amber-500/40 rounded-xl px-3 py-1.5 text-xs text-amber-300 flex items-center gap-2">
            <span className="font-bold">2-Leg Fallback:</span>
            <span>Requested {prefs.legsCount}-leg parlay could not be formed. Showing best eligible 2-leg alternative.</span>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="bg-[#0b0f14] border border-[#222d3e] rounded-xl px-3 py-1.5 text-center">
              <span className="text-[10px] text-[#8b97ac] uppercase block">Joint Hit Prob</span>
              <span className="text-base font-bold text-emerald-400">
                {(jointProb * 100).toFixed(1)}%
              </span>
            </div>
            <div className="bg-[#0b0f14] border border-[#222d3e] rounded-xl px-3 py-1.5 text-center">
              <span className="text-[10px] text-[#8b97ac] uppercase block">Fair Price</span>
              <span className="text-base font-bold text-white">
                {fairAmerican !== null ? (fairAmerican > 0 ? `+${fairAmerican}` : fairAmerican) : '—'}
              </span>
            </div>
            <div className="text-xs text-[#8b97ac] max-w-sm">
              <span className="text-cyan-300 font-semibold">{ticketExplanation}</span>
            </div>
          </div>

          {onLogBet && (
            <button
              onClick={() => handlePlaceParlay(ticket)}
              className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold uppercase tracking-wider text-xs rounded-xl flex items-center gap-1.5 shadow-sm transition cursor-pointer"
            >
              <Plus className="w-4 h-4 stroke-[3]" />
              <span>+ Log This Parlay</span>
            </button>
          )}
        </div>

        {/* Legs Table */}
        <div className="divide-y divide-[#222d3e]/60 pt-1">
          {legExplanations.map((leg, idx) => (
            <div key={idx} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#182232] text-[#8b97ac] border border-[#222d3e]">
                  LEG {idx + 1}
                </span>
                <span className="text-white font-bold">{leg.player}</span>
                <span className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                  leg.side === 'OVER'
                    ? 'bg-emerald-950 text-emerald-300 border border-emerald-800'
                    : 'bg-orange-950 text-orange-300 border border-orange-800'
                }`}>
                  {leg.side} {leg.line} {leg.market.toUpperCase()}
                </span>
                <span className="text-[#8b97ac]">
                  {leg.odds !== null ? (leg.odds > 0 ? `+${leg.odds}` : leg.odds) : '—'}
                </span>
              </div>

              <div className="flex items-center gap-3 text-[#8b97ac] text-[11px]">
                <span className="text-cyan-300 font-semibold">{Math.round(leg.prob * 100)}% prob</span>
                {leg.ev !== null && (
                  <span className="text-emerald-400 font-bold">
                    +{Math.round(leg.ev * 100)}% EV
                  </span>
                )}
                <span className="text-[#556277] hidden sm:inline">{leg.formStr}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 2-LEG ALTERNATIVE CONTRAST BOX (WHEN 3, 4, OR 5 LEGS REQUESTED) */}
      {alternative2Leg && (
        <div className="bg-[#121824]/90 border border-amber-500/40 rounded-xl p-3.5 space-y-2">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded bg-amber-950 text-amber-300 border border-amber-800">
                2-Leg Contrast Alternative
              </span>
              <span className="text-xs font-bold text-white">
                Best Eligible 2-Leg Ticket: {(alternative2Leg.jointProb * 100).toFixed(1)}% Joint Hit Prob
              </span>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-amber-300">
                +{alternative2Leg.diffPp.toFixed(1)}pp higher win probability
              </span>
              <button
                onClick={() => handleUpdateLegs(2)}
                className="px-2.5 py-1 text-[11px] bg-[#182232] hover:bg-[#202d42] text-cyan-300 border border-[#222d3e] rounded-lg transition cursor-pointer"
              >
                Switch to 2 Legs
              </button>
              {onLogBet && (
                <button
                  onClick={() => handlePlaceParlay(alternative2Leg.ticket)}
                  className="px-2.5 py-1 text-[11px] bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold rounded-lg transition cursor-pointer flex items-center gap-1"
                >
                  <Plus className="w-3 h-3 stroke-[3]" />
                  <span>Log 2-Leg</span>
                </button>
              )}
            </div>
          </div>

          <p className="text-[11px] text-[#8b97ac]">
            Comparing higher-leg parlays against the optimal 2-leg ticket protects bankrolls against compounding tail risk:
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-xs text-[#cbd5e1]">
            {alternative2Leg.legExplanations.map((leg, i) => (
              <div key={i} className="bg-[#0b0f14] p-2 rounded-lg border border-[#222d3e] flex items-center justify-between">
                <span>
                  <b className="text-white">{leg.player}</b> {leg.side} {leg.line} {leg.market}
                </span>
                <span className="text-emerald-400 font-semibold">
                  {Math.round(leg.prob * 100)}% ({leg.odds != null && leg.odds > 0 ? `+${leg.odds}` : leg.odds})
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
