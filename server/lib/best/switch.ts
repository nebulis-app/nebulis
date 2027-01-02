/** On unless the server is started with NEBULIS_BEST_RULE=0, which brings back the ranking before it for one release. */
export function bestRuleOn(): boolean {
  return process.env.NEBULIS_BEST_RULE !== '0';
}
