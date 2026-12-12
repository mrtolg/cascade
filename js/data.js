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
//   comps    : shared components (vendors, software) for common-mode / supply-chain scenarios.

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
    { id: "mastS",   name: "Mobile masts South",        sector: "telecom",   deps: [["subS"], ["exch"]],                 backupH: 1,  pop: 300000 },
    { id: "alerts",  name: "Emergency alerts to phones",sector: "telecom",   deps: [["mastN", "mastS"]],                 backupH: 0,  pop: 600000 },

    { id: "wtw",     name: "Water treatment works",     sector: "water",     deps: [["subN"]],                           backupH: 12, pop: 600000, refuel: true, comps: ["SCADA-VX"] },
    { id: "pump",    name: "Water pumping station",     sector: "water",     deps: [["subS"], ["wtw"]],                  backupH: 4,  pop: 300000, comps: ["SCADA-VX"] },

    { id: "hosp",    name: "Hospital",                  sector: "health",    deps: [["subN", "subS"], ["pump"]],         backupH: 24, pop: 600000, refuel: true },
    { id: "c999",    name: "999 call handling",         sector: "health",    deps: [["exch"], ["dc"]],                   backupH: 4,  pop: 600000, refuel: true },
    { id: "esn",     name: "Emergency services radio",  sector: "health",    deps: [["subN", "subS"], ["exch"]],         backupH: 24, pop: 600000, refuel: true },
    { id: "amb",     name: "Ambulance service",         sector: "health",    deps: [["c999"], ["esn"], ["tanker"]],      backupH: 6,  pop: 600000 },

    { id: "pay",     name: "Card payments",             sector: "finance",   deps: [["dc"], ["exch", "mastN", "mastS"]], backupH: 0,  pop: 600000 },
    { id: "atm",     name: "Cash machines",             sector: "finance",   deps: [["dc"], ["subN", "subS"]],           backupH: 0,  pop: 600000 },

    { id: "traffic", name: "Traffic lights",            sector: "transport", deps: [["subN", "subS"]],                   backupH: 0,  pop: 600000 },
    { id: "rail",    name: "Rail signalling",           sector: "transport", deps: [["subN", "subS"], ["exch"]],         backupH: 2,  pop: 200000 },
    { id: "tanker",  name: "Fuel tanker deliveries",    sector: "transport", deps: [["traffic"], ["esn", "mastN", "mastS"]], backupH: 12, pop: 600000 },
    { id: "petrol",  name: "Petrol stations",           sector: "transport", deps: [["subN", "subS"], ["pay"]],          backupH: 0,  pop: 600000 },

    { id: "shops",   name: "Supermarkets",              sector: "food",      deps: [["subN", "subS"], ["pay", "atm"], ["tanker"]], backupH: 2, pop: 600000 },
  ];

  // Fuel deliveries keep "refuel" generators running.
  const FUEL_NODE = "tanker";

  const SCENARIOS = [
    { id: "subN-cyber", name: "Cyber attack on Substation North",
      blurb: "Ransomware takes Substation North offline. Restored after 24h.",
      attacks: [{ id: "subN", at: 0, restoreAt: 24 }] },
    { id: "blackout", name: "Regional blackout (grid supply lost)",
      blurb: "Loss of grid supply. Power restored after 36h.",
      attacks: [{ id: "grid", at: 0, restoreAt: 36 }] },
    { id: "vendor", name: "Supply-chain compromise: SCADA-VX vendor",
      blurb: "One vendor's control software is compromised. Every site running it fails at once.",
      attacks: "comp:SCADA-VX" },
    { id: "exch-flood", name: "Telephone exchange flooded",
      blurb: "The exchange floods and stays down for the whole window.",
      attacks: [{ id: "exch", at: 0 }] },
    { id: "custom", name: "Custom (click nodes to attack)", blurb: "Click any node to take it down at T+0.", attacks: [] },
  ];

  const data = { SECTORS, NODES, SCENARIOS, FUEL_NODE, HOURS: 72, DT: 0.25 };
  if (typeof module !== "undefined" && module.exports) module.exports = data;
  else root.CascadeData = data;
})(typeof window !== "undefined" ? window : globalThis);
