# Rum-Runner — Design Notes and Simulation Plan

## 1. Design goals

- **Luck/skill balance similar to the Royal Game of Ur.** A stronger player should win clearly more often than a weaker one, but luck still matters.
- **Frequent late-stage lead swings.** The trailing player should usually still have a realistic chance near the end.
- **Simple rules.** Keep the core small; only add a rule if simulation shows it is needed.
- **Win by going out.** No end-of-game point counting.
- **Interaction.** Laying down a meld can block the opponent's plans, and the blocked cards can become ammunition for a steal.

## 2. Terminology

- **Run:** 3+ consecutive cards of the same suit (e.g. 5♥ 6♥ 7♥).
- **Set:** 3+ cards of the same rank (e.g. 8♠ 8♦ 8♣).
- **Meld:** a run or a set.
- **Your side:** the melds lying face-up in front of you.
- **Steal:** adding cards from your hand to an opponent's meld, which then moves to your side.
- **Target hand size:** `clamp(7 − number of melds on your side, 3, 7)`.

## 3. Baseline rules (starting point for simulation)

**Components:** two standard 52-card decks shuffled together (104 cards), no jokers. Two players.

**Deal:** 7 cards each. The rest form a face-down stock. Turn the top stock card face up to start the discard pile.

**Turn sequence:**

1. **Draw.** Draw cards one at a time until your hand holds *target + 1* cards. For each card, choose the top of the stock or the top of the discard pile. Normally this is one card; it is more after you laid down a meld on your previous turn, or after your meld was stolen.
2. **Play (optional, at most one):**
   - Lay down **one** new meld from your hand onto your side, or
   - **Steal** an opponent's meld by adding at least 3 cards from your hand so the result is still a valid meld. The whole meld moves to your side.
3. **Discard** one card face up, if you have any cards left. You may not discard a card you took from the discard pile this turn.
4. **Going out:** if your hand is empty after steps 2–3, you win. In practice, you go out by playing all but at most one card, then discarding the last one.

**Blocking rule:** no two melds anywhere on the table may "match" (both sides count). This is what lets the first player to lay down a hearts run spoil the opponent's hearts run.

**Stock runs out:** shuffle the discard pile, except its top card, to form a new stock.

**Effect of the hand-size rule:**

- Laying down or stealing a meld reduces your target by 1.
- Having a meld stolen raises your target by 1, which gives you more cards and options (catch-up).
- With 0 melds you would need a single 7-card meld to go out. At 4+ melds (target 3), any 3-card meld or 3-card steal goes out.

## 4. Open rule choices (simulation parameters)

