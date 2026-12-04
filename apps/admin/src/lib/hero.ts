import { MAX_ACTIVE_HERO_SLIDES } from "@crossbow/core/constants";

/** Shown when saving would make more than MAX_ACTIVE_HERO_SLIDES slides active. */
export const TOO_MANY_ACTIVE = `At most ${MAX_ACTIVE_HERO_SLIDES} slides can be active. Turn one off first.`;
