import { createGuildRepository } from "../database/guilds.js";
import { createModerationRepository } from "../modules/moderation/repository.js";
import { createWorldStateClient } from "../modules/warframe/client.js";
import { createMarketClient } from "../modules/market/client.js";
import { createOverframeClient } from "../modules/overframe/client.js";
import { createWatchlistRepository } from "../modules/market/watchlist.js";
import { createRivenRepository } from "../modules/riven/repository.js";

const USER_AGENT = "CephalonVeyl-Discord-Bot/0.1 (+https://github.com/c0def4ce/Cephalon_Veyl)";

export function createContext({ config, logger, db }) {
  return Object.freeze({
    config,
    logger,
    db,
    repositories: Object.freeze({
      guilds: createGuildRepository(db),
      moderation: createModerationRepository(db),
      watchlist: createWatchlistRepository(db),
      riven: createRivenRepository(db)
    }),
    services: Object.freeze({
      worldState: createWorldStateClient({ userAgent: USER_AGENT, logger }),
      market: createMarketClient({ userAgent: USER_AGENT, logger }),
      overframe: createOverframeClient({ logger })
    })
  });
}
