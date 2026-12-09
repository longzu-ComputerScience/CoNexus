/**
 * CoNexus motion, in one place. Derived from the logo (nodes joined by lines), it says three things and nothing
 * else: connection (an object the person chose keeps its identity as it moves to where it leads), continuity
 * (what stays the same does not move or flash), and response (a press or a choice shows at once; a wait shows only
 * when it is long, with the mark's nodes). Timing tokens live in globals.css (--motion-*); this file holds the
 * shared names that tie elements across pages.
 */

/** View-transition name of a competition's poster: the same on its Discover card and its page header. */
export const posterMorphName = (slug: string) => `poster-${slug}`;
