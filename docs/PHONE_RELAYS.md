# Phone and home relays

Sat Sorter keeps each month as a NIP-44 encrypted kind `30078` event. The `d` tag is an opaque 64-character hex string derived from the account key, not `sat-sorter/budget-data/YYYY-MM`. See [Budget backup](BUDGET_BACKUP.md) for how that address is derived, what a relay can still see, and what an older version of the app does. The copy on the phone is written first, encrypted with the same device key as the rest of the budget. A publish job is stored in IndexedDB and retried, across restarts and after the phone comes back online, until the event id is acknowledged (`OK` `true`) by **one private relay** or by **at least two public relays**.

Private relays are saved on the device and are left out of the published NIP-65 list (`kind 10002`). Cleartext `ws://` is only allowed to this phone (`localhost`, `127.0.0.1`, `::1`). Everywhere else, including a home server and Tailscale, use `wss://`.

## Recommended setup

1. **Umbrel Nostr Relay, always on.** Run the relay on an Umbrel (or any host you control). Reach it over Tailscale HTTPS, or another certificate the phone trusts, and add that `wss://` address in Relay Settings. Leave **Private** on. One acceptance from this relay is enough to mark a month confirmed, and the address is not advertised on your public profile.
2. **Optional relay on the phone.**
   - **Citrine** listens at `ws://127.0.0.1:4869` unless you changed the port. Relay Settings has **Add Citrine**.
   - **Nostr Vault** picks its own port. In the app, open Your vault and use **Copy Address**. Paste that `wss://127.0.0.1:…` address. It only answers on that device.

Use both if you want a relay that is there when the laptop is closed and a relay that is there when the house is offline. JSON export and import stay available. Import keeps the newer copy of each month and queues those months to publish.

Open the cloud icon (Backup & Sync) to see each month, the last confirmed time, and the last OK or error from each relay. **Back up everything now** republishes every month.

## Android cleartext

The website's Content Security Policy allows `ws://127.0.0.1`, `ws://localhost`, and `ws://[::1]` only. Other websockets stay `wss://`.

The Capacitor project is added in pull request #4. This branch adds the network security resource those builds should reference:

`android/app/src/main/res/xml/network_security_config.xml`

When that pull request is merged, the application tag in `android/app/src/main/AndroidManifest.xml` needs:

```xml
android:networkSecurityConfig="@xml/network_security_config"
android:usesCleartextTraffic="false"
```

`usesCleartextTraffic="false"` keeps the default ban. The domain config re-opens cleartext for `localhost` and `127.0.0.1` only.

The WebView loads the app from `https://localhost` (`capacitor.config.ts` → `server.androidScheme` / `hostname`). Chromium treats `ws://127.0.0.1` as mixed content, so `capacitor.config.ts` also needs:

```ts
android: {
  allowMixedContent: true,
}
```

The network security config still refuses cleartext to any host that is not this phone. `allowMixedContent` is the WebView switch; it is not a general cleartext allowlist.

This was not exercised against a real Citrine install or a handset. A browser (or the emulator WebView) can confirm the CSP and the socket only when something is actually listening on port 4869.
