# HollyBolly — Movie & TV Streaming App

A modern movie and TV show streaming discovery app built with **React 18**, **Vite**, and **Tailwind CSS**. Browse trending content, filter by genre, search across titles, and watch directly in-browser — all powered by the TMDB API.

## Features

- **Trending by default** — Movies and TV Shows pages open with this week's trending content from TMDB
- **Sidebar navigation** — Collapsible icon sidebar with genre lists, special categories (Anime, K-Drama, C-Drama, Donghua), and smooth hover-expand
- **Genre filtering** — Browse any genre; URL updates so links are shareable (e.g. `/movies?genre=28`)
- **Sort options** — Sort by Most Popular, Top Rated, Newest, Oldest, or Highest Grossing (movies)
- **Special categories** — Curated filters for Anime, K-Drama, C-Drama, and Donghua on the TV Shows page
- **Global content** — No language restriction; shows movies and shows from all countries
- **Detail pages** — Full-bleed backdrop hero with poster, rating, genres, tagline, overview, and production info at `/movie/:slug` and `/tv/:slug`
- **In-browser player** — Embedded video player on every detail page with click-to-activate scroll overlay
- **Episode selector** — TV detail page includes season tabs and episode cards with thumbnails
- **Search** — Search movies and TV shows with live results; genre chips let you jump directly to a category
- **Infinite scroll** — Content grids load more as you scroll, with skeleton loaders and error handling
- **Slug URLs** — Human-readable URLs like `/movie/550-fight-club` for better sharing
- **Personal Watchlist** — Save your favorite movies and TV shows in this browser
- **Continue Watching** — Remembers recently opened titles and the selected TV episode in this browser
- **Dynamic SEO** — Auto-generated layout meta tags, and page titles updating dynamically per context

----

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Framework | [React 18](https://react.dev/) + [Vite](https://vitejs.dev/) |
| Styling | [Tailwind CSS](https://tailwindcss.com/) |
| Routing | [React Router v6](https://reactrouter.com/) |
| Animations | [Framer Motion](https://www.framer.com/motion/) |
| Icons | [react-icons](https://react-icons.github.io/react-icons/) (Boxicons + FontAwesome) |
| Data | [TMDB API](https://www.themoviedb.org/documentation/api) |
| Player | [vidlink.pro](https://vidlink.pro/) embedded iframe |

---

## Getting Started

### Prerequisites

- Node.js v18+
- npm or yarn
- A free TMDB API key — [sign up here](https://www.themoviedb.org/signup)

### Installation

1. **Clone the repository:**
   ```bash
   git clone https://github.com/kweephyo-pmt/WeFlix_v2.git HollyBolly
   cd HollyBolly
   ```

2. **Install dependencies:**
   ```bash
   npm install
   ```

3. **Configure environment variables:**

   Create a `.env` file in the project root:
   ```env
   # TMDB Configuration
   VITE_TMDB_API=your_tmdb_api_key_here
   VITE_BASE_URL=https://api.themoviedb.org/3
   ```

   > Watchlist and continue-watching data are stored only in this browser's local storage. Embedded players are hosted by third parties, so exact playback timestamps are not available to the app.

4. **Start the development server:**
   ```bash
   npm run dev
   ```

The app runs at `http://localhost:5173` by default.

### Watch parties across networks

Deploy `dist` to a static HTTPS host with a fallback to `index.html` for invite links. Watch parties run in the browser with no application server, serverless functions or private TURN keys. When hosting from a local address, set `VITE_SITE_URL` to your public HTTPS origin or share the room code with friends who can open the public site.

PeerJS Cloud handles signaling. WebRTC uses the PeerJS default ICE servers and adds [Metered Open Relay](https://www.metered.ca/tools/openrelay/) over UDP, TCP and TLS when Web Crypto is available. The browser uses the service's published static authentication key to generate six-hour credentials. Shared relay availability can vary. Each participant streams the movie locally.

If joining fails, the guest retries once. The retry forces relay-only ICE when the browser obtained a TURN address. Otherwise it keeps all routes available, including a relay on the host side. A relay address alone does not guarantee a usable connection.

For a dedicated relay, optionally set `VITE_PARTY_ICE_URL` to an HTTPS endpoint that returns a JSON array of temporary WebRTC ICE servers or an object with an `iceServers` array. Each TURN entry needs `urls`, `username` and `credential`. The browser requests this endpoint without cookies. Keep API keys and permanent relay credentials out of the URL and the frontend bundle. The default setup needs no extra endpoint.

Two-person calls share the room's WebRTC connection. The first mic or camera action negotiates both media tracks. Each person grants access to their own devices independently. If the browser blocks voice playback, tap **Tap to hear**. Refresh both browsers after deploying changes to the call protocol.

---

## Project Structure

```text
src/
├── App.jsx                      # Root router & route definitions
├── main.jsx                     # React entry point
├── index.css                    # Global styles + hide-scrollbar utility
├── context/
│   └── WatchlistContext.jsx     # Browser-local Watchlist Context
├── utils/
│   └── continueWatching.js      # Browser-local Continue Watching data
└── pages/Home/
    ├── ParentComponent.jsx      # Layout route — sidebar + scroll-to-top + Outlet
    ├── HomePage.jsx             # Home page — HeroBanner + TrendingRows
    ├── HeroBanner.jsx           # Auto-advancing hero carousel (trending content)
    ├── TrendingRow.jsx          # Horizontal scroll card row
    ├── PersonalizedRow.jsx      # Row showing personalized suggestions
    ├── ContinueWatchingRow.jsx  # Row showing locally saved titles and TV episodes
    ├── ContentGrid.jsx          # Infinite-scroll poster grid (trending or by genre)
    ├── ContentCard.jsx          # Poster card with rating badge + hover/trailer overlay
    ├── Sidebar.jsx              # Collapsible icon sidebar with genre navigation
    ├── SearchPage.jsx           # Search results + genre/category chips
    ├── WatchlistPage.jsx        # Browser-local watchlist view
    ├── SEO.jsx                  # Dynamic Meta / SEO tags helper
    ├── Fetcher.js               # All TMDB API calls (trending, discover, details)
    ├── tmdb.js                  # Genre lists, special category definitions & params
    ├── urlUtils.js              # Slug helpers — toSlug(), toDetailPath()
    ├── urlFilters.js            # URL param helpers for genres, sorts, etc.
    ├── Movie/
    │   ├── Movie.jsx            # Movies browse page (trending default, filters)
    │   ├── MovieDetails.jsx     # Movie detail page — hero, player, cast, info
    │   └── VideoPlayer.jsx      # Movie iframe player (vidlink.pro) with overlay
    ├── TV/
    │   ├── Series.jsx           # TV Shows browse page (trending default, filters)
    │   ├── TvDetails.jsx        # TV detail page — hero, player, seasons, episodes
    │   └── VideoPlayer.jsx      # TV iframe player (vidlink.pro) with overlay
    ├── Person/
    │   └── PersonPage.jsx       # Person details showing their credits and biography
    └── reused/
        ├── DetailPageSkeleton.jsx # Unified loading skeletons for details pages
        └── CastRow.jsx          # Horizontal scroll row for cast & crew
```
