# Rum-Runner

**A rummy race for two to four scoundrels.**

Race to unload your cargo before your rivals unload theirs. Pack it into casks, but beware: any rival can top up your
cask with their own rum and roll it away. Your treasure is never truly yours, the tide turns fast, and no lead is ever
safe.

- **[Learn to play, step by step](https://seandata8.github.io/rum-runner/)**: an animated walkthrough of one short game
- **[Play against the computer](https://seandata8.github.io/rum-runner/play.html)**: Beginner, Casual, Advanced or Expert, in the Android app's two looks, chosen in the menu: Pirate (a pirate ship, treasure map cards, a cannon salute when you win) or Prohibition (a wooden motorboat, art deco cards, fireworks when you win)
- **[Printable rules](rules-sheet/rum-runner-rules.pdf)**: everything on one page

## The rules

**You need** two ordinary decks shuffled together (104 cards, no jokers).

### Set up

- Deal **7 cards** to each player.
- Put the rest face down as the **stock**, and turn its top card face up to start the **discard pile**.
- Whoever was most recently on a boat goes first. After that, the last game's winner goes first. Play goes clockwise.

### How to win

Be the first to **get rid of all your cards**.

- If your final play leaves you one card, discard it and you're out.
- You can only go out if you **already** have **at least 2 casks** in front of you.

### Casks

A **cask** is a group of cards you lay down in front of you: a set or a run. (Rummy players call it a meld.)

- **Set:** 3 or more cards of the same rank, such as 7♣ 7♥ 7♦. The same card twice is fine (7♣ 7♣ 7♥).
- **Run:** 3 or more cards in a row in one suit, such as 4♠ 5♠ 6♠. An ace can be low (A 2 3) or high (Q K A), but a
  run doesn't wrap around (no K A 2).

### Your target

Your target is **7 minus the casks in front of you**, never below 3. No casks: 7. Two casks: 5. Four or more: 3.

### Your turn

1. **Draw** one card at a time, each from the stock or the top of the discard pile, until you hold **one more than
   your target**.
2. **Then do one thing:**
   - **Discard** a card, *or*
   - **Lay down one cask** in front of you, *or*
   - **Steal:** add 1 or more cards from your hand to any opponent's cask, such as an 8♠ onto their 5♠ 6♠ 7♠.
     **The whole cask moves to your side.**
3. **After laying down a cask or stealing, match your new target** by discarding or drawing new cards as needed.

A steal changes two targets: you gain a cask (your target goes *down* one) and they lose one (theirs goes *up* one, so
they draw more on their next turn).

### Good to know

- You can't add cards to your own casks. You can only extend an opponent's cask, and that steals it.
- A new cask is always its own cask, even if it matches one you already have (a second set of 6s stands alone, and
  gets stolen separately).
- If a turn leaves the discard pile empty, turn over the top card of the stock to start it again.
- If the stock runs out, shuffle the discard pile (all but its top card) to make a new stock.

### Extra rules (just in case)

- **No hoarding.** When the stock runs out, before you reshuffle, everyone who holds a cask must lay one down (their
  choice of cask, but not their whole hand). It stops players sitting on their casks for fear of being robbed.
- **Five players.** It works, but expect a longer game where luck plays a bigger part.

### A pirate's wisdom

- **Stealing is also defense.** If a rival has 2 casks and is close to going out, steal one: they're back to 1 cask
  and can't go out.
- **Watch the discard pile.** What your rivals pick up tells you what they're building.
- **Mind your discards.** A card that fits one of your own casks lets the next player steal the whole thing.
- **Know when to lay it down.** A cask in your hand can't be stolen, but it won't help you go out until it's on the
  table.

## What's in this repository

| | |
|---|---|
| `site/index.html` | The walkthrough. `node site/build.js` assembles the whole website in `_site/`. |
| `game/play-template.html`, `game/fonts/` | The page to play against the computer, drawn on a canvas: a port of the Android app's Pirate and Prohibition themes. `node game/build-play.js` builds `game/play.html` from it, with the rules and the computer players inlined. Its fonts are open license (licenses beside them). |
| `game/play-classic-template.html` | The earlier, plain version of that page (with the "How the game swung" chart), built to `game/play-classic.html` by the same script and published as [play-classic.html](https://seandata8.github.io/rum-runner/play-classic.html). The Android app's rules check (`tools/check-rules.sh`) plays its games through this page. |
| `game/rules.js` | The rules engine. |
| `game/greedy.js`, `game/smart.js`, `game/learned.js`, `game/ai.js` | The computer players: Beginner (Casual, but half the time it discards a random card), Casual, Advanced and Expert (a small neural network trained on thousands of games of self-play, `game/results/learned-fun.json`). |
| `rules-sheet/` | The one-page rules sheet ([Quarto](https://quarto.org) and Typst: `quarto render rum-runner-rules.qmd --to typst`). |

The rules were chosen with simulations of many variants, measuring each for drama and for the balance of luck and
skill; that research lives in a separate project. The scripts here need only [Node.js](https://nodejs.org) (18 or
later), with no packages to install. The website is published to GitHub Pages by `.github/workflows/pages.yml` on
every push to `main`.
