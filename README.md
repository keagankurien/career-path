# Career Path

A daily football puzzle in the style of a path-drawing game: draw one line through every square of the pitch, passing through each club badge in the order the player played for them.

## Run it
It is a static site with no build step. Open `index.html` in a browser, or serve the folder:

    python3 -m http.server 8000

## Files
- `index.html` – page structure
- `styles.css` – pitch theme, light and dark
- `data.js` – clubs (name, short code, colours) and player careers
- `game.js` – puzzle generator, drawing input, scoring, daily rotation

## How puzzles are made
1. Pick a player. Daily mode uses a fixed rotation keyed to the date; Practice picks at random.
2. Grid size follows career length: up to 4 clubs is 5×5, up to 7 is 6×6, longer is 7×7.
3. A random line through every square is generated (a snake path scrambled with "backbite" moves).
4. Clubs are placed along that line in career order, first square to last.

Any line that fills the grid and hits the clubs in order is accepted, not only the generated one.

## Adding players
Add clubs to `CP_CLUBS` and a player to `CP_PLAYERS` in `data.js`. List senior clubs in order, include loans, and repeat a club when the player returned to it. Careers are written as of the 2025–26 season; check recent transfers before publishing.

## Club logos
Put logo images in `logos/`, named after each club's key (e.g. `logos/arsenal.png`). `logos/README.md` lists every file name. Clubs without a logo show their initials. Turn logos off with `useLogos: false` in `data.js`.
