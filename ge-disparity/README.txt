GE Price Disparity (RuneScape 3)
================================

Open:   double-click "GE Price Disparity" on the desktop
        (or run ./start.sh — serves http://127.0.0.1:8659/ and opens it). Opening index.html directly also works.
Stop:   ./stop.sh

Tabs:
  Flip margins          Instabuy vs instasell gap after the 2% GE tax, for every tradeable item. Default sort is
                        "Est. profit / day" = margin x the smaller of (24h instabuys, 24h instasells, 6 buy limits).
                        Price basis: latest trade (what flippers act on, noisy), 1h average, or 24h average (default).
  Guide vs actual       Official GE guide price vs the real trade price (volume-weighted average of trades).
                        Both tabs above also show each item's high alch value.
  All tradeable items   Every GE item (~7,400) with buy limit, guide price, instabuy/instasell, 24h avg, volume, high alch.
  Add #flip, #guide or #all to the URL to open a tab directly.

Alch profit (every tab): high alch - instabuy - cost per alch. Cost per alch is one nature rune (fire staff, so no
  fire runes), or with the "Alchemiser mk. II" toggle a nature rune + 8 machine charge (1/375 of a divine charge);
  the mk. II does 360 items a day and won't take items over 500,000 gp. Rune/charge prices = 24h average instabuy.

Filters: the gold-transfer filter (default 5x) hides prices far from the guide price; players move gp between
accounts by trading junk at absurd prices (e.g. willow stocks at 993,000 each), which otherwise tops every ranking.
"Show everything" turns all filters off.

Data: prices.runescape.wiki/api/v2/rs (latest, 1h, 24h, mapping incl. buy limits) and runescape.wiki
Module:GEPrices (guide prices). Fetched every time the page opens (and every minute with "Auto"), then cached
for offline use; a bundled snapshot in data.js is the fallback.

Update the bundled item list / snapshot (optional, for new items): ./tools/update_data.sh
