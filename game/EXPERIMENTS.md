# Rum-Runner experiments

Goal: a game whose **ending is as exciting as Ur's** and whose **balance of luck and skill is like Ur's**, with
**rules as simple as possible**. The starting point is `DESIGN.md`. Its simulation ideas were treated as
suggestions. Every variant here is measured the same way as Ur, checkers, backgammon and Five Crowns in
a report kept in a separate project, so the numbers compare directly.

## How each variant is measured

`experiment.js` runs each variant from `variants.js` through the same pipeline:

1. **Rule-of-thumb games.** 3,000 games between the design notes' greedy player measure stalls, length and the
   first player's advantage.
2. **Win-chance model.** A logistic model rates a position from what a spectator sees of both hands:
   - how many cards each hand is missing to go out;
   - how many melds it could lay down now;
   - its near-melds;
   - how many different cards would let it go out;
   - its target size and melds on the table.

   The model is refitted over three rounds of games with varied play, so it learns what each feature is worth.
   Fitting only to greedy games taught it things like "a complete meld in hand is bad", because greedy always lays
   one down at once.
3. **Skill levels.** Expert, Advanced and Casual choose among every way to finish the turn, rated by that model.
   They're tuned to give up 8, 18 and 40 points of winning chance a game, exactly as for the other games.
4. **Drama.** 6,000 Advanced-vs-Advanced games. A chance model is fitted on half and measured on the other half with the
   report's measures (`lib/measures.js`).
5. **Skill.** Expert vs Advanced, Advanced vs Casual and Expert vs Casual, 3,000 games each.

`compare.js` puts every variant in one table (`results/summary.md`) next to Ur's Advanced players. It also gives two
distances from Ur (0 = identical, about 1 = typically one "difference that matters" away):

- **Drama distance:**
  - winner behind in the last 10% (a difference of 10 points matters);
  - result still open at 90% of the way (10 points);
  - share of the excitement in the last quarter (10 points);
  - a side at 90% still lost (3 points);
  - the winner was at 20% or less at some point (5 points).
- **Skill distance:** Expert–Advanced, Advanced–Casual and Expert–Casual win rates (5 points each).

## Caveats

- **The best player is only about as good as the rule of thumb.** The rated players rate moves with the model above,
  which captures hand quality only roughly. So "Expert" here isn't near-perfect the way Ur's Expert is, and the
  measured skill gaps are probably smaller than a skilled human would find. The caveat applies to every variant
  equally, so variants can still be compared with each other.
- **The chances see both hands**, as in Five Crowns, so they're a spectator's chances, not a player's.

## Log

### Session 1 (2026-12-06)

**Fixes along the way**
- **Ace of spades bug.** The ace of spades is card 0, and the run finder treated 0 as "no card", so runs through it
  were never found. Fixed.
- **Bots passing cards back and forth.** About 5% of rule-of-thumb games stalled because both players passed the
  same few cards back and forth through the discard pile. Players now never take back a card they threw away
  (bot behaviour, not a rule), and stalls fell to under 1%. So the stalls weren't a flaw in the rules.

