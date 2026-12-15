// The example economy for tests (server/economy.example.json) and the local-storage entry the economy store reads, for
// tests that stub local storage themselves.
import example from "../../../server/economy.example.json";
import { toHttpBase } from "../net/protocol";
import type { Economy } from "../stores/economy";
import { APP_VERSION } from "../version";

export const ECONOMY_KEY = "asoultappo.economy.v1";
const { antiCheat: _server, _note: _about, ...data } = example;
// The file's schedule of limited pools stays on the server: a client is sent the running ones (economy.client_view).
const { banners: _schedule, ...resonance } = data.resonance;
export const exampleEconomy = { ...data, resonance } as unknown as Economy;
/** The default server of src/stores/settings.ts. */
const DEFAULT_SERVER = "https://len5010.top/tappo";

export const economyEntry = (serverUrl = DEFAULT_SERVER, version = APP_VERSION) =>
  JSON.stringify({ server: toHttpBase(serverUrl), at: Date.now(), data: exampleEconomy, version });

/** A stubbed getItem that also has the example economy for [serverUrl]. */
export const withEconomy = (get: (k: string) => string | null, serverUrl?: string) =>
  (k: string) => (k === ECONOMY_KEY ? economyEntry(serverUrl) : get(k));
