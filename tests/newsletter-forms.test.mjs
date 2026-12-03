import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Contract regression check for the two client-only submit handlers.
for (const [file, placement] of [
    ['layout/Footer.tsx', 'footer'],
    ['newsletter/NewsletterFormSection.tsx', 'newsletter-page'],
]) {
    test(`${placement} submit handler reads current attribution into the request body`, async () => {
        const source = await readFile(new URL(`../src/app/components/${file}`, import.meta.url), 'utf8');
        assert.match(source, /import \{ readSignupAttribution \} from "@\/lib\/newsletter\/signup-attribution"/);
        assert.match(source, new RegExp(`body: JSON\\.stringify\\(\\{[^}]*attribution: readSignupAttribution\\("${placement}"\\)`));
    });
}
