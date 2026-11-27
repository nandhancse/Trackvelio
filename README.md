# TrackVelio

*Intelligence in Motion.*

TrackVelio is a phone-based race officiating tool for schools and colleges. A mounted Android phone will detect and track runners at the finish line. A second phone can operate the race, follow chest numbers and laps, and review finish evidence. The same Android app provides both roles. An optional browser controller opens from the website.

Phases 0–3 provide the website and native Android frontend with simulated pairing, calibration, and race results. Each preview has its own local race history. The generated runner images are illustrative.

## Website preview

From the workspace root in PowerShell:

```powershell
cd apps/web
npm.cmd ci
npm.cmd run dev
```

Open `http://127.0.0.1:5173`. Open `http://127.0.0.1:5173/?connect=1` to go directly to the connection modal. Enter demo code **482731** or use **QR pairing → Simulate camera scan**. In the controller, simulate calibration and choose a race. **Start Race** stays on the dashboard. **End Race** saves the race to **History** and opens its results and snapshots. `npm.cmd run build` checks TypeScript and emits the static build.

## Android preview

Open `apps/android` in Android Studio and run the `app` configuration on a physical Android 7.0+ device with USB debugging enabled. Select **Camera** or **Race Controller** on launch. In Camera mode, use **Simulate controller connection** to open calibration. In Race Controller mode, use **482731** or **Scan QR Code → Simulate scan**. See the [Android instructions](apps/android/README.md) for the build command, APK path, and local web link on a phone.

| Location | Purpose |
| --- | --- |
| `apps/web` | Landing page and optional browser-based controller |
| `apps/android` | Kotlin/Jetpack Compose application with both roles |
| `backend`, `ml` | Future synchronization and model evaluation |
| `docs`, `tests`, `scripts` | Project decisions and development support |

- [Current project guidance](AGENTS.md)
- [Architecture and future integration](docs/architecture.md)
- [Environment and reference audit](docs/development-setup.md)
- [Frontend review guide](docs/frontend-design.md)
- [Brand and sample evidence assets](docs/frontend-assets.md)
