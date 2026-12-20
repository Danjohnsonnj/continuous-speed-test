# Connection Health Monitor

A personal static web app for watching internet connection health over time. It measures download, upload, and ping against Cloudflare, keeps failed samples visible, and flags drops on the page.

Live site: [https://danjohnsonnj.github.io/continuous-speed-test/](https://danjohnsonnj.github.io/continuous-speed-test/)

## What it does

- Measures download, Cloudflare upload, and ping with Cloudflare (`speed.cloudflare.com`)
- Runs a watched session by default (1 minute), with longer and continuous options
- Shows **Failed** when a real measurement does not complete
- Flags failed samples immediately
- Flags a sharp fall from this run’s baseline after warmup
- Flags ping spikes after warmup
- Optionally flags successful samples below 10 Mbps
- Keeps alerts on the page: status text, graph markers, and a banner
- Exports CSV after a test stops

It does not invent speeds or ping when a request fails.

## Drop defaults

| Rule | Default |
| --- | --- |
| Warmup samples ignored for drop/spike rules | 3 |
| Baseline window | median of the previous 8 successful samples |
| Sharp fall | below 50% of baseline and at least 5 Mbps lower, for 2 consecutive samples |
| Ping spike | above 2× baseline ping and at least 40 ms higher, for 2 consecutive samples |
| Optional floor | 10 Mbps, off unless **Also flag speeds below 10 Mbps** is checked |

Baseline is calculated from the current run only and resets on Start.

## Run locally

No install or build step is required.

```bash
python3 -m http.server 8000
```

Open [http://localhost:8000](http://localhost:8000).

GitHub Pages serves the repository root from `main`.

## Use

1. Choose Download, Upload, or Download & Upload.
2. Choose a duration, including Continuous.
3. Optionally enable the 10 Mbps floor or keep the device awake.
4. Click **Start Test** and watch the live cards, banner, and graph.
5. After the test stops, click **Export Results** to download a CSV.

CSV rows include `Download_Ok`, `Upload_Ok`, and `Ping_Ok`. Failed samples leave the numeric cell empty and set the matching `*_Ok` column to `0`.

## Project layout

```
index.html
styles.css
js/
  speedTest.js
  networkTesting.js
  dropDetector.js
  uiController.js
  graphRenderer.js
  statisticsCalculator.js
  csvExporter.js
  wakeLockManager.js
  constants.js
  types.js
```

`script.js` is the old monolithic file and is not loaded by the page.

## Browser notes

- Needs a modern browser with ES modules, Fetch, and Canvas
- Wake Lock is used when the browser supports it
- Theme can be light, dark, or auto
- Reduced-motion preferences disable non-essential animation
