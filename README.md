# denker-collab

Shared answer sheet for puzzles with one word per line, made for the Dr. Denker
Kerstpuzzel 2026 (Dagblad van het Noorden). Other grids can be read from a picture.
Runs on Cloudflare Workers with one SQLite Durable Object per session. No accounts:
anyone with a session's link can edit it.

- `src/main.js`: Worker (routing, session keys, pictures) and the `Puzzle` Durable Object (answers, WebSocket sync)
- `src/page.html`: the grid, spoiler buttons and picture gallery
- `src/start.html`: start page that creates a session, and reads a grid from a picture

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

Choose a screenshot or photo of the empty answer grid on the start page. The browser finds
the boxes and the coloured solution column; the picture is not uploaded. Check the result,
fix it by tapping, and start a session. Limits: one unbroken word per line, 60 lines of 30 boxes.

A grid belongs to a session and can't be changed after the session starts. "Nieuwe sessie"
inside a session copies its grid. The picture gallery only works with the built-in Kerstpuzzel
grid, which is `ROWS` in `src/main.js`: `[first column, number of cells]` per word.
