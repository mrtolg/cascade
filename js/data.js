// Scenario data: an illustrative UK city's critical infrastructure.
// Analyst owns this file. Every number here is an assumption to be sourced or adjusted.
//
// Node fields:
//   id, name, sector
//   deps     : list of groups; the node is supplied only if EVERY group has at least
//              one working member. ["a","b"] in one group = redundancy (a OR b).
//   backupH  : hours the node keeps working on its own after losing supply (battery/generator).
//   refuel   : true if its generator can run indefinitely while fuel deliveries work.
//   pop      : rough number of people who depend on this service (for impact scoring).
//   sev      : (set from SEVERITY below) harm per hour without it, 1 = life-safety.
//   comps    : shared components (vendors, software) for common-mode / supply-chain scenarios.
//   soft     : (set from SOFT below) dependencies that slow a service down instead of stopping it.

(function (root) {
  const SECTORS = {
    power:     { icon: "P", label: "Power",       color: "#f5c542" },
    telecom:   { icon: "C", label: "Telecoms",    color: "#4fb3ff" },
    water:     { icon: "W", label: "Water",       color: "#3dd6c6" },
    health:    { icon: "H", label: "Health & 999",color: "#ff6b8b" },
    finance:   { icon: "£", label: "Finance",     color: "#b48cff" },
    transport: { icon: "T", label: "Transport & fuel", color: "#ff9f43" },
    food:      { icon: "F", label: "Food",        color: "#8bd450" },
  };

  const NODES = [
    { id: "grid",    name: "Grid supply point",         sector: "power",     deps: [],                                   backupH: 0,  pop: 600000 },
    { id: "subN",    name: "Substation North",          sector: "power",     deps: [["grid"]],                           backupH: 0,  pop: 300000, comps: ["SCADA-VX"] },
    { id: "subS",    name: "Substation South",          sector: "power",     deps: [["grid"]],                           backupH: 0,  pop: 300000, comps: ["SCADA-VX"] },

    { id: "exch",    name: "Telephone exchange",        sector: "telecom",   deps: [["subN", "subS"]],                   backupH: 8,  pop: 400000, refuel: true },
    { id: "dc",      name: "Data centre / ISP core",    sector: "telecom",   deps: [["subN", "subS"]],                   backupH: 24, pop: 600000, refuel: true },
    { id: "mastN",   name: "Mobile masts North",        sector: "telecom",   deps: [["subN"], ["exch"]],                 backupH: 1,  pop: 300000 },
    { id: "mastS",   name: "Mobile masts South",        sector: "telecom",   deps: [["subS"], ["exch"]],                 backupH: 4,  pop: 300000 },
    { id: "alerts",  name: "Emergency alerts to phones",sector: "telecom",   deps: [["mastN", "mastS"]],                 backupH: 0,  pop: 600000 },

    { id: "wtw",     name: "Water treatment works",     sector: "water",     deps: [["subN"]],                           backupH: 12, pop: 600000, refuel: true, comps: ["SCADA-VX"] },
    { id: "pump",    name: "Water pumping station",     sector: "water",     deps: [["subS"], ["wtw"]],                  backupH: 4,  pop: 300000, comps: ["SCADA-VX"] },

    { id: "hosp",    name: "Hospital",                  sector: "health",    deps: [["subN", "subS"]],                   backupH: 200, pop: 600000, refuel: true },
    { id: "c999",    name: "999 call handling",         sector: "health",    deps: [["exch"], ["dc"]],                   backupH: 4,  pop: 600000, refuel: true },
    { id: "esn",     name: "Emergency services radio",  sector: "health",    deps: [["subN", "subS"], ["exch"]],         backupH: 24, pop: 600000, refuel: true },
    { id: "amb",     name: "Ambulance service",         sector: "health",    deps: [["petrol", "tanker"]],               backupH: 6,  pop: 600000 },

    { id: "pay",     name: "Card payments",             sector: "finance",   deps: [["dc"], ["exch", "mastN", "mastS"]], backupH: 0,  pop: 600000 },
    { id: "atm",     name: "Cash machines",             sector: "finance",   deps: [["dc"], ["subN", "subS"]],           backupH: 0,  pop: 600000 },

    { id: "traffic", name: "Traffic lights",            sector: "transport", deps: [["subN", "subS"]],                   backupH: 0,  pop: 600000 },
    { id: "rail",    name: "Rail signalling",           sector: "transport", deps: [["subN", "subS"], ["exch"]],         backupH: 2,  pop: 200000 },
    { id: "fuelterm",name: "Fuel terminal",             sector: "transport", deps: [["subN", "subS"]],                   backupH: 12, pop: 600000 },
    { id: "tanker",  name: "Fuel tanker deliveries",    sector: "transport", deps: [["fuelterm"]],                       backupH: 12, pop: 600000 },
    { id: "petrol",  name: "Petrol stations",           sector: "transport", deps: [["subN", "subS"]],                   backupH: 0,  pop: 600000 },

    { id: "shops",   name: "Supermarkets",              sector: "food",      deps: [["subN", "subS"]],                   backupH: 2,  pop: 600000 },
  ];

  // Soft dependencies: losing these slows a service down instead of stopping it.
  // `on` is a group (any one member working is enough); `loss` is the share of service lost.
  const SOFT = {
    hosp:   [{ on: ["pump"],           loss: 0.5, why: "mains water lost; on-site storage only, generators can't replace it" },
             { on: ["mastN", "mastS"], loss: 0.2, why: "staff call-in, patient and GP contact" },
             { on: ["traffic"],        loss: 0.15, why: "patients and staff reach the hospital slower" },
             { on: ["amb"],            loss: 0.25, why: "emergency patients can't be brought in" }],
    c999:   [{ on: ["mastN", "mastS"], loss: 0.5, why: "most 999 calls come from mobiles" }],
    amb:    [{ on: ["c999"],           loss: 0.6, why: "most incidents are never reported to dispatch" },
             { on: ["esn"],            loss: 0.3, why: "dispatch falls back to slower alternative comms" },
             { on: ["traffic"],        loss: 0.3, why: "slower response times without traffic lights" },
             { on: ["mastN", "mastS"], loss: 0.1, why: "crews lose mobile data and maps" },
             { on: ["petrol"],         loss: 0.1, why: "no forecourt fuel: crews drive back to station bunkers to refuel" }],
    petrol: [{ on: ["tanker"],         loss: 0.3, why: "no deliveries: forecourts start running dry" },
             { on: ["pay"],            loss: 0.4, why: "cash only, long queues" }],
    pay:    [{ on: ["mastN", "mastS"], loss: 0.3, why: "mobile card terminals stop working" }],
    shops:  [{ on: ["pay"],            loss: 0.4, why: "cash only" },
             { on: ["atm"],            loss: 0.2, why: "people run out of cash" },
             { on: ["tanker"],         loss: 0.3, why: "no deliveries: shelves empty over the following days" }],
    rail:   [{ on: ["mastN", "mastS"], loss: 0.2, why: "staff and passenger information" }],
    tanker: [{ on: ["traffic"],        loss: 0.3, why: "slower journeys without traffic lights" },
             { on: ["esn", "mastN", "mastS"], loss: 0.2, why: "drivers can't be redirected to priority sites" }],
    wtw:    [{ on: ["exch"],           loss: 0.1, why: "remote telemetry lost, manual monitoring" }],
  };
  for (const n of NODES) if (SOFT[n.id]) n.soft = SOFT[n.id];

  // Evidence behind each number (research by Ryan, SpyHack day). status: verified | partial | assumed.
  const EVIDENCE = {
    subN:  { status: "verified", note: "Substations distribute, not generate: no upstream supply = no onward supply. Batteries only run protection and control.", src: "Ofgem Storm Arwen report (2022); GOV.UK Storm Arwen distribution review (2022)" },
    subS:  { status: "verified", note: "As Substation North.", src: "Ofgem Storm Arwen report (2022)" },
    mastN: { status: "partial", note: "Backup varies widely by operator and site. North = 1h, South = 4h to show that spread; a 4h minimum is not a universal requirement.", src: "Ofcom Resilience Guidance; Ofcom Mobile RAN Power Resilience report (Feb 2025); UK Parliament evidence (Mar 2026)" },
    mastS: { status: "partial", note: "See Mobile masts North: 4h shows the better-provisioned end of the spread.", src: "Ofcom Mobile RAN Power Resilience report (Feb 2025)" },
    exch:  { status: "partial", note: "Exchanges have batteries and generators and were kept running by refuelling in Storm Arwen. 8h is our assumption, not a published figure.", src: "BT evidence to Parliament after Storm Arwen (2022); GOV.UK telecoms resilience guidance" },
    dc:    { status: "partial", note: "Operator-reported generator fuel of 24 to 72h; we use the low end.", src: "Defra data centre resilience guidance; House of Commons Library" },
    hosp:  { status: "verified", note: "NHS design guidance recommends fuel for 200h of full-load generator running. No national check that hospitals meet it (May 2025). Power is not full clinical service: see slow-downs.", src: "NHS England HTM 06-01, s.9.81; UK Parliament written answer (May 2025)" },
    c999:  { status: "assumed", note: "No published power-endurance figure for the end-to-end 999 service. 4h is unvalidated.", src: "GOV.UK 999/112 guidance; PECS post-incident review (2023); Ofcom (2024)" },
    esn:   { status: "assumed", note: "Airwave is built for resilience but no verified endurance figure is published. 24h is unvalidated.", src: "Cabinet Office Resilient Communications; Home Office ESN overview" },
    fuelterm: { status: "assumed", note: "Terminal pumps and loading gantries need mains power. 12h of backup generation is our assumption; the fuel stock itself is not the limit, powering the pumps is.", src: "" },
    tanker: { status: "assumed", note: "Lorries carry their own fuel (12h of operations assumed). Losing traffic lights or comms slows deliveries; only losing the terminal stops them.", src: "" },
    amb:   { status: "partial", note: "Modelled as a capability, not an asset: it slows down as 999, radio and roads fail. Vehicles refuel at petrol stations or from tanker-filled station bunkers; with neither, they stop when tanks run dry (6h assumed).", src: "NHS England EPRR core standards; business continuity toolkit" },
  };
  for (const n of NODES) n.ev = EVIDENCE[n.id] || { status: "assumed", note: "Not researched yet.", src: "" };

  // Fuel deliveries keep "refuel" generators running.
  const FUEL_NODE = "tanker";

  const SCENARIOS = [
    { id: "subN-cyber", name: "Cyber attack on Substation North",
      blurb: "Ransomware takes Substation North offline. Restored after 24h.",
      attacks: [{ id: "subN", at: 0, restoreAt: 24 }] },
    { id: "blackout", name: "Regional blackout (grid supply lost)",
      blurb: "Loss of grid supply. Power restored after 36h.",
      attacks: [{ id: "grid", at: 0, restoreAt: 36 }] },
    { id: "storm", name: "Major storm: grid down all 3 days",
      blurb: "Storm damage like Storm Arwen (2021), where some homes waited over a week. Grid supply lost for the whole 72h.",
      attacks: [{ id: "grid", at: 0 }] },
    { id: "vendor", name: "Supply-chain compromise: SCADA-VX vendor",
      blurb: "One vendor's control software is compromised. Every site running it fails at once.",
      attacks: "comp:SCADA-VX" },
    { id: "exch-flood", name: "Telephone exchange flooded",
      blurb: "The exchange floods and stays down for the whole window.",
      attacks: [{ id: "exch", at: 0 }] },
    { id: "custom", name: "Custom (click nodes to attack)", blurb: "Click any node to take it down at T+0.", attacks: [] },
  ];

  // Impact weighting: losing an hour of service costs pop x sev "weighted person-hours".
  // pop = people who depend on it; sev = how much an hour without it harms them
  // (1 = life-safety, lower = disruption). Severity is a team judgement, shown in the UI.
  const SEVERITY = {
    hosp: 1, c999: 1, amb: 1, esn: 0.9, alerts: 0.8, pump: 0.9, wtw: 0.9,
    grid: 0.6, subN: 0.6, subS: 0.6,
    exch: 0.5, mastN: 0.5, mastS: 0.5, dc: 0.4,
    fuelterm: 0.4, tanker: 0.5, petrol: 0.3, traffic: 0.3, rail: 0.3,
    pay: 0.3, atm: 0.2, shops: 0.4,
  };
  for (const n of NODES) n.sev = SEVERITY[n.id] ?? 0.5;

  // Resilience measures for "Build resilience" mode. Each change edits a copy of the model:
  //   set  : node fields to overwrite (e.g. longer backup)
  //   soft : new loss for a soft group, keyed by the group's first member
  //   comps: replacement shared-component list (e.g. a second vendor)
  // Costs are rough tiers (£ low, ££ medium, £££ high), a team judgement.
  const MEASURES = [
    { id: "mast-batt",  name: "12h batteries at every mobile mast", cost: "££",
      why: "Ofcom has looked at minimum mast backup; most sites have far less.",
      changes: [{ node: "mastN", set: { backupH: 12 } }, { node: "mastS", set: { backupH: 12 } }] },
    { id: "exch-fuel",  name: "72h fuel store at the telephone exchange", cost: "£",
      why: "Keeps fixed lines and 999 routing up without relying on tankers.",
      changes: [{ node: "exch", set: { backupH: 72 } }] },
    { id: "c999-alt",   name: "999 fallback routing (fixed line + satellite)", cost: "££",
      why: "Calls still reach dispatch when the mobile network is down.",
      changes: [{ node: "c999", soft: { mastN: 0.2 }, set: { backupH: 24 } }] },
    { id: "hosp-water", name: "3-day water storage at the hospital", cost: "££",
      why: "Clinical work continues without mains water.",
      changes: [{ node: "hosp", soft: { pump: 0.1 } }] },
    { id: "amb-fuel",   name: "Fuel bunkers at ambulance stations", cost: "£",
      why: "Vehicles keep running for days if fuel deliveries stop.",
      changes: [{ node: "amb", set: { backupH: 72 } }] },
    { id: "fuel-gen",   name: "Fuel terminal on its own generators for a week", cost: "££",
      why: "The fuel chain is a hidden single point of failure.",
      changes: [{ node: "fuelterm", set: { backupH: 168 } }] },
    { id: "scada-2nd",  name: "Second SCADA vendor for the water network", cost: "£££",
      why: "One compromised vendor no longer takes out all water sites at once.",
      changes: [{ node: "wtw", comps: ["SCADA-B"] }, { node: "pump", comps: ["SCADA-B"] }] },
    { id: "traffic-ups",name: "Battery backup at key road junctions", cost: "£",
      why: "Ambulances, tankers and staff keep moving in a blackout.",
      changes: [{ node: "traffic", set: { backupH: 6 } }] },
    { id: "dc-fuel",    name: "72h fuel at the data centre", cost: "£",
      why: "Card payments and 999 IT keep running.",
      changes: [{ node: "dc", set: { backupH: 72 } }] },
  ];

  // Recovery: a service that went down needs time to restart once its supply is back,
  // and batteries / fuel tanks refill while mains supply is on.
  const RESTART_H = { power: 1, telecom: 2, water: 3, health: 1, finance: 1, transport: 1, food: 2 };
  for (const n of NODES) if (n.restartH == null) n.restartH = RESTART_H[n.sector];

  const data = { SECTORS, NODES, SCENARIOS, MEASURES, FUEL_NODE, HOURS: 72, DT: 0.25, RECHARGE_H: 8 };
  if (typeof module !== "undefined" && module.exports) module.exports = data;
  else root.CascadeData = data;
})(typeof window !== "undefined" ? window : globalThis);
