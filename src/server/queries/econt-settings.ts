import { cache } from "react";
import { eq } from "drizzle-orm";

import { db } from "@/db/client";
import { econtSettings } from "@/db/schema";
import { parseEcontSettings } from "@/lib/econt/settings";
import type { EcontSettings } from "@/lib/econt/settings";

/** The saved Econt settings, with defaults for anything never saved. */
export const getEcontSettings = cache(async (): Promise<EcontSettings> => {
  const rows = await db
    .select({ config: econtSettings.config })
    .from(econtSettings)
    .where(eq(econtSettings.id, 1));
  return parseEcontSettings(rows[0]?.config);
});
