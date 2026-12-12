# CASCADE

SpyHack 2026 · built on the day (12 Dec 2026).

**When one system falls, who's next?** An interactive simulator of cascading failure across a city's critical infrastructure, plus an offline comms fallback and a way to verify emergency messages when the networks are gone.

| Challenge | Part |
|---|---|
| Main: NCSC problem book **CP6**, building resilience across a "system of systems" | `index.html`: cascade simulator |
| Side: **Going Dark** | `comms/going-dark.html`: decentralised offline comms |
| Side: **No Time To Lie** | `comms/verify.html`: signed, verifiable emergency alerts |

## Run

Open `index.html` in a browser, or serve it so others on the LAN can open it:

```
node serve.mjs 8080
```

No internet, install step or build is needed.

## How the simulator works

- Each service lists what it needs (`deps`). A group like `["subN", "subS"]` means either one is enough (redundancy).
- When a service loses supply, it runs on its own backup (`backupH`) and then fails.
- Generators marked `refuel` keep running while fuel deliveries work. When the tankers stop, the clock starts.
- Attacks can be restored (`restoreAt`), and services recover once their supply returns.
- **Single points of failure:** every node is knocked out alone for 72h, and we measure the outage it causes elsewhere.
- **Supply-chain scenario:** every site sharing one compromised component (`SCADA-VX`) fails at once (risk aggregation).

The model is an illustrative fictional city. Every dependency and backup duration is an assumption in `js/data.js`, editable in one place.

## Files

| File | Owner | What |
|---|---|---|
| `js/data.js` | analyst | Scenario: services, dependencies, backups, scenarios |
| `js/sim.js` | lead | Engine (no DOM, tested in Node) |
| `js/ui.js`, `index.html`, `css/style.css` | lead | Graph, timeline, panels |
| `comms/going-dark.html` | Going Dark teammate | Offline comms |
| `comms/verify.html` | No Time To Lie teammate | Signing and verification |

## Tests

```
node --test test/sim.test.mjs
```
