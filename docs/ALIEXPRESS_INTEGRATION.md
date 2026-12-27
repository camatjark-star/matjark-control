# AliExpress Open Platform integration

The Admin integration is server-side only. Credentials and OAuth tokens must not be exposed to the browser.

Required environment variables:

- `ALIEXPRESS_APP_KEY`: AliExpress Open Platform application key/client ID.
- `ALIEXPRESS_APP_SECRET`: server-side application secret. Never use `NEXT_PUBLIC_`.
- `ALIEXPRESS_CALLBACK_URL`: `https://control.matjark.store/api/integrations/aliexpress/callback`.
- `INTEGRATION_ENCRYPTION_KEY` or `DROPSHIPPING_ENCRYPTION_KEY`: 32-byte key, preferably 64 hex characters.

Optional official endpoint overrides:

- `ALIEXPRESS_OAUTH_AUTHORIZE_URL`
- `ALIEXPRESS_OAUTH_TOKEN_URL`
- `ALIEXPRESS_API_BASE_URL`
- Optional approved API method-name overrides: `ALIEXPRESS_PRODUCTS_SEARCH_METHOD`, `ALIEXPRESS_PRODUCT_DETAIL_METHOD`, `ALIEXPRESS_CREATE_ORDER_METHOD`, `ALIEXPRESS_ORDER_DETAIL_METHOD`, `ALIEXPRESS_TRACKING_METHOD`.

Only register and use endpoint URLs approved by AliExpress for the specific application/API package. The code intentionally does not claim a live AliExpress connection until OAuth and an official API request have been verified.

AliExpress Open Platform API names, signing rules, OAuth response field names, and endpoint availability must be confirmed for the approved application package. Endpoint and signing overrides are environment configuration, not proof of API approval.

Migrations:

- `0110_aliexpress_integration.sql`: AliExpress accounts, OAuth states, integration audit, and webhooks.
- `0114_aliexpress_normalized_global_catalog.sql`: normalized variants, images, price snapshots, sync logs, fulfillment items, and shipping tracking.

Apply migrations only to an isolated/test database after review. Do not apply migrations or modify production data automatically.

Implementation surfaces:

- Admin page: `/admin/integrations`
- OAuth start: `/api/integrations/aliexpress/start`
- OAuth callback: `/api/integrations/aliexpress/callback`
- Token refresh: `/api/integrations/aliexpress/refresh`
- Disconnect: `/api/integrations/aliexpress/disconnect`
- Account/API test: `/api/integrations/aliexpress/test`
- Published global catalog API: `/api/global-products`
- Published global product detail API: `/api/global-products/[slug]`

The `/test` endpoint performs a real API request only after credentials and an approved search method are configured. It does not declare success when credentials or API approval are missing.

Run local AliExpress fixtures:

```bash
npm run test:aliexpress
```
