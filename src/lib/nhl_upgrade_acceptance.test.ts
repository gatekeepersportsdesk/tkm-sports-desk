import test from 'node:test';
import assert from 'node:assert/strict';
import {
  legIssue,
  ticketConflict,
  getCanonicalGameId,
  suggestTickets,
  priceTicket,
  DEFAULT_RULES,
  ParlayLeg
} from './parlay_core';
import {
  calculateContractPricing,
  SavedPickerLeg,
  migrateLegacyDailySnapshot
} from './picker_contracts';
import {
  buildOfficialParlayOfTheDay,
  freezeOfficialPotdParlay,
  getFrozenOfficialPotdParlay,
  RawPlayCandidate
} from './potd_parlay';
import {
  calcBetFinancials,
  summarizePersonalBets,
  createParlayBet,
  createPersonalBet,
  PersonalBet
} from './personal_bets';
import { evaluateNhlMarket } from '../model/nhl_engine';

const makeLeg = (o: Partial<ParlayLeg> = {}): ParlayLeg => ({
  id: 'leg_1',
  src: 'snapshot',
  sport: 'nhl',
  date: '2026-12-10',
  gameId: 'VAN_BUF',
  playerId: 101,
  playerName: 'Player A',
  team: 'VAN',
  opp: 'BUF',
  market: 'shots',
  side: 'OVER',
  line: 2.5,
  mu: 3.1,
  pm: null,
  r: 17,
  pLean: 0.62,
  tag: 'EDGE',
  inputs: 'REAL',
  availability: 'ACTIVE',
  overOdds: -110,
  underOdds: -110,
  teamKey: 'VAN_BUF|VAN',
  sportsbook: 'DraftKings',
  ...o
});

test('Acceptance 1: Opposing teams (VAN vs BUF and BUF vs VAN) are the same game and cannot form a cross-game ticket', () => {
  const vanLeg = makeLeg({
    id: 'van_skater',
    playerId: 101,
    team: 'VAN',
    opp: 'BUF',
    gameId: 'VAN_BUF'
  });
  const bufLeg = makeLeg({
    id: 'buf_skater',
    playerId: 102,
    team: 'BUF',
    opp: 'VAN',
    gameId: 'BUF_VAN'
  });

  // Canonical game ID sorts matchups so both equal BUF_VAN
  const vanCid = getCanonicalGameId(vanLeg.team, vanLeg.opp, vanLeg.gameId, vanLeg.date);
  const bufCid = getCanonicalGameId(bufLeg.team, bufLeg.opp, bufLeg.gameId, bufLeg.date);
  assert.equal(vanCid, 'BUF_VAN_2026-12-10');
  assert.equal(bufCid, 'BUF_VAN_2026-12-10');
  assert.equal(vanCid, bufCid);

  // Cross-game conflict must block opposing players in the same game
  const conflict = ticketConflict([vanLeg, bufLeg], 'cross');
  assert.match(conflict!, /Cross-game mode needs every leg from a different game/i);

  // Same-game (SGP) mode allows them because they share the game
  const sgpConflict = ticketConflict([vanLeg, bufLeg], 'sgp');
  assert.equal(sgpConflict, null);
});

test('Acceptance 2: Unconditional EV with push: pWin=0.45, pPush=0.20, pLoss=0.35, d=2.00 => EV = +0.10 per unit', () => {
  // 1. Contract pricing formula
  const pricing = calculateContractPricing(0.45, 100, 0.20); // +100 is decimal 2.00
  assert.equal(pricing.decimalPrice, 2.0);
  assert.equal(pricing.ev !== null, true);
  // EV = 0.45 * (2.00 - 1) - 0.35 = +0.10
  assert.ok(Math.abs(pricing.ev! - 0.10) < 1e-9, `EV expected 0.10 but got ${pricing.ev}`);
  assert.ok(Math.abs(pricing.evPercent! - 10.0) < 1e-9);

  // 2. NHL Engine evaluateNhlMarket
  const decision = evaluateNhlMarket({
    pOver: 0.45,
    pUnder: 0.35,
    pPush: 0.20,
    over: 100,
    under: -120,
    availability: 'ACTIVE',
    inputsSource: 'REAL'
  });
  assert.ok(decision.evOver !== null);
  assert.ok(Math.abs(decision.evOver! - 0.10) < 1e-9, `evOver expected 0.10 but got ${decision.evOver}`);
});

