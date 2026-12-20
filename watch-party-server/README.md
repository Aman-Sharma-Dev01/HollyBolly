# Optional Watch Party server

Normal parties work without this folder, credentials or a server URL. The Backend option uses one long-running Node process for room state, chat, playback and call signalling. Two-person calls try relay-only WebRTC first. If it fails, the server can forward encrypted audio and camera frames over the existing party WebSocket. Each browser continues to fetch its own movie from the selected embed. Movie traffic never passes through this server.

## Render or another Node-only deployment

Set `HOST_PASSWORD`, `FRONTEND_ORIGINS` and `BIND_ADDRESS=0.0.0.0`. Set the frontend's `VITE_PARTY_SERVER_URL` to the WebSocket URL ending in `/party`. The Node process does not run a TURN service. Use a dedicated relay's actual `TURN_URLS` and matching `TURN_SECRET` or omit **both** on the server. Update both browsers to the new frontend before removing existing TURN settings.

The browser tries the configured TURN service and the shared relays available to Normal mode concurrently. A relay can see connection addresses and traffic volume. Shared relay availability and capacity vary. For better call quality, use a dedicated TURN service with shared-secret authentication and a TURN-over-TLS listener on TCP 443 for restrictive networks.

Deploy the updated Node server first and rebuild the frontend with the updated dependency lockfile. Both participants must refresh before joining. No extra environment variables or ports are needed for backup calls. If call setup stalls or incoming media is missing after about five seconds, both browsers can switch to the party WebSocket. The backup uses 16 kHz mono voice and 240 × 180 camera frames at up to 15 frames per second to reduce bandwidth and encoding load. It consumes hosting bandwidth. The server drops excess frames to limit backlog. Browsers that block audio playback may require a tap on **Enable call audio** or **Tap to hear**.

The browsers encrypt backup frames with [TweetNaCl box](https://github.com/dchest/tweetnacl-js#public-key-authenticated-encryption-box) using temporary keys exchanged through the room signalling server. Participants rely on that server to deliver the correct public keys. The server forwards frames only between the two current room sockets after both select each other. Leaving the room or adding a third participant ends the call.

## Deploy on a Linux server

Use a host with Docker Compose, a public IPv4 address assigned directly to its network interface and a DNS A record such as `party.example.com` pointing to it. The supplied setup uses host networking. Use a DNS-only record so that TURN traffic reaches this machine. For a host behind NAT use a separately configured TURN service or adapt coturn's listening, relay and external address mapping first.

1. Copy this folder to the server, excluding `node_modules` and any local `.env`. From the folder, run `cp .env.example .env` and `chmod 600 .env`.
2. Choose your own private `HOST_PASSWORD` (up to 256 characters). Generate a separate `TURN_SECRET` with `openssl rand -hex 32`. Keep both in the server's `.env` only. Avoid posting the file or the rendered Compose configuration.
3. Set `PARTY_DOMAIN` to the bare DNS name, `PUBLIC_IP` to the server's public IPv4 address and set `TURN_URLS` using the commented example with your hostname. Set `FRONTEND_ORIGINS` to the exact HTTPS site origin, e.g. `https://holly-bolly.vercel.app`. Use commas for multiple origins and remove development origins on production.
4. Allow TCP 80 and 443 for Caddy, TCP and UDP 3478 for TURN, and UDP 49160–49259 for relay allocations. Keep 8787 local. Caddy terminates HTTPS/WSS and forwards to Node. The relay allows peer traffic only to its own address because both sides use this same relay.
5. Run `docker compose up -d --build`. The health endpoint is `https://party.example.com/health`. For diagnostics run `docker compose logs --tail 80 rooms proxy relay`. A healthy room server alone does not verify the media relay.
6. In the **frontend** deployment (Vercel), set only `VITE_PARTY_SERVER_URL=wss://party.example.com/party` and rebuild the frontend. Keep the host password, relay secret and other server configuration out of all Vite variables.

The server is independent of the frontend build. Do not put a persistent WebSocket or TURN listener in a short-lived Vercel function. The bundled stack uses [coturn](https://hub.docker.com/r/coturn/coturn) with [time-limited TURN credentials](https://github.com/coturn/coturn/wiki/turnserver) and a separate TLS proxy for the room connection.

## Local development or existing relay

Use Node 22.9+ and set `HOST_PASSWORD` and `FRONTEND_ORIGINS` in this folder's `.env`. For a dedicated TURN service, also set `TURN_SECRET` and `TURN_URLS`. The secret must match your relay. Run `npm ci` then `npm start` here. The default address is `127.0.0.1:8787`. The frontend development build defaults to `ws://localhost:8787/party` on the same machine. Use a public WSS endpoint for remote devices. Set `TRUST_PROXY=1` only behind a trusted reverse proxy that sets the forwarded client address.

## Using a party

- Select **Backend** while creating a party and enter your server password. Only creation requires the password. Normal remains the default.
- Send the invite link. It includes the mode and four-digit code. For manual entry, friends choose Backend and enter the code. Normal and Backend have separate code spaces.
- Lock the room after your friends arrive. A four-digit code is guessable. Backend creation and joins are rate limited per IP. The host can remove guests and grant or revoke admin privileges.
- A disconnected backend participant has five minutes to reconnect from the same live tab. Keep the tab open. End party closes the room. Reloading, closing or discarding the tab loses the in-memory session. Restarting the server clears all rooms. Run a single replica.
- Voice and camera are available with exactly two members. Losing connectivity may require toggling a device again. TURN credentials last six hours. The bundled TURN listener supports UDP and TCP on 3478. On restrictive networks a separately configured TURN-over-TLS endpoint may be necessary.
- Each title starts on CineSrc. The player tries [VidSpark](https://vidspark.to/) if CineSrc reports an error or fails to start. Tap inside the player if your browser requires it. [VidLink](https://vidlink.pro/) is a manual option that requires a pop-up protection exception for this title. It reloads on seek and resume, and its saved progress can override the room time. Use CineSrc or VidSpark for closer synchronization.
