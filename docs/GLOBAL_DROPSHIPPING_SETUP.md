# Global Dropshipping Setup

## Current implementation

Supplier management lives in the Admin application. Global catalog rows use the existing `catalog_scope = 'global'` path and do not receive a local merchant/vendor. The Storefront reads only the existing published Matjark catalog; it does not call a supplier API. International fulfillment remains separate from local Matjark drivers.

The current schema is extended by migrations `0108_global_dropshipping_core.sql` and `0109_cj_provider_connection.sql`. Apply and validate them only against a disposable Supabase test project first. Neither migration is automatically applied by the application or this implementation.

## CJdropshipping

### Required setup

1. An enabled CJ API Store authorization alone does not provide the API Key used by the documented token endpoint.
2. In the CJ account, open **My CJ → Authorization → API**, create/copy an API Key, then in Admin open **الدروب شيبنج العالمي**.
3. Paste the CJ API Key into the masked password field in the CJ credential form. The server encrypts it with `DROPSHIPPING_ENCRYPTION_KEY`; the input is not saved in browser storage and is not returned after save.
4. Select **اختبار اتصال CJ**. Admin reports **Connected** only after the server exchanges/uses a CJ token and completes an authenticated Product List V2 request. Otherwise it records an error state and shows a sanitized Arabic message.
5. Create an active CJ supplier record. The product import page then enables CJ search, detail and variant review for that supplier.

The implementation calls only the official CJ API V2 host. Search pagination is limited to CJ's documented bounds. Product details and variants are fetched on demand; product images are copied only after an administrator action, from HTTPS `*.cjdropshipping.com` URLs, into the existing `product-media` bucket. The response body is size/type checked, redirects are rejected, and failed partial copies are removed.

The import screen does not publish products. It preserves CJ product/variant and selected warehouse IDs in the source payload, requires Arabic text for each returned variant, refreshes warehouse inventory on demand, and can request CJ's basic freight calculation for a selected variant/warehouse to Egypt. Quote details are signed by the server, bound to the exact variant, warehouse country and cost, expire after 15 minutes, and are checked again when the product is saved. A database trigger blocks publication of API-imported CJ products with stocked variants lacking that quote evidence. The basic freight calculation is an estimate and does not guarantee the final shipment cost. Supplier order creation and payment are not automated; existing administrator-reviewed manual fulfillment remains the operational path.

Token acquisition and refresh follow CJ's API V2 methods. Access/refresh tokens stay inside the encrypted credential value and are never sent to a browser response. The provider connection status is updated through permission-checked RPCs and audited. “Delete local connection” removes Matjark's encrypted credential; it does not call CJ logout, so administrators should separately revoke access in CJ if they need remote invalidation.

### Server configuration

`DROPSHIPPING_ENCRYPTION_KEY` is required to save or read credentials. Configure one 32-byte key (64 hex characters or base64 encoding of exactly 32 bytes) in the Admin server environment. Keep it server-only, stable across Admin instances, and backed up through the organization's secret-management process. Rotating it requires an explicit credential re-encryption procedure; changing it in place makes existing values unreadable.

No `CJ_API_KEY`, access-token, or refresh-token environment variable is required. CJ credentials are entered through the authorized Admin form and stored encrypted in `global_provider_credentials`.

## AliExpress and other suppliers

The AliExpress dropshipping documentation available in Open Platform is marked deprecated. This code does not invent an OAuth callback, signature scheme, token URL, or API calls from that legacy material. AliExpress remains unconnected until the account's current developer console and current official documentation provide an approved dropshipping API contract and credentials for this application.

Alibaba.com and DSers remain pending provider approval. 1688 and Temu have registry entries only; they are not connected adapters. A registry row or entered credential is never sufficient to mark a provider connected.

## Local validation

1. Use an isolated Supabase project, never Production.
2. Apply migrations 0108 and 0109 with the Supabase CLI only after reviewing the diff and confirming the CLI project ref is the isolated test project.
3. Run `npm run typecheck`, `npm run lint`, `npm run test:dropshipping`, and `npm run build` in `D:\Matjark-Control`.
4. Configure the test project URL/key and `DROPSHIPPING_ENCRYPTION_KEY` only in a local ignored environment file.
5. Use a dedicated CJ test account/API Key if available. Do not test with a customer account or place a supplier order. Search/detail/shipping tests can incur provider rate limits or API usage.

## Not verified in this workspace

No real CJ credentials were supplied to the repository, no live API request was made from this workspace, and no isolated Supabase project was available for applying migrations or exercising RLS. The UI and adapter can be tested locally with fixtures; a live result must be recorded only after an administrator runs the connection test against CJ and the isolated database test suite passes.

## Implemented scope and release boundaries

- `0108_global_dropshipping_core.sql` is the pre-existing global catalog/order architecture. `0109_cj_provider_connection.sql` extends provider registration and connection-state RPCs. These scripts are not applied by the application.
- CJ V2 server requests currently cover authentication/token refresh, bounded product search and product details, variant inventory, and the documented simple freight calculation. The UI asks for details on demand and submits products for administrator review; it does not publish them automatically.
- CJ supplier orders, payment, provider tracking, webhook consumption, and scheduled catalogue/inventory synchronization are not implemented as live adapters. The existing administrator-reviewed manual fulfillment screen remains the purchase path. The background dispatcher records unsupported capabilities as blocked rather than reporting completion.
- No AliExpress adapter or OAuth callback is implemented. The official Open Platform page currently surfaced for the dropshipping flow is explicitly labelled deprecated, so its old OAuth and API contract is not used to create a new connection.
- The current shared global product architecture and RLS policies are retained. New status and credential RPCs require the existing active account plus `system.manage` (or super-admin); runtime RLS validation remains pending until an isolated local Supabase stack is available.
- The customer storefront continues to read Matjark's published global catalogue and does not call CJ. International supplier fulfillment is separate from merchant assignment and local drivers.