test('Acceptance 3: Financial tracking: $0.25 cash single at +100 that wins shows $0.50 returned and +$0.25 net', () => {
  const bet: PersonalBet = {
    id: 'bet_single_25',
    date: '2026-12-10',
    sport: 'nhl',
    player: 'Connor McDavid',
    market: 'shots',
    side: 'OVER',
    line: 3.5,
    odds: 100, // +100 (even money)
    stake: 0.05,
    stakeType: 'cash',
    stakeCents: 25, // $0.25
    result: 'HIT',
    createdAt: Date.now()
  };

  const fin = calcBetFinancials(bet, 5.0);
  assert.equal(fin.stakeDollars, 0.25);
  assert.equal(fin.returnedDollars, 0.50);
  assert.equal(fin.netPnlDollars, 0.25);
  assert.equal(fin.isBonus, false);

  const summary = summarizePersonalBets([bet], 5.0);
  assert.equal(summary.cashStakedTotalDollars, 0.25);
  assert.equal(summary.pendingCashStakeDollars, 0.00);
  assert.equal(summary.cashReturnedSettledDollars, 0.50);
  assert.equal(summary.settledNetCashPnlDollars, 0.25);
  assert.equal(summary.bonusReturnedDollars, 0.00);
});

test('Acceptance 4: Financial tracking: 5-leg $0.25 cash parlay with confirmed $30.00 return shows 1 ticket, $0.25 staked, +$29.75 net', () => {
  const parlay = createParlayBet({
    date: '2026-12-10',
    sport: 'nhl',
    legs: [
      { sport: 'nhl', player: 'P1', market: 'shots', side: 'OVER', line: 2.5 },
      { sport: 'nhl', player: 'P2', market: 'shots', side: 'OVER', line: 2.5 },
      { sport: 'nhl', player: 'P3', market: 'points', side: 'OVER', line: 0.5 },
      { sport: 'nhl', player: 'P4', market: 'shots', side: 'OVER', line: 1.5 },
      { sport: 'nhl', player: 'P5', market: 'points', side: 'OVER', line: 0.5 }
    ],
    odds: 11900,
    stake: 0.05,
    stakeType: 'cash',
    stakeCents: 25,
    payoutCents: 3000, // Confirmed $30.00 total cash returned
    result: 'HIT'
  });

  assert.equal(parlay.isParlay, true);
  assert.equal(parlay.legs?.length, 5);

  const fin = calcBetFinancials(parlay, 5.0);
  assert.equal(fin.stakeDollars, 0.25);
  assert.equal(fin.returnedDollars, 30.00);
  assert.equal(fin.netPnlDollars, 29.75);

  const summary = summarizePersonalBets([parlay], 5.0);
  assert.equal(summary.totalBets, 1); // Exactly 1 ticket
  assert.equal(summary.cashStakedTotalDollars, 0.25);
  assert.equal(summary.cashReturnedSettledDollars, 30.00);
  assert.equal(summary.settledNetCashPnlDollars, 29.75);
});

test('Acceptance 5: Losing $2 bonus ticket uses $0 cash and shows $0 cash lost', () => {
  const bonusBet: PersonalBet = {
    id: 'bonus_bet_1',
    date: '2026-12-10',
    sport: 'nhl',
    player: 'Leon Draisaitl',
    market: 'points',
    side: 'OVER',
    line: 1.5,
    odds: 140,
    stake: 0.4,
    stakeType: 'bonus',
    promoStakeCents: 200, // $2.00 promo stake
    result: 'MISS',
    createdAt: Date.now()
  };

  const fin = calcBetFinancials(bonusBet, 5.0);
  assert.equal(fin.isBonus, true);
  assert.equal(fin.stakeDollars, 0.00); // $0 of user cash used
  assert.equal(fin.promoDollars, 2.00);
  assert.equal(fin.returnedDollars, 0.00);
  assert.equal(fin.netPnlDollars, 0.00); // $0 cash lost

  const summary = summarizePersonalBets([bonusBet], 5.0);
  assert.equal(summary.cashStakedTotalDollars, 0.00); // $0 cash staked
  assert.equal(summary.settledNetCashPnlDollars, 0.00); // $0 cash lost
  assert.equal(summary.bonusReturnedDollars, 0.00);
});

test('Acceptance 6: Preserves historical cash amounts when unit settings change', () => {
  const cashBet: PersonalBet = {
    id: 'cash_bet_50',
    date: '2026-12-10',
    sport: 'nhl',
    player: 'Auston Matthews',
    market: 'shots',
    side: 'OVER',
    line: 3.5,
    odds: -110,
    stake: 0.1,
    stakeType: 'cash',
    stakeCents: 50, // 50 cents recorded
    result: 'HIT',
    createdAt: Date.now()
  };

  // With $5 unit setting
  const finUnit5 = calcBetFinancials(cashBet, 5.0);
  assert.equal(finUnit5.stakeDollars, 0.50);

  // Changing unit setting to $10 later must preserve exact recorded cash stake ($0.50)
  const finUnit10 = calcBetFinancials(cashBet, 10.0);
  assert.equal(finUnit10.stakeDollars, 0.50);
});