**Results so far** (Advanced vs Advanced for drama; Ur's Advanced players for comparison)

| Variant | Behind in last 10% | Open at 90% | Late share | Lost after 90% | Winner ≤20% | E–S / S–C / E–C | Verdict |
|---|---|---|---|---|---|---|---|
| Ur | 44% | 57% | 44% | 7.6% | 17% | 61 / 74 / 81 | |
| Baseline | 32% | 59% | 42% | 8.8% | 10% | 55 / 58 / 66 | Ending close to Ur's; skill looks low (see below) |
| Steal with 2+ cards | 28% | 63% | 39% | 6.6% | 11% | 53 / 59 / 61 | Slightly worse; steals become common (1 a game) |
| Go out only by stealing | – | – | – | – | – | 50 / 50 / 50 | **Broken**: 43% of greedy games and nearly all Advanced games stall |

**Is skill really that low?** No. The model-based rated players are weak: the best of them only beats the rule of
thumb 56% of the time. A look-ahead player (40 greedy play-outs per choice) beats:
- the rule of thumb **74%** (±5.5);
- the model-based best **77%** (±7).

Nearly all of that edge comes from the play-and-discard decision:
- look-ahead plays and discards, rule-of-thumb draws: 77%;
- look-ahead draws, rule-of-thumb plays and discards: 55%.

So Rum-Runner has a lot of room for skill. The Expert/Advanced/Casual gaps above understate it, because "Expert" is a
weak player. For comparison, in Ur Perfect Play beats the "Hold the middle" rule of thumb about 80% of the time.

### Session 1, continued: playing it, and better computer players

**Rule changes from playing `play.html`** (a page to play against the computer; `node build-play.js` builds it)
- **Length target.** Ur takes about 150 turns in about 15 minutes. A Rum-Runner turn takes longer, so the target is
  **70–80 turns** rather than Ur's turn count. Five Crowns, for comparison, runs about 106 turns.
- **No discard after a meld.** The turn is now: draw, then either discard, or lay down a meld (or steal) and draw
  back up to your target. A meld that leaves one card goes out by discarding it. Requiring the final meld to use every
  card instead made 91% of games unfinishable. With the rule of thumb, games are as long as with the original turn
  (53 turns). "Draw back up, then discard" was shorter (46 turns), because choosing the discard from a full hand is
  stronger.
- **Steal with 2+ cards, 8-card hands.** One test game had too little stealing.

  | Steal rule (rule-of-thumb players) | Steals a game |
  |---|---|
  | 3+ cards | 0.4 |
  | 2+ cards | 1.3 |
  | 2+ cards with 8-card hands | 2.3 (64 turns) |
  | 1+ card | 9.6 |

  Blocking helps stealing: a blocked meld can only be used by stealing.
- These rules are the variant `current`: 8 cards, steal with 2+, no discard after a meld.

**Better computer players.** The rule of thumb was too easy to beat. None of these players sees the opponent's hand
or the stock.
- **First look-ahead attempt.** Play-outs with the rule of thumb, with the opponent's hand dealt at random from the
  unseen cards, *lost* to the rule of thumb. Picking the best of many noisy options mostly picks noise, and the
  earlier 74% came from peeking at the opponent's hand. Comparing options on the same deals helped. So did overruling
  the rule of thumb only when the play-outs clearly disagree (by more than √n wins). It still only reached about 60%.
- **`smart.js`, a smarter rule of thumb.** It knows which cards blocking has made dead, keeps cards that could steal
  an opponent's meld (especially in pairs), avoids discards that fit cards the opponent picked up, and prefers melds
  that few unseen cards could extend. It beats the rule of thumb **about 75–78%**. One idea backfired: keeping back
  cards that would let the opponent steal its own melds clogged its hand. It won only 51%, in games 30 turns longer.
- **Look-ahead on top of `smart.js`.** 100 play-outs per choice, on the same deals, with the cards the opponent took
  from the discard pile kept in their hand. It beats `smart.js` **57.5%** (±5). With 30 play-outs it was no better.
- **In the page:** Beginner, Casual (rule of thumb), Advanced (`smart.js`) and Expert (look-ahead, 100 play-outs).

## Duplicate deals and strategy questions (rules being played now: 'fun')

**Duplicate deals** (duplicate.js): every deal is played twice with the players swapping seats, and each seat draws
from its own half of the stock (`state.stocks` in rules.js), so a seat gets the same cards whoever sits there. Advanced
against itself scores exactly 50.0%, so the duplication is exact. It cancels the luck only when the two players rarely
choose differently: with one weight changed slightly (takeAt 3 → 4) the same seat won both games 95% of the time
(chance: 50%), but between Advanced and Casual 39% (chance: 38%), and for most single-habit changes the margin was
no better than ordinary games (±1.2 either way). One different discard changes what the opponent picks up, and the
games drift apart within a few turns. In Rum-Runner the luck is in the interplay, not in the cards a seat is dealt.

**Strategy questions** (habits.js, 3000 duplicate pairs each, against the usual Advanced; results/habits-fun.md):
stealing is essential (never stealing: 8%; preferring your own meld to a steal: 15%), and Advanced already steals
whenever it can (50.0%, identical games). Laying melds down as soon as possible: 32%; ignoring how stealable a meld
is: 36%; never laying down a meld at all, only stealing or melding to go out: 43%. Never taking from the discard pile:
33%; taking a discard only for a set or a steal: 54%. Discarding ranks the opponent threw away: 56%. Preferring sets:
52%; preferring runs: 42%. Watching what the opponent picked up more closely: 42%.

Together, takeAt 6, theirDiscards 2, set 6 / run1 3 / run2 1 and exposure 5 score 62.9% ±1.2 against the usual
Advanced (82 turns), close to Expert's 66%, at Advanced's speed. Not adopted yet.

## The learned player (learned.js, train-learned.js)

A small neural network (24 inputs about the position, 32 hidden units) rates "my chance of winning" from where a
player sits: their own hand, the table, the discard pile, the opponent's hand size and the cards they picked up. To
choose, the player rates the position each way of finishing its turn would leave, before drawing back up. Generation 0
learns from Advanced's games, each later one from the previous generation's own games, with 8% random choices so
it also sees positions good players avoid. 20,000 games a generation, about 40 seconds.

- With only the position, it reached 30% → 44.5% → 51.5% → 54% against Advanced, then levelled off at 51-54%.
- With two more inputs (how much worse Advanced rates the choice than its favourite, and whether it is that
  favourite), it starts from Advanced's judgement and learns where to depart from it: 67-70% from the first
  generation. Generation 3, checked on fresh deals: **69.5% ±1.0 against Advanced, 84.9% against Casual, and 59.8%
  ±4.5 against the look-ahead Expert** (which beats Advanced 58%). About 10 ms a game, against about a minute for
  look-ahead. It is now the page's Expert (on the default rules; with other rules the page falls back to look-ahead).
- It plays differently: it lays down fewer melds (one or two before going out, against two or three) and goes out
  with a longer one built in its hand, where it can't be stolen. Between two learned players: **47 turns and 2 steals
  a game, against 80 turns and 6 steals** between two Advanced players. If skilled human players find the same plan,
  the back-and-forth would fade at a high level.

## Melds needed to go out (cfg.meldsToGoOut; results/need-melds.md)

The learned player goes out with one long meld built in its hand, which is against the spirit of the game. Requiring
k melds in front of you before you go out caps the last meld at 7 - k cards. A learned player was trained for each k
(train-learned.js, learned-need<k>.json), and each rule measured between learned players, between Advanced players,
and for skill (rule-study.js, then called need-melds.js).

| k (last meld) | 0 (7) | 1 (6) | 2 (5) | 3 (4) | 4 (3) |
|---|---|---|---|---|---|
| Learned games: turns | 47 | 45 | 52 | 55 | 60 |
| steals | 2.3 | 3.4 | 6.2 | 7.1 | 11.3 |
| winning play (cards) | 5.5 | 5.0 | 4.1 | 3.6 | 3.0 |
| lead changes | 1.6 | 1.5 | 2.0 | 2.1 | 2.6 |
| excitement | 112 | 109 | 125 | 119 | 139 |
| comebacks | 3% | 7% | 12% | 2% | 1% |
| Advanced vs Casual | 80.4% | 80.4% | 79.4% | 72.5% | 60.4% |
| Learned vs Casual | 85.9% | 85.6% | 81.4% | 70.4% | 68.9% |
| Advanced games: turns (unfinished) | 76 (0.4%) | 76 | 83 | 109 | 145 (7.6%) |

More melds needed means more stealing and back-and-forth, but less skill from k = 3. Best for strategy: k = 2 (skill
as without the rule, steals nearly tripled, the most comebacks). Best for drama: k = 4 (most steals, lead changes and
excitement; long games between Advanced players). Jokers are tested with both.

## Jokers (cfg.jokers, cfg.jokerSteal; results/jokers.md)

Wild cards: a meld needs 2 real cards; in a run jokers fill gaps and extend it (up, then down); `jokerSteal` says
whether a joker may be used to steal. With jokers off everything plays exactly as before (checked against a copy of
the code from before jokers, to the last digit). Tested with 2 and 4 melds needed to go out, 2 or 4 jokers, stealing
with jokers allowed or not; a learned player trained for each.

- **Luck vs skill:** jokers don't add luck for Expert players. Expert vs Casual: 2 melds 81% without jokers, 79-84%
  with; 4 melds 69% without, 72-78% with. The Expert gains most from them (vs Advanced 55% → 68-80%), partly
  because Advanced's handling of jokers is untuned (it keeps them and counts them as a partner, nothing more):
  Advanced vs Casual falls with jokers (2 melds 79% → 68% with 4 jokers; 4 melds 60% → 50%).
- **Length:** jokers shorten games between Expert players at 2 melds (53 turns → 42 with 2 jokers, 36 with 4; 31-40
  if they can't steal). At 4 melds: 60 → 52-59 (42-48 if they can't steal). Between Advanced players they make games
  longer when jokers can steal (4 melds, 4 jokers: 210 turns, 7.6% unfinished).
- **Drama** (learned players; differences under about 10 points of excitement or 3 points of a percentage are noise:
  the same rule measured twice gave excitement 125 and 136): jokers that can steal at 4 melds with 4 jokers had the
  most excitement (166) and lead changes (2.9), and 9% comebacks against 2% without jokers. Jokers that can't steal
  mostly speed the game up, with less stealing and no more drama.
- Best so far: **4 melds needed, 4 jokers that can steal**: the most drama, and the skill lost at 4 melds comes back
  (learned vs Casual 78%). At 2 melds jokers change little except shortening the game.

## The rules now: 2 melds in front to go out, no jokers

Sean's decision: keep "at least 2 melds in front of you to go out" (it combines strategy and drama, and without a
required meld players just wait for a hidden rummy, which is already a game), and leave jokers out (too much
complication for the drama or strategy they add). The 'fun' variant now includes meldsToGoOut 2 ('fun-any' is the
version before it; its learned models were renamed learned-funany-*). Jokers stay in the engine as an option that is
off, for re-running the experiments; the page no longer offers them.

