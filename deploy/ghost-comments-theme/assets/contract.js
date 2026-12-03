/** Use the operator's signup defaults, but send an explicit, disclosed selection. */
export function getSignupNewsletters(newsletters) {
    if (!Array.isArray(newsletters) || newsletters.some(n => !n || typeof n.name !== 'string' || typeof n.subscribe_on_signup !== 'boolean')) return null;
    const selected = newsletters.filter(n => n.subscribe_on_signup).map(n => ({name: n.name}));
    return selected.length ? selected : null;
}
