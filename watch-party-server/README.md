# Optional Watch Party server

Normal parties work without this folder, credentials or a server URL. The Backend option uses one long-running Node process for room state, chat, playback and call signalling. Both browsers use relay-only WebRTC through coturn for two-person calls. Each browser continues to fetch its own video from the selected embed. Movie traffic never passes through this server.

## Deploy on a Linux server

Use a host with Docker Compose, a public IPv4 address assigned directly to its network interface and a DNS A record such as `party.example.com` pointing to it. The supplied setup uses host networking. Use a DNS-only record so that TURN traffic reaches this machine. For a host behind NAT use a separately configured TURN service or adapt coturn's listening, relay and external address mapping first.

1. Copy this folder to the server, excluding `node_modules` and any local `.env`. From the folder, run `cp .env.example .env` and `chmod 600 .env`.
2. Choose your own private `HOST_PASSWORD` (up to 256 characters). Generate a separate `TURN_SECRET` with `openssl rand -hex 32`. Keep both in the server's `.env` only. Avoid posting the file or the rendered Compose configuration.
3. Set `PARTY_DOMAIN` to the bare DNS name, `PUBLIC_IP` to the server's public IPv4 address and replace both example hosts in `TURN_URLS`. Set `FRONTEND_ORIGINS` to the exact HTTPS site origin, e.g. `https://holly-bolly.vercel.app`. Use commas for multiple origins and remove development origins on production.
4. Allow TCP 80 and 443 for Caddy, TCP and UDP 3478 for TURN, and UDP 49160–49259 for relay allocations. Keep 8787 local. Caddy terminates HTTPS/WSS and forwards to Node. The relay allows peer traffic only to its own address because both sides use this same relay.
5. Run `docker compose up -d --build`. The health endpoint is `https://party.example.com/health`. For diagnostics run `docker compose logs --tail 80 rooms proxy relay`. A healthy room server alone does not verify the media relay.
6. In the **frontend** deployment (Vercel), set only `VITE_PARTY_SERVER_URL=wss://party.example.com/party` and rebuild the frontend. Keep the host password, relay secret and other server configuration out of all Vite variables.

The server is independent of the frontend build. Do not put a persistent WebSocket or TURN listener in a short-lived Vercel function. The bundled stack uses [coturn](https://hub.docker.com/r/coturn/coturn) with [time-limited TURN credentials](https://github.com/coturn/coturn/wiki/turnserver) and a separate TLS proxy for the room connection.

## Local development or existing relay

Use Node 22.9+ and a TURN service configured for shared-secret REST authentication. Set `HOST_PASSWORD`, `TURN_SECRET`, `TURN_URLS` and `FRONTEND_ORIGINS` in this folder's `.env`. The secret must match your relay. Run `npm ci` then `npm start` here. The default address is `127.0.0.1:8787`. The frontend development build defaults to `ws://localhost:8787/party` on the same machine. Use a public WSS endpoint for remote devices. Set `TRUST_PROXY=1` only behind a trusted reverse proxy that sets the forwarded client address.

## Using a party

- Select **Backend** while creating a party and enter your server password. Only creation requires the password. Normal remains the default.
- Send the invite link. It includes the mode and four-digit code. For manual entry, friends choose Backend and enter the code. Normal and Backend have separate code spaces.
- Lock the room after your friends arrive. A four-digit code is guessable. Backend creation and joins are rate limited per IP. The host can remove guests and grant or revoke admin privileges.
- A disconnected backend participant has five minutes to reconnect from the same live tab. Keep the tab open. End party closes the room. Reloading, closing or discarding the tab loses the in-memory session. Restarting the server clears all rooms. Run a single replica.
- Voice and camera are available with exactly two members. Losing connectivity may require toggling a device again. TURN credentials last six hours. The bundled TURN listener supports UDP and TCP on 3478. On restrictive networks a separately configured TURN-over-TLS endpoint may be necessary.
- Each title starts on CineSrc. After a reported error, 20 seconds without readiness or 30 seconds without initial progress after Play, the affected viewer tries [VidBolt](https://vidbolt.pro/) then [MovieTVAPI](https://movietvapi.stream/docs). The timer pauses while hidden. Select a different source manually if the provider displays an error without sending an event. Available controls vary by provider. Different cuts of the same title may have different timestamps.