The learned player was retrained on these rules (generation 3: 61.3% ±1.2 against Advanced on fresh deals) and is now
the Expert everywhere, including levels.js (6,000 games between Experts in under a minute, instead of 1,200 in an
hour). Levels on these rules (results/levels-fun.md): Advanced vs Casual 79.1%, Expert vs Advanced 62.8%, Expert vs
Casual 84.8% (Ur: 73.8%, 60.8%, 81.3%). Turns: Casual 43, Advanced 86, Expert 53.

## Three players (multi.js; results/three-players.md, results/three-players-advanced.md)

The engine now takes any number of players (cfg.players; seats play in order; by default you may steal from any
opponent, cfg.stealFrom 'next' or 'prev' limits it to one neighbour). Two-player results are unchanged to the last
digit. multi.js measures drama the same way for any number of players (a conditional-logit spectator model; see its
header), so 2- and 3-player games are compared with the same code. A learned player was trained for three players
(learned-fun3.json; its inputs add the next most dangerous opponent; alone against two Advanced players it wins 47.5%,
fair share 33%).

Same rules, same two decks, 3000 games each:
- Expert play (the learned player for three players): works well. 0% unfinished; 71 turns in all (24 each) against 53 (27 each) with two;
  steals double (10.5 a game); seats fair (33/33/34%); 73% of steals are from the leader (players gang up on whoever is
  ahead, a natural balance); stock reshuffles rare (0.27 a game). Drama: share of excitement in the last quarter as
  with two (54% vs 52%), lead changes 2.1 vs 1.9, the winner wasn't the favourite in the last 10% in 62% of games (35%
  with two), comebacks from 40% of a fair share 7% (0%).