test('Acceptance 7: Pending wager appears in pending cash stake and stays out of settled P&L', () => {
  const pendingBet: PersonalBet = {
    id: 'pending_1',
    date: '2026-12-10',
    sport: 'nhl',
    player: 'Nathan MacKinnon',
    market: 'shots',
    side: 'OVER',
    line: 4.5,
    odds: -105,
    stake: 0.2,
    stakeType: 'cash',
    stakeCents: 100, // $1.00 pending cash stake
    result: 'PENDING',
    createdAt: Date.now()
  };

  const summary = summarizePersonalBets([pendingBet], 5.0);
  assert.equal(summary.pendingBets, 1);
  assert.equal(summary.settledBets, 0);
  assert.equal(summary.cashStakedTotalDollars, 1.00);
  assert.equal(summary.pendingCashStakeDollars, 1.00);
  assert.equal(summary.settledNetCashPnlDollars, 0.00); // Stays strictly out of settled P&L
  assert.equal(summary.cashReturnedSettledDollars, 0.00);
});

test('Acceptance 8: Official POTD: Unknown availability stays unknown and cannot enter official parlay; SAFE stays SAFE; 2-leg fallback displayed', () => {
  const candidate1: RawPlayCandidate = {
    id: 'c1',
    player: 'Player 1',
    team: 'EDM',
    opp: 'CGY',
    gameId: 'EDM_CGY',
    market: 'shots',
    side: 'OVER',
    line: 2.5,
    odds: -110,
    prob: 0.65,
    edge: 8.5,
    modelMu: 3.2,
    r: 17,
    inputsSource: 'REAL',
    availability: 'ACTIVE',
    sportsbook: 'DraftKings',
    bucket: 'EDGE'
  };

  const candidate2: RawPlayCandidate = {
    id: 'c2',
    player: 'Player 2',
    team: 'TOR',
    opp: 'MTL',
    gameId: 'TOR_MTL',
    market: 'points',
    side: 'OVER',
    line: 0.5,
    odds: -125,
    prob: 0.62,
    edge: 6.0,
    modelMu: 0.9,
    r: 60,
    inputsSource: 'REAL',
    availability: 'ACTIVE',
    sportsbook: 'FanDuel',
    bucket: 'SAFE'
  };

  // Candidate with unknown availability must NOT be allowed
  const candidateUnknownAvail: RawPlayCandidate = {
    id: 'c_unknown',
    player: 'Player 3',
    team: 'COL',
    opp: 'DAL',
    gameId: 'COL_DAL',
    market: 'shots',
    side: 'OVER',
    line: 3.5,
    odds: -105,
    prob: 0.64,
    edge: 7.0,
    inputsSource: 'REAL',
    availability: 'UNKNOWN', // Unknown availability!
    sportsbook: 'BetMGM',
    bucket: 'EDGE'
  };

  // 1. Build POTD requesting 2 legs: candidate1 (EDGE) and candidate2 (SAFE)
  const potd2 = buildOfficialParlayOfTheDay({
    edgePlays: [candidate1, candidateUnknownAvail],
    safePlays: [candidate2],
    legsCount: 2,
    poolChoice: 'mixed',
    gameChoice: 'cross'
  });

  assert.ok(potd2 !== null);
  assert.equal(potd2.ticket?.legs.length, 2);
  // Unknown availability must never enter ticket
  assert.equal(potd2.ticket?.legs.some(l => l.playerName === 'Player 3'), false);
  // Verify legs preserved accurate data
  assert.equal(potd2.ticket?.legs[0].playerName, 'Player 1');
  assert.equal(potd2.ticket?.legs[1].playerName, 'Player 2');

  // 2. Request 4 legs when only 2 qualify: must display 2-leg fallback
  const potd4 = buildOfficialParlayOfTheDay({
    edgePlays: [candidate1],
    safePlays: [candidate2],
    legsCount: 4, // Requesting 4 legs
    poolChoice: 'mixed',
    gameChoice: 'cross'
  });

  assert.ok(potd4 !== null);
  assert.equal(potd4.fallbackTo2Leg, true);
  assert.equal(potd4.ticket?.legs.length, 2);
  assert.match(potd4.ticketExplanation, /alternative|fallback/i);
});