| Parameter | Options | Baseline |
|---|---|---|
| `steal_min_cards` | 1, 2, 3 | 3 |
| `steal_exact` | exactly `steal_min_cards` vs. at least | at least |
| `block_scope` | `whole_table`, `own_side` | `whole_table` |
| `block_match_run` | same suit; same suit + overlapping ranks; same suit + same start or end card | same suit |
| `block_match_set` | same rank; none | same rank |
| `block_applies_to_steals` | the stolen meld must still satisfy the blocking rule on its new side, or it is exempt | exempt |
| `go_out_mode` | **A:** any play; **B:** only by adding to an existing meld; **C:** only by stealing | A |
| `add_to_own_melds` | allowed (counts as the turn's play) / not allowed | not allowed |
| `own_add_min_cards` | 1, 2, 3 (if adding to own melds is allowed) | 1 |
| `hand_max`, `hand_min` | e.g. (7, 3), (8, 3), (7, 4) | (7, 3) |
| `ace` | low only; high or low (no wrap); wrap-around | high or low, no wrap |
| `set_duplicate_suits` | sets may repeat suits (two decks) / must be distinct suits | may repeat |
| `refill_source` | stock or discard per card / stock only | stock or discard |
| `decks` | 1, 2 | 2 |

Keep every parameter at its baseline value unless that parameter is the one being tested.

## 5. Instructions for the simulation code

### 5.1 Engine

- Put all rule choices in one config dataclass (section 4), so any configuration can be run by name.
- The game engine must be deterministic given a random seed.
- Represent the two decks with duplicate-aware card IDs, so the two copies of 7♥ are distinct objects.
- Log one record per turn: the turn number, the active player, each player's hand size and target, the melds on each side, the action taken (draw source, play type, steal yes/no, discard) and the stock size.
- Add a turn cap (e.g. 400 turns). Record games that hit the cap as **stalled**. Do not count them as wins for either player.

### 5.2 Unit tests

- Meld validity for runs, sets and aces under each `ace` option.
- Blocking rule under each `block_match_*` and `block_scope` option.
- Hand-size accounting: after every turn, the active player's hand is target − (cards played + 1) + 1 when no play is made.
- Card conservation: hands + stock + discard pile + melds always total 104 cards.
- Steal legality, including runs extended at one end versus both ends.
- Going-out detection under each `go_out_mode`.

### 5.3 Players (bots)

1. **Random:** chooses uniformly among legal actions.
2. **Greedy heuristic:** always makes a play when one is available, preferring steals, then plays that go out. Draws from the discard pile if that card completes or extends a partial meld. Discards the card with the fewest connections to other cards in hand.
3. **Strong:** information-set Monte Carlo search (determinize hidden cards, run greedy rollouts, pick the action with the best win rate). Use it to measure how much skill matters, and as the reference player.

Use the same bot definitions for every configuration so results stay comparable.

### 5.4 Win-probability curve

- After each turn, estimate P(player 1 wins) from the **spectator view**. Only public information is known: the melds, the discard pile, and cards each player was seen taking from the discard pile.
- Estimate by Monte Carlo. Resample the unknown cards consistently with the public information, play out with the greedy bot, and repeat about 200 times.
- This is expensive, so compute it on a subsample of games (e.g. 500 per configuration). A cheaper alternative is to fit a value model (logistic regression or gradient boosting on state features) to game outcomes, check it against the rollouts, then use it on every game.
- Measure time as a **fraction of the game** (turn ÷ total turns). Ignore the first 10% of the game.

### 5.5 Metrics per configuration

- **First-player win rate** (should be near 50%).
- **Game length:** mean and spread of turns; stall rate.
- **Steals per game**, and the fraction of games decided by a steal.
- **Comeback rate:** fraction of games where the eventual winner's win probability fell below a threshold during the last third of the game. Report thresholds of 20%, 25% and 33%.
- **Late lead changes:** number of times the curve crosses 50% in the last third of the game.
- **Late swing:** total absolute change in win probability during the last third.
- **Drama (CardStock-style):** average depth of the eventual winner's deficit while they were behind.
- **Skill gap:** win rate of strong vs. greedy and greedy vs. random. This is the luck/skill balance measure.
- Report 95% bootstrap confidence intervals for every metric.

### 5.6 Experiment plan

1. Run the baseline: about 10,000 greedy-vs-greedy games for the cheap metrics, plus the win-probability subsample.
2. **One-at-a-time sweeps:** change a single parameter from the baseline and keep everything else fixed. Priority order:
   1. `go_out_mode`
   2. `steal_min_cards`
   3. `block_match_run`
   4. `add_to_own_melds`
   5. `hand_max`/`hand_min`
3. Take the 2–3 most promising parameters and run a full factorial grid over them.
4. Run the skill-gap matchups on the finalists.

### 5.7 Comparison with Ur

- Compute the same metrics for Ur (Finkel rules) using the existing solver: exact win probabilities, the same time normalization and the same thresholds.
- Use them as the reference row in every summary table.

### 5.8 Output

- One CSV per configuration with per-game results, and a summary CSV with one row per configuration.
- Plots:
  - the average win-probability curve of the eventual winner, for each configuration plus Ur
  - comeback rate vs. skill gap scatter, one point per configuration

## 6. What "good" looks like

- First-player win rate between about 47% and 53%.
- Stall rate near 0%, and game length short enough to play in a sitting.
- Comeback rate and late swing at or above Ur's.
- A clear skill gap (strong beats greedy reliably) without luck being irrelevant. Ur's skill gap is the benchmark.
- The fewest rules that achieve the above.