- Skill, as strengths in a Luce model (P(win) = strength / sum of strengths): learned / Casual 5.5 with two players,
  4.1 with three; Advanced / Casual 3.6 and 3.2; learned / Advanced 1.65 and 1.9. About the same as with two.
- Advanced players get stuck: 12% of games unfinished at 900 turns (1.1% with two), mean 212 turns against a median
  of 100. Each holds a meld back because laying it down exposes it to two thieves (Advanced's exposure weight). With
  exposure 1 instead of 3: 3% unfinished; exposure 0: 2%; with one Casual at the table: 0%. Rule fixes tried with
  Advanced players: steal only from the next player 7.0%, only from the previous player 7.1%, 1 meld to go out 9.4%;
  none needed for Expert or Casual play. Casual 3-player games are fine (52 turns, 0.1% unfinished).
Conclusion: three players need no rule change. The stuck games are the Advanced player's over-caution, not the rules.

## Breaking the standoff (smart.js: stallBonus, patience)

Why do Advanced players get stuck? Each holds melds back because a meld on the table feeds the others' steals, and
against cautious opponents that is right: every way of laying down sooner lost to today's Advanced (3 players: alone
against two of today's; fair 33%. 2 players: duplicate matches; fair 50%):
- a bonus for a meld still needed to go out: +4 32.2% / 49.0%, +12 26.7% / 45.2% (stuck 3-player games 13% → 2-5%)
- less worry about steals when an opponent is ahead: 27.9-30.8% / 43.6-48.7%; exposure 2 instead of 3: 29.5% / 48.2%
- a bonus for "an advantage" (the play gives me the melds I need, and I'm level or ahead in the race): 20.6-32.3% /
  31.7-45.3%, worse still.
A standoff breaker that only grows once a game drags on costs nothing: after `patience` rounds, laying down is worth
`stallBonus` more per 10 rounds. After 50 rounds, +8: stuck 3-player games 13.3% → 0.1%, 34.2% / 49.7%. Now standard
(ONE_CARD). With it: Advanced 2-player games 83 turns (0.2% unfinished), 3-player 128 turns (0.5%); Advanced vs Casual
78.7%, Expert vs Advanced 63.0% (levels-fun).

## Meld on reshuffle (cfg.meldOnReshuffle; results/reshuffle-melds.md)

Sean's idea for stopping players from hoarding melds: each time the stock runs out, before reshuffling, every player
(in seat order from the one drawing) lays down one meld they hold (their choice; never their whole hand). 3000 games
each, with Expert, Advanced and Casual players, 2 and 3 players.
- It fixes the standoff by itself: 3 cautious Advanced players without the standoff breaker 11.0% unfinished, 206
  turns on average → 0.2%, 110 turns. With the breaker too: 127 → 109 turns.
- It hardly ever comes up in good or casual play: forced melds per game, Expert 0.08 (2 players) and 0.6 (3); Casual
  0.0-0.02. Those games are unchanged (length, steals, drama, seats).
- Skill unchanged (Advanced vs Casual, Expert vs Advanced and Casual all within the margins).
- Drama between 3 Advanced players improves: share of excitement in the last quarter 46% → 54% (39% → 53% without the
  breaker), fewer games where someone falls far behind early.

## Four and five players (results/players-2-to-5.md)

Same rules, same two decks (5 hands of 7 is 35 of the 104 cards). Experts trained for 4 and 5 players
(learned-fun4.json: alone against 3 Advanced 43.9%, fair 25%; learned-fun5.json: alone against 4 Advanced 58.0%, fair
20%). 3000 games each.
- Between Experts it works at every size: no stuck games, fair seats. Turns in all (each): 2 players 52 (26), 3 71
  (24), 4 77 (19), 5 122 (24). Stock reshuffles 0.06, 0.28, 0.56, 1.65 a game. Drama holds up or grows: share of the
  excitement in the last quarter 49-55%, lead changes 1.6 → 2.6, winner not the favourite in the last 10% 35% → 69%.
- Luck grows with more players. As Luce strengths (an Expert alone against Casual players: P = s / (s + (n-1)·1)):
  Expert / Casual 5.1, 4.2, 3.7, 2.6 for 2-5 players; Advanced / Casual 4.2, 3.2, 2.4, 2.3.
- Casual games stay short (44, 53, 65, 76 turns) but get chaotic: steals a round 0.36, 0.97, 1.6, 2.1.
- Advanced games get long (83, 125, 213, 356 turns; its standoff breaker waits 50 rounds), and at 5 players Advanced
  is badly placed: a lone Casual beats 4 of them 22% of the time (fair 20%), a lone Expert 58%. No hoarding cuts
  Advanced games to 147 (4 players) and 221 (5), but at 5 players it fires often even for Experts (5 forced melds a
  game), so it changes that game rather than just backing it up.

## Look-ahead on top of the Expert (grandmaster.js; headroom.js, results/headroom.json)

Grandmaster: for each play or discard, the Expert's 4 favourite options are each played out n times (the unseen cards
dealt at random from what it hasn't seen, the same deals for every option, the Expert on both sides), and it switches
from the Expert's favourite only when another option wins clearly more often (by 1 standard error of the deal-by-deal
difference). Optionally the play-outs stop after `depth` decisions and the learned model's estimate stands in for the
result. Duplicate matches against the Expert (n = 50):
- depth 4: 42.8% ±2.1; depth 10: 47.8% ±2.1; depth 20: 49.4% ±2.1 (1000 deals each); to the end: 48.5% ±3.2 (400).
  The model is good at ranking the options in front of it, worse at judging positions several moves on, so stopping
  early hurts; and 50 play-outs are too noisy to separate options that are a point or two apart.
- Time per game on one core: 1.3 s (depth 4), 2.4 s (10), 4.5 s (20), about 10 s (to the end).

How much is there to find? headroom.js took 400 decisions from games between Experts and rated the Expert's 4 favourite
options with 2000 play-outs each to the end; one half of the play-outs picks the best option, the other half measures
it against the Expert's choice:
- The Expert's choice gives up 0.31 ±0.20 points of winning chance per decision (picked and measured on the same
  play-outs: 0.98, which flatters). It was also the best of the 4 in 43% of decisions; the median loss is 0; it gives
  up more than 3 points in 9% of decisions.
