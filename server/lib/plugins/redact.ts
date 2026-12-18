/**
 * Location is a permission of its own (`location:read`). A route a plugin reaches through another scope whose answer can
 * carry a place (the text typed into a night's note, the sky quality there, a kit's observing site) blanks it here.
 * Requests from people and their apps are returned as they are.
 */
type Plugin = { scopes: readonly string[] } | undefined;

const hidesLocation = (plugin: Plugin): boolean => !!plugin && !plugin.scopes.includes('location:read');

export function noteFor<N extends { location: string; bortleClass: number | null }>(plugin: Plugin, note: N): N {
  return hidesLocation(plugin) ? { ...note, location: '', bortleClass: null } : note;
}

export function kitFor<K extends { siteId: string | null }>(plugin: Plugin, kit: K): K {
  return hidesLocation(plugin) ? { ...kit, siteId: null } : kit;
}
