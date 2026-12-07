// Never inherit the site's configured database when running destructive fixtures.
process.env.DONATIONS_DATABASE_URL = process.env.DONATIONS_TEST_DATABASE_URL || "";
process.env.DONATIONS_TOKEN_SECRET = "unit-test-only-token-secret-do-not-deploy";
