import {getSignupNewsletters, getCommentSignupLabels} from './contract.js';

const discussion = document.querySelector('#discussion');
if (discussion) {
    const status = document.querySelector('#bridge-status');
    const parentSetting = document.body.dataset.parentOrigin;
    let parentOrigin = null;
    try {
        const candidate = new URL(parentSetting);
        if (candidate.origin === parentSetting && (candidate.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(candidate.hostname))) parentOrigin = candidate.origin;
    } catch { /* Invalid configuration must not broaden postMessage access. */ }

    const notify = type => {
        if (parentOrigin && window.parent !== window) window.parent.postMessage({type}, parentOrigin);
    };
    const resize = () => {
        if (parentOrigin && window.parent !== window) {
            window.parent.postMessage({type: 'vinteum:comments:resize', height: Math.ceil(discussion.getBoundingClientRect().height + 32)}, parentOrigin);
        }
    };
    const fail = () => {
        status.textContent = 'Discussion is not available. Please try again later.';
        notify('vinteum:comments:error');
    };
    const nativeScript = document.querySelector('script[data-ghost-comments]');
    const auth = document.querySelector('#member-auth');
    const form = document.querySelector('#auth-form');
    const authStatus = document.querySelector('#auth-status');
    let mode = 'signin';

    const articleUrl = parentOrigin ? new URL('/blog/' + discussion.dataset.postSlug, parentOrigin) : null;
    if (articleUrl) {
        document.querySelector('#article-link').href = articleUrl.href;
    }

    function updateAuth() {
        if (!auth) return;
        const portalHash = window.location.hash.startsWith('#/portal/');
        if (!portalHash) return;
        mode = window.location.hash.startsWith('#/portal/signup') ? 'signup' : 'signin';
        auth.hidden = false;
        document.querySelector('#auth-title').textContent = mode === 'signup' ? 'Create a free account' : 'Sign in to comment';
        document.querySelector('#auth-description').textContent = mode === 'signup'
            ? 'Creating a free account also subscribes you to our newsletter. You can stop newsletter emails at any time and keep commenting.'
            : 'We will email you a secure sign-in link. Signing in does not change your newsletter preferences.';
        document.querySelector('#auth-submit').textContent = mode === 'signup' ? 'Send account confirmation link' : 'Send sign-in link';
        document.querySelector('#auth-switch').textContent = mode === 'signup' ? 'Already a member? Sign in' : 'Create a free account';
        authStatus.textContent = '';
        document.querySelector('#auth-email').focus();
        resize();
    }
    window.addEventListener('hashchange', updateAuth);
    document.querySelector('#auth-switch')?.addEventListener('click', () => {
        window.location.hash = mode === 'signup' ? '/portal/signin' : '/portal/signup';
    });
    document.querySelector('#confirmed')?.addEventListener('click', () => window.location.reload());

    // Resolve every active newsletter page so enrollment matches the signup notice.
    async function registrationNewsletters() {
        if (!nativeScript?.dataset.api || !nativeScript.dataset.key) return null;
        const newsletters = [];
        let page = 1;
        const visited = new Set();
        while (page !== null) {
            if (!Number.isInteger(page) || page < 1 || visited.has(page) || visited.size >= 100) return null;
            visited.add(page);
            const url = new URL('newsletters/', nativeScript.dataset.api);
            if (url.origin !== window.location.origin) return null;
            url.searchParams.set('key', nativeScript.dataset.key);
            url.searchParams.set('limit', '100');
            url.searchParams.set('page', String(page));
            const response = await fetch(url, {cache: 'no-store'});
            if (!response.ok) return null;
            const data = await response.json();
            if (!Array.isArray(data.newsletters) || !data.meta?.pagination || data.meta.pagination.page !== page || !('next' in data.meta.pagination)) return null;
            newsletters.push(...data.newsletters);
            page = data.meta.pagination.next;
        }
        return getSignupNewsletters(newsletters);
    }

    form?.addEventListener('submit', async event => {
        event.preventDefault();
        const button = document.querySelector('#auth-submit');
        const fields = new FormData(form);
        const email = String(fields.get('email') || '').trim();
        if (!form.reportValidity()) return;
        button.disabled = true;
        authStatus.textContent = '';
        try {
            if (fields.get('company')) {
                authStatus.textContent = 'If the address is eligible, check your inbox for the confirmation link.';
                return;
            }
            const newsletters = mode === 'signup' ? await registrationNewsletters() : undefined;
            if (mode === 'signup' && !newsletters) {
                authStatus.textContent = 'New accounts are temporarily unavailable. Existing members can still sign in.';
                return;
            }
            const integrityResponse = await fetch('/members/api/integrity-token/', {credentials: 'same-origin', cache: 'no-store'});
            if (!integrityResponse.ok) throw new Error('Integrity check failed');
            const integrityToken = await integrityResponse.text();
            if (!integrityToken) throw new Error('Integrity check missing');
            const returnUrl = new URL(window.location.pathname, window.location.origin);
            returnUrl.searchParams.set('vinteum_comments', '1');
            const response = await fetch('/members/api/send-magic-link/', {
                method: 'POST', credentials: 'same-origin',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({email, emailType: mode, newsletters, labels: mode === 'signup' ? getCommentSignupLabels(window.location.search, discussion.dataset.postSlug) : undefined, integrityToken, redirect: returnUrl.href}),
            });
            if (!response.ok) throw new Error('Email request rejected');
            authStatus.textContent = 'Check your inbox and confirm your email, then reload this discussion. New accounts include newsletter emails; you can stop those emails after signing in without losing access to comments.';
            document.querySelector('#confirmed').hidden = false;
            form.reset();
        } catch {
            authStatus.textContent = 'We could not request the confirmation email. Please try again later.';
        } finally {
            button.disabled = false;
            resize();
        }
    });

    document.querySelector('#unsubscribe')?.addEventListener('click', async event => {
        const button = event.currentTarget;
        const newsletterStatus = document.querySelector('#newsletter-status');
        button.disabled = true;
        try {
            const response = await fetch('/members/api/member/', {
                method: 'PUT', credentials: 'same-origin', cache: 'no-store',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({newsletters: []}),
            });
            if (!response.ok) throw new Error('Unsubscribe failed');
            // A successful write is not enough: read the authenticated member back.
            const readback = await fetch('/members/api/member/', {credentials: 'same-origin', cache: 'no-store'});
            if (!readback.ok) throw new Error('Readback failed');
            const member = await readback.json();
            if (!Array.isArray(member?.newsletters) || member.newsletters.length) throw new Error('Unsubscribe not confirmed');
            newsletterStatus.textContent = 'Newsletter emails stopped. Your account and access to comments are unchanged.';
            button.hidden = true;
        } catch {
            newsletterStatus.textContent = 'Could not stop newsletter emails. Please try again.';
        } finally {
            button.disabled = false;
            resize();
        }
    });

    document.querySelector('#signout')?.addEventListener('click', async () => {
        const response = await fetch('/members/api/session/', {method: 'DELETE', credentials: 'same-origin', headers: {'Content-Type': 'application/json'}, body: '{}'});
        if (response.ok) window.location.reload();
        else status.textContent = 'Could not sign out. Please try again.';
    });

    async function initialize() {
        if (!nativeScript || !parentOrigin) return fail();
        try {
            const url = new URL('/members/api/comments/counts/', window.location.origin);
            url.searchParams.set('ids', discussion.dataset.postId);
            const response = await fetch(url, {credentials: 'same-origin', cache: 'no-store'});
            if (!response.ok) throw new Error('Comments API unavailable');
            const counts = await response.json();
            if (typeof counts[discussion.dataset.postId] !== 'number') throw new Error('Unexpected counts response');
            for (let tries = 0; tries < 100; tries++) {
                if (document.querySelector('#ghost-comments-root iframe')) {
                    status.textContent = '';
                    notify('vinteum:comments:ready');
                    new ResizeObserver(resize).observe(discussion);
                    resize();
                    updateAuth();
                    return;
                }
                await new Promise(resolve => setTimeout(resolve, 100));
            }
            throw new Error('Comments UI did not load');
        } catch {
            fail();
        }
    }
    initialize();
}