- By kind: discards 0.25 (334 decisions), laying down 0.43 (36), steals 0.82 (30). Later in the game it matters more:
  0.22 points a decision in turns 0-9, 0.46 from turn 30.
- About 26 decisions a game: some 8 points of winning chance a game, so a player that always found the best of the
  Expert's 4 favourites would beat the Expert something like 55-58% of the time. That's an estimate of the room just
  above the Expert, not the ceiling: it leaves out draws, options outside the 4, and better play later on.
- Finding that edge takes thousands of play-outs per option: about 50 s of one core per decision, minutes a game on
  all cores. Too slow to play with, so no Grandmaster level for now. It's fast enough to judge moves after the event.

The draws (headroom-draws.js, results/headroom-draws.json): the Expert draws by Advanced's rule of thumb (take the top
of the discard pile when keeping it is worth enough). 600 draws from games between Experts where both were open, before
the turn's play (not the draws back up after a lay-down or steal), each rated with 4000 play-outs per draw to the end:
- It gives up -0.03 ±0.08 points a draw (honest; flattering 0.24): nothing the play-outs can find.
- It draws from the stock 74% of the time, and rightly: taking the discard instead would lose 1.8 points on average
  and is better only 14% of the time. When it takes the discard (26%), it's closer to a coin flip: the stock would be
  better 51% of the time but worse on average (by 0.6 points); the honest estimate there is 0.43 points given up, a
  hint that it takes the discard a little too readily in close cases.
