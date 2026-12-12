# Cascade

SpyHack 2026 Solutions Track prototype for **NCSC problem book CP6: "How do we build resilience across a system of systems?"**

Cascade shows how a service keeps going, slows down or fails when a system it depends on goes offline, and how far that failure spreads across a city. It then lets you test which fixes actually reduce the harm.

It is a plain HTML, CSS and JavaScript app with no frameworks and no dependencies. It runs offline on any device with a browser and can be installed on a phone as an app.

## Run it

```
node serve.mjs
```

Open http://localhost:8080. Other devices on the same Wi-Fi can use the address the server prints.

Run the model tests:

```
node --test test/sim.test.mjs
```

## What it does

**A model of a fictional UK city:** 22 services in 7 sectors (power, telecoms, water, health and 999, finance, transport and fuel, food).

- **Hard dependencies** stop a service. Redundancy is modelled as "A or B".
- **Soft dependencies** slow a service down instead. For example, a hospital without mains water loses half its capacity, even with power.
- **Backup** runs out over time: batteries, and generators that keep running only while fuel deliveries work.
- **Recovery** is not instant. Services restart in order once supply returns, batteries recharge, and generator fuel refills only while tankers run.

**Scenarios:** cyber attack on a substation, regional blackout, a 3-day storm (Storm Arwen style), a supply-chain compromise of one SCADA vendor, a flooded telephone exchange, or any custom attack (click a node).

**Analysis**

- **Single points of failure (N-1):** every service knocked out alone for 72 hours, ranked by harm.
- **Dangerous pairs (N-2):** every pair knocked out together, shown as a heatmap. Highlights the damage *beyond* the two failures added up, where redundancy hides a shared weakness. The two "redundant" substations come out on top.
- **Impact** is measured in service person-hours: each person losing each service for an hour, weighted by severity (life-safety services count more). Setting every severity weight to 1 keeps three of the top four weak points (grid supply, telephone exchange, Substation South), so the ranking does not hinge on our weights.

**Build resilience:** tick any of 9 fixes (mast batteries, fuel at the exchange, 999 fallback routing, hospital water storage, a second SCADA vendor and more) and see the before and after. Each fix shows what it alone saves in the current scenario. No single fix helps in every scenario.

**Resilience scorecard:** service availability, cumulative loss, degradation, cascade size, population affected, mean time to recovery, recovery dependency, dependency concentration, resilience improvement. Economic impact is marked "not modelled" because we have no sourced figures.

**Evidence:** every node shows whether its numbers are sourced, partly sourced or an assumption (3, 5 and 14 nodes). Sources include Ofgem's Storm Arwen report, Ofcom's mobile RAN power resilience report, NHS England HTM 06-01 and BT's evidence to Parliament.

## How it maps to CP6

| CP6 sub-problem | In Cascade |
|---|---|
| Modelling | Dependency graph with hard and soft links, backup, fuel and recovery over 72 hours |
| Risk (incl. risk aggregation) | N-1 and N-2 analysis; the shared SCADA vendor scenario shows common-mode failure |
| Research from other disciplines | Natural-disaster evidence (Storm Arwen) used to set and check the model |
| Building resilience | Build resilience mode and the scorecard |

## Side challenges

- **Going Dark** (`comms/going-dark.html`): DEAD DROP, offline messaging between phones when the network is down, with signed official alerts and a rumour checker.
- **No Time To Lie** (`comms/verify.html`): verify an emergency alert offline. Alerts are signed with ECDSA P-256 (Web Crypto). Changing one word turns it from GENUINE to FORGED.
- **GroundTruth** (`comms/groundtruth.html`, demo in `comms/gt-lab.html`): signed hospital and road status for ambulance crews, passed phone to phone as QR codes with no network.

## Other pages

- `devices.html`: preview the app on phones, tablets, a laptop and a projector.
- Links can open straight into a moment, for example `index.html?scenario=storm&t=18&tab=fix&fixes=best`.
- Keyboard: space to play, arrows to step, 1 to 6 for scenarios, F / S / W / N / L for the tabs.

## Files

| Path | What |
|---|---|
| `js/data.js` | The city: services, dependencies, backup, evidence, severity, scenarios, fixes |
| `js/sim.js` | The engine: simulation, N-1, N-2, fixes, scorecard. No DOM, so it runs in Node tests |
| `js/ui.js` | Graph, timeline, panels |
| `js/app.js`, `sw.js`, `manifest.webmanifest` | Offline app and install |
| `serve.mjs` | Small static server; only serves the app's own files |
| `test/sim.test.mjs` | Model tests |
| `comms/` | Side-challenge pages |

## Limits

The city is fictional and illustrative. Many numbers are assumptions and are marked as such in the app. Severity weights are a team judgement.
