import { attributionLabels } from './signup-attribution.js';

export function getCommentSignupLabels(search, slug) {
    if (typeof slug !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(slug)) return [];
    const params = new URLSearchParams(search);
    return attributionLabels({
        placement: 'comments', page: '/blog/' + slug,
        source: params.get('signup_source') ?? 'unknown',
        medium: params.get('signup_medium'), campaign: params.get('signup_campaign'),
        referrer: params.get('signup_referrer'),
    });
}

/** Use the operator's signup defaults, but send an explicit, disclosed selection. */
export function getSignupNewsletters(newsletters) {
    if (!Array.isArray(newsletters) || newsletters.some(n => !n || typeof n.name !== 'string' || typeof n.subscribe_on_signup !== 'boolean')) return null;
    const selected = newsletters.filter(n => n.subscribe_on_signup).map(n => ({name: n.name}));
    return selected.length ? selected : null;
}