- It gives up more than 3 points on 2% of draws.
So the room above the Expert is in its plays (0.3 points a decision), not its draws.

## Expert iteration (expert-iteration.js; results/expert-iteration.log)

Training the learned player towards what the play-outs prefer (the AlphaZero idea). Tried first on 1000 rated positions
(6 options each, 250 play-outs per option), duplicate matches against the Expert, 4000 deals:
- Win chances as plain targets: 47.5% at the gentlest setting, worse when trained harder; the model learns which
  positions are good and loses the small differences between the options of one position.
- Ranking the options of each position (listwise loss): 48.2%, 47.3%, 42.6% as the training gets stronger.
- Ordinary rows only (a choice and whether that player won, from fresh games): 48.5%.
- Play-outs that keep the opponent's real hand (a test of whether guessing the hand at random misleads the play-outs):
  40.9%. So the random guess isn't the main problem.
With this little data every kind of further training made the Expert a little weaker. The overnight run (3 rounds of
8000 positions, the data piling up across rounds, six training settings a round picked by a trial match) tests whether
more data turns that around.

Overnight (6 hours; 8000, 16000 and 24000 rated positions, about 67,000 ordinary rows a round): no new champion.
Trial matches against the Expert (4000 deals; ±1.0):

| Setting | Round 1 | Round 2 | Round 3 |
|---|---|---|---|
| ranking, rate 3e-5 | 42.9% | 42.7% | 41.2% |
| ranking, rate 1e-4 | 43.4% | 43.5% | 44.5% |
| ranking, rate 3e-4 | 44.0% | 47.7% | 48.7% |
| ranking only, no ordinary rows | 40.7% | 42.6% | 43.1% |
| ordinary rows only | 49.1% | 49.9% | 49.9% |
| ranking 0.3, rate 1e-3 | 45.3% | 44.1% | 47.8% |

