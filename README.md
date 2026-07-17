# Warframe Overwolf Bridge

Local bridge for forwarding Warframe data exposed by Overwolf's Game Events Provider (GEP) to normal browser/native apps.

The goal is to avoid touching Warframe memory directly:

```text
Warframe -> Overwolf GEP -> tiny Overwolf app -> localhost relay -> website/native client
```

## What This Exposes

Overwolf documents Warframe game id `8954` with these public features:

- `gep_internal`
- `game_info`
- `match_info`
- `chat`

The forwarder requests all four and sends whatever Overwolf returns to the relay unchanged, plus a normalized `/snapshot`.

## Run The Relay

```bash
cd /home/nicol/Projects/warframe-overwolf-bridge
npm start
```

Endpoints:

```text
GET  http://127.0.0.1:39775/health
GET  http://127.0.0.1:39775/snapshot
GET  http://127.0.0.1:39775/events   # Server-Sent Events stream
POST http://127.0.0.1:39775/ingest   # Used by the Overwolf app
GET  http://127.0.0.1:39775/         # Debug viewer
```

The relay allows CORS from anywhere because it is meant as a local open development API.

## Browser Usage

From any frontend:

```js
const snapshot = await fetch("http://127.0.0.1:39775/snapshot").then((res) => res.json());
```

For live updates:

```js
const events = new EventSource("http://127.0.0.1:39775/events");

events.addEventListener("message", (event) => {
  console.log(JSON.parse(event.data));
});
```

## Overwolf App

The Overwolf app lives in:

```text
overwolf-app/
```

It is intentionally tiny:

- declares Warframe game events for game id `8954`
- requests `gep_internal`, `game_info`, `match_info`, and `chat`
- forwards `onInfoUpdates2`, `onNewEvents`, `onError`, and periodic `getInfo()` calls to the relay

It does not publish anything and does not need a backend account for the relay side. Loading/running local Overwolf apps may still require Overwolf's local development workflow.

## Notes For FaulWarframe

Later, `/home/nicol/Projects/FaulWarframe` can read this without server changes:

```js
const wfBridge = new EventSource("http://127.0.0.1:39775/events");
```

or:

```js
const data = await fetch("http://127.0.0.1:39775/snapshot").then((res) => res.json());
```

## Caveats

- This still requires Overwolf to run.
- On Linux, Overwolf under Wine currently renders but has broken pointer input on KDE Wayland in this setup.
- A headless/background forwarder may still work even if the Overwolf UI is not clickable, as long as Overwolf starts and GEP events fire.
- The relay is intentionally local and open. Do not expose `127.0.0.1:39775` to the network without adding authentication.
