import { CjApiError } from "./client";
import { ensureCjAccessToken, type CjStoredCredentials } from "./auth";
import { calculateCjShipping, getCjProduct, getCjVariantInventory, listCjWarehouses, searchCjProducts } from "./products";

export const cjAdapter = {
  async search(credentials: CjStoredCredentials, keyword: string, page = 1) {
    const auth = await ensureCjAccessToken(credentials);
    return { ...(await searchCjProducts(auth.token, keyword, page)), credentials: auth.credentials, tokenChanged: auth.changed };
  },
  async product(credentials: CjStoredCredentials, pid: string) {
    const auth = await ensureCjAccessToken(credentials);
    return { product: await getCjProduct(auth.token, pid), credentials: auth.credentials, tokenChanged: auth.changed };
  },
  async warehouses(credentials: CjStoredCredentials) {
    const auth = await ensureCjAccessToken(credentials);
    return { warehouses: await listCjWarehouses(auth.token), credentials: auth.credentials, tokenChanged: auth.changed };
  },
  async inventory(credentials: CjStoredCredentials, variantId: string) {
    const auth = await ensureCjAccessToken(credentials);
    return { inventory: await getCjVariantInventory(auth.token, variantId), credentials: auth.credentials, tokenChanged: auth.changed };
  },
  async shipping(credentials: CjStoredCredentials, input: { originCountry: string; destinationCountry: string; variantId: string; warehouseId: string; quantity: number }) {
    const auth = await ensureCjAccessToken(credentials);
    return { methods: await calculateCjShipping(auth.token, input), credentials: auth.credentials, tokenChanged: auth.changed };
  },
};

export { CjApiError };
