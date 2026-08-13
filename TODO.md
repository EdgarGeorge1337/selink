# SELink TODO

## Bugs / Known Issues
- [ ] `chat/message` API broken — TorchRemote uses `ChatMsg.CustomAuthorName` removed in newer SE. `postMessage` always returns ok=false. Needs TorchRemote plugin update.
- [ ] `/api/v1/players/` hangs during SE world load (~60s window after Torch start). `getAllPlayers` has 8s timeout so it fails gracefully, but players page shows nothing until world loads.

## Improvements
- [ ] Player list: auto-retry after timeout so page recovers without manual refresh
- [ ] Console: keep command history (up/down arrow)
- [ ] Console: persist log between page loads (avoid blank console on reload)
- [ ] Status widget: show last-updated timestamp so users can tell if data is stale
- [ ] `/api/status` polling: back off when server is offline instead of hitting every 3s

## Completed (2026-08-13)
- [X] Fixed `postInvokeCommand.js` — was sending `streamed:true` with no timeout, caused Torch HTTP listener death. Now `streamed:false` + 8s timeout.
- [X] Fixed `getAllPlayers.js` — added 8s timeout (was hanging indefinitely during SE load).
- [X] Fixed `postSendChatMessage.js` — was missing `Content-Type: application/json` header and double-encoding body.
- [X] Console page: AJAX command send (no page reload), Enter key, quick buttons (Save / Clean Floating / Voxel Reset).
- [X] Chat/Players page: AJAX send, Enter key, reduced polling intervals (2s chat, 3s players).
- [X] Players table: added Heal and Disconnect action buttons.
- [X] Home page: live status widget (fetch `/api/status` every 3s — sim speed, player count, uptime, state label).
- [X] Added `GET /api/status` JSON endpoint.
- [X] Added `POST /panel/players/heal/:name` endpoint (sends `!heal <name>` via Essentials).
- [X] `/invokeCommand` and `/postMessage` return JSON when `X-Requested-With: XMLHttpRequest`.
- [X] Integration test suite `test.mjs` — 19/19 passing. All fetch calls have AbortController timeouts.