The best each round (ordinary rows only), on fresh deals: 49.8%, 49.9%, 49.6% against the Expert; 61–63% against
Advanced. In other words, the Expert again.
- Ranking towards the play-outs gains with more data (44.0 → 47.7 → 48.7%) but hasn't caught up with the Expert, let
  alone passed it.
- Training fits the play-outs better (held-out loss down, and in round 3 the favourite is the play-outs' best 40% of
  the time instead of 34%) and still plays worse. The play-outs (the Expert on both sides, hands guessed at random) are
  an imperfect teacher, and agreeing with them more isn't the same as winning more.
- The Expert looks close to a local optimum for this network (32 hidden units, these features).

## Passing (passing.js; results/passing.md, results/passing-no-hoarding.md)

The rule "you can't discard a card you took from the discard pile this turn" came from the design notes (ordinary
rummy) and was never tested. Without it a player can pass: take the top discard and throw it straight back. The usual
computer players only take a discard they want, so they never would. `drawer` is the Expert thinking one step ahead
about where to draw from: the top discard (and then whatever it would do with it, which may be to throw it back) or
the stock (averaged over 12 cards it might draw). `cfg.discardTaken` allows passing. 4000 deals each, played both ways:

| | Core rules | With No hoarding |
|---|---|---|
| The same player passing or not, passing allowed | 50.7% ±1.0 | 49.7% ±1.0 |
| Passes a game when both may pass | 3.7 | 3.7 |
| Game length, passing allowed / not | 57.8 / 56.0 turns | 57.3 / 56.0 turns |
| Unfinished games | 0% | 0% |
| Against Advanced, passing allowed / not | 59.9% / 61.3% (±1.1) | 59.5% / 60.1% (±1.1) |

Passing gets used (about twice a game by a player who looks for it), but it's worth nothing: the player who passes
does no better than the same player who can't. Games get about 2 turns longer and never stall, and the gap between
the Expert and Advanced stays the same within the margin of error. So the rule is gone: from the rules sheet, the
README, the walkthrough and the play page (which sets `discardTaken: true`).
(The computer's own habit of never taking back a card it threw away itself stays: that's what stops two computer
players passing the same card back and forth.)
