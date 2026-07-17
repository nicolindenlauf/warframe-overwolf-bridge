const BRIDGE_URL = "http://127.0.0.1:39775/ingest";
const FEATURES = ["gep_internal", "game_info", "match_info", "chat"];

function post(kind, data, extra = {}) {
  return fetch(BRIDGE_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      source: "overwolf-warframe-gep-forwarder",
      kind,
      data,
      ...extra,
    }),
  }).catch((error) => {
    console.warn("Failed to post to bridge", error);
  });
}

function setRequiredFeatures() {
  overwolf.games.events.setRequiredFeatures(FEATURES, (result) => {
    post("required-features", result, { features: FEATURES });

    if (!result?.success) {
      setTimeout(setRequiredFeatures, 3000);
    }
  });
}

function pollGameInfo() {
  overwolf.games.getRunningGameInfo2((gameInfo) => {
    post("game-info", gameInfo);
  });

  overwolf.games.events.getInfo((info) => {
    post("gep-info", info);
  });
}

function main() {
  post("status", { status: "started", features: FEATURES });

  overwolf.games.events.onInfoUpdates2.addListener((info) => {
    post("info-update", info);
  });

  overwolf.games.events.onNewEvents.addListener((events) => {
    post("new-events", events);
  });

  overwolf.games.events.onError.addListener((error) => {
    post("error", error);
  });

  setRequiredFeatures();
  pollGameInfo();
  setInterval(pollGameInfo, 10000);
}

main();
