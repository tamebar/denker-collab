# denker-collab

Shared answer sheet for the Dr. Denker Kerstpuzzel 2026 (Dagblad van het Noorden).
Runs on Cloudflare Workers with one SQLite Durable Object per session. No accounts:
anyone with a session's link can edit it.

- `src/main.js`: Worker (routing, session keys, pictures) and the `Puzzle` Durable Object (answers, WebSocket sync)
- `src/page.html`: the grid, spoiler buttons and picture gallery
- `src/start.html`: start page that creates a session

## Run locally

    npm install
    cp dev.vars.example .dev.vars
    npm run dev

## Deploy

    npx wrangler secret put KEY    # first time only, a long random hex string
    npm run deploy

`KEY` signs the session links and is itself the link of the first session. Treat it as a
secret, and don't change it: every existing link stops working if you do.

## Pictures

The newspaper's drawings are not in this repository. Each session stores its own copy: one
JPEG of 2175x3152 px (5 columns, 8 rows, at most 1.8 MB), uploaded once through the page.
"Nieuwe sessie" inside a session copies its pictures to the new one.

## Another puzzle

Change `ROWS` in both `src/main.js` and `src/page.html`: `[first column, number of cells]`
per word. Column 4 (counting from 0) is the yellow one.
