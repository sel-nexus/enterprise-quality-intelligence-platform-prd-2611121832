/** Own one bounded Prisma pool for the selected runtime database. */
import { PrismaClient } from "@prisma/client";
import { config, databaseUrl } from "../config";
export const db = new PrismaClient({
  datasources: {
    db: {
      url: databaseUrl(
        config.NODE_ENV === "test" ? config.TEST_DB_NAME : config.DB_NAME,
      ),
    },
  },
});
